import { Result, UseCaseInterface, Uuid } from '@standardnotes/domain-core'

import { SaveItemsResult } from './SaveItemsResult'
import { SaveItemsDTO } from './SaveItemsDTO'
import { Item } from '../../../Item/Item'
import { ItemHash } from '../../../Item/ItemHash'
import { ItemConflict } from '../../../Item/ItemConflict'
import { ConflictType } from '@standardnotes/responses'
import { Time, TimerInterface } from '@standardnotes/time'
import { Logger } from 'winston'
import { ItemSaveValidatorInterface } from '../../../Item/SaveValidator/ItemSaveValidatorInterface'
import { SaveNewItem } from '../SaveNewItem/SaveNewItem'
import { UpdateExistingItem } from '../UpdateExistingItem/UpdateExistingItem'
import { ItemRepositoryInterface } from '../../../Item/ItemRepositoryInterface'
import { SendEventToClient } from '../SendEventToClient/SendEventToClient'
import { DomainEventFactoryInterface } from '../../../Event/DomainEventFactoryInterface'
import { SendEventToClients } from '../SendEventToClients/SendEventToClients'
import { CheckForContentLimit } from '../CheckForContentLimit/CheckForContentLimit'
import { DomainEventInterface, DomainEventPublisherInterface } from '@standardnotes/domain-events'

class BufferedDomainEventPublisher implements DomainEventPublisherInterface {
  private events: DomainEventInterface[] = []

  async publish(event: DomainEventInterface): Promise<void> {
    this.events.push(event)
  }

  drain(): DomainEventInterface[] {
    const events = this.events
    this.events = []

    return events
  }
}

export class SaveItems implements UseCaseInterface<SaveItemsResult> {
  private readonly SYNC_TOKEN_VERSION = 2

  constructor(
    private itemSaveValidator: ItemSaveValidatorInterface,
    private itemRepository: ItemRepositoryInterface,
    private timer: TimerInterface,
    private saveNewItem: SaveNewItem,
    private updateExistingItem: UpdateExistingItem,
    private sendEventToClient: SendEventToClient,
    private sendEventToClients: SendEventToClients,
    private domainEventFactory: DomainEventFactoryInterface,
    private domainEventPublisher: DomainEventPublisherInterface,
    private checkForContentLimit: CheckForContentLimit,
    private logger: Logger,
  ) {}

  async execute(dto: SaveItemsDTO): Promise<Result<SaveItemsResult>> {
    const savedItems: Array<Item> = []
    const conflicts: Array<ItemConflict> = []

    if (dto.hasContentLimit) {
      const checkForContentLimitResult = await this.checkForContentLimit.execute({
        userUuid: dto.userUuid,
        itemsBeingModified: dto.itemHashes,
      })
      if (checkForContentLimitResult.isFailed()) {
        this.logger.warn(`Checking for content limit failed. Error: ${checkForContentLimitResult.getError()}`, {
          userId: dto.userUuid,
        })

        return Result.fail(checkForContentLimitResult.getError())
      }
    }

    const lastUpdatedTimestamp = this.timer.getTimestampInMicroseconds()

    const itemsToSave: Array<{ itemHash: ItemHash; itemUuid: Uuid }> = []
    for (const itemHash of dto.itemHashes) {
      const itemUuidOrError = Uuid.create(itemHash.props.uuid)
      if (itemUuidOrError.isFailed()) {
        conflicts.push({
          unsavedItem: itemHash,
          type: ConflictType.UuidConflict,
        })

        continue
      }

      itemsToSave.push({ itemHash, itemUuid: itemUuidOrError.getValue() })
    }

    /**
     * Fetch all existing items in one query instead of one SELECT per item.
     * The map is kept up to date inside the loop so that a UUID repeated in
     * the same batch behaves exactly as it did with a per-item lookup.
     */
    const existingItems = await this.itemRepository.findByUuids(itemsToSave.map(({ itemUuid }) => itemUuid.value))
    const existingItemsByUuid = new Map<string, Item>()
    for (const existingItem of existingItems) {
      existingItemsByUuid.set(existingItem.id.toString(), existingItem)
    }

    /**
     * Domain events must only be published after the SQLite transaction has
     * committed. Revision creation requests are the exception: they are
     * consumed inside the transaction below (see createRevisionIfRequested)
     * so the revision row commits atomically with the item on this
     * connection, instead of round-tripping through a temporary dump file
     * and a second connection/transaction after commit.
     */
    const eventsToPublish: DomainEventInterface[] = []

    /**
     * One transaction for the whole batch. Each item still gets its own
     * savepoint so a failing item is rolled back without discarding the
     * items that were already saved, preserving partial-success semantics.
     */
    await this.itemRepository.runInTransaction(async (transactionalItemRepository) => {
      for (const [index, { itemHash, itemUuid }] of itemsToSave.entries()) {
        const existingItem = existingItemsByUuid.get(itemUuid.value) ?? null

        if (dto.readOnlyAccess) {
          conflicts.push({
            unsavedItem: itemHash,
            serverItem: existingItem ?? undefined,
            type: ConflictType.ReadOnlyError,
          })

          continue
        }

        const processingResult = await this.itemSaveValidator.validate({
          userUuid: dto.userUuid,
          apiVersion: dto.apiVersion,
          itemHash,
          existingItem,
          snjsVersion: dto.snjsVersion,
        })
        if (!processingResult.passed) {
          if (processingResult.conflict) {
            conflicts.push(processingResult.conflict)
          }
          if (processingResult.skipped) {
            savedItems.push(processingResult.skipped)
          }

          continue
        }

        const bufferedEventPublisher = new BufferedDomainEventPublisher()

        if (existingItem) {
          let updatedItemOrError: Result<Item>
          try {
            updatedItemOrError = await transactionalItemRepository.withSavepoint(
              `save_items_update_${index}`,
              async () =>
                this.updateExistingItem.execute({
                  existingItem,
                  itemHash,
                  sessionUuid: dto.sessionUuid,
                  performingUserUuid: dto.userUuid,
                  isFreeUser: dto.isFreeUser,
                  itemRepository: transactionalItemRepository,
                  eventPublisher: bufferedEventPublisher,
                }),
            )
          } catch (error) {
            this.logger.error(
              `[${dto.userUuid}] Updating item ${itemHash.props.uuid} failed. Error: ${(error as Error).message}`,
            )

            conflicts.push({
              unsavedItem: itemHash,
              type: ConflictType.UuidConflict,
            })

            continue
          }

          if (updatedItemOrError.isFailed()) {
            this.logger.error(
              `[${dto.userUuid}] Updating item ${itemHash.props.uuid} failed. Error: ${updatedItemOrError.getError()}`,
            )

            conflicts.push({
              unsavedItem: itemHash,
              type: ConflictType.UuidConflict,
            })

            /**
             * The update use case only publishes events after writing the
             * item, so events buffered before a later failure still belong
             * to an item that was persisted. On this failure path the
             * revision event is intentionally left in the publish list: the
             * post-commit dump handler snapshots the persisted row, which
             * keeps the previous behavior for saves that failed after the
             * item write. Successful saves consume the event inline below.
             */
            eventsToPublish.push(...bufferedEventPublisher.drain())

            continue
          }

          const updatedItem = updatedItemOrError.getValue()

          savedItems.push(updatedItem)
          existingItemsByUuid.set(itemUuid.value, updatedItem)
          eventsToPublish.push(
            ...(await this.createRevisionIfRequested(
              dto,
              transactionalItemRepository,
              index,
              updatedItem,
              bufferedEventPublisher,
            )),
          )
        } else {
          try {
            const newItemOrError = await transactionalItemRepository.withSavepoint(
              `save_items_insert_${index}`,
              async () =>
                this.saveNewItem.execute({
                  userUuid: dto.userUuid,
                  itemHash,
                  sessionUuid: dto.sessionUuid,
                  itemRepository: transactionalItemRepository,
                  eventPublisher: bufferedEventPublisher,
                }),
            )
            if (newItemOrError.isFailed()) {
              this.logger.error(
                `[${dto.userUuid}] Saving item ${itemHash.props.uuid} failed. Error: ${newItemOrError.getError()}`,
              )

              conflicts.push({
                unsavedItem: itemHash,
                type: ConflictType.UuidConflict,
              })

              continue
            }
            const newItem = newItemOrError.getValue()

            savedItems.push(newItem)
            existingItemsByUuid.set(itemUuid.value, newItem)
            eventsToPublish.push(
              ...(await this.createRevisionIfRequested(
                dto,
                transactionalItemRepository,
                index,
                newItem,
                bufferedEventPublisher,
              )),
            )
          } catch (error) {
            this.logger.error(
              `[${dto.userUuid}] Saving item ${itemHash.props.uuid} failed. Error: ${(error as Error).message}`,
            )

            conflicts.push({
              unsavedItem: itemHash,
              type: ConflictType.UuidConflict,
            })

            continue
          }
        }
      }
    })

    for (const event of eventsToPublish) {
      try {
        await this.domainEventPublisher.publish(event)
      } catch (error) {
        this.logger.error(`[${dto.userUuid}] Publishing domain event failed. Error: ${(error as Error).message}`)
      }
    }

    const syncToken = this.calculateSyncToken(lastUpdatedTimestamp, savedItems)

    await this.notifyOtherClientsOfTheUserThatItemsChanged(dto, savedItems, lastUpdatedTimestamp)

    return Result.ok({
      savedItems,
      conflicts,
      syncToken,
    })
  }

  /**
   * Consumes buffered `ITEM_REVISION_CREATION_REQUESTED` events by inserting
   * the revision inside the item transaction, and returns the remaining
   * events for post-commit publication.
   *
   * Eligibility (new notes/files, and edits at least the revision frequency
   * old) is decided by SaveNewItem/UpdateExistingItem exactly as before;
   * this only changes where the revision row is written. The insert runs
   * under its own savepoint: if it fails, only the revision insert is
   * rolled back, the item save stands, and the failure is logged. The
   * consumed event is not republished, so the temporary-file dump path is
   * not taken for successful saves.
   */
  private async createRevisionIfRequested(
    dto: SaveItemsDTO,
    transactionalItemRepository: ItemRepositoryInterface,
    index: number,
    item: Item,
    bufferedEventPublisher: BufferedDomainEventPublisher,
  ): Promise<DomainEventInterface[]> {
    const remainingEvents: DomainEventInterface[] = []

    for (const event of bufferedEventPublisher.drain()) {
      if (event.type !== 'ITEM_REVISION_CREATION_REQUESTED') {
        remainingEvents.push(event)
        continue
      }

      try {
        await transactionalItemRepository.withSavepoint(`revision_insert_${index}`, async () =>
          transactionalItemRepository.insertRevisionForItem(item),
        )
      } catch (error) {
        this.logger.error(
          `[${dto.userUuid}] Creating revision for item ${item.id.toString()} failed. Error: ${(error as Error).message}`,
        )
      }
    }

    return remainingEvents
  }

  private async notifyOtherClientsOfTheUserThatItemsChanged(
    dto: SaveItemsDTO,
    savedItems: Item[],
    lastUpdatedTimestamp: number,
  ): Promise<void> {
    if (savedItems.length === 0 || !dto.sessionUuid) {
      return
    }

    const itemsChangedEvent = this.domainEventFactory.createItemsChangedOnServerEvent({
      userUuid: dto.userUuid,
      sessionUuid: dto.sessionUuid,
      timestamp: lastUpdatedTimestamp,
    })
    const result = await this.sendEventToClient.execute({
      userUuid: dto.userUuid,
      originatingSessionUuid: dto.sessionUuid,
      event: itemsChangedEvent,
    })
    /* istanbul ignore next */
    if (result.isFailed()) {
      this.logger.error(`Sending items changed event to client failed. Error: ${result.getError()}`, {
        userId: dto.userUuid,
      })
    }

    const sharedVaultUuidsMap = new Map<string, boolean>()
    for (const item of savedItems) {
      if (item.isAssociatedWithASharedVault()) {
        sharedVaultUuidsMap.set((item.sharedVaultUuid as Uuid).value, true)
      }
    }
    const sharedVaultUuids = Array.from(sharedVaultUuidsMap.keys())
    for (const sharedVaultUuid of sharedVaultUuids) {
      const result = await this.sendEventToClients.execute({
        sharedVaultUuid,
        event: itemsChangedEvent,
        originatingUserUuid: dto.userUuid,
      })
      /* istanbul ignore next */
      if (result.isFailed()) {
        this.logger.error(`Sending items changed event to clients failed. Error: ${result.getError()}`, {
          userId: dto.userUuid,
          sharedVaultUuid,
        })
      }
    }
  }

  private calculateSyncToken(lastUpdatedTimestamp: number, savedItems: Array<Item>): string {
    if (savedItems.length) {
      const sortedItems = savedItems.sort((itemA: Item, itemB: Item) => {
        return itemA.props.timestamps.updatedAt > itemB.props.timestamps.updatedAt ? 1 : -1
      })
      lastUpdatedTimestamp = sortedItems[sortedItems.length - 1].props.timestamps.updatedAt
    }

    const lastUpdatedTimestampWithMicrosecondPreventingSyncDoubles = lastUpdatedTimestamp + 1

    return Buffer.from(
      `${this.SYNC_TOKEN_VERSION}:${
        lastUpdatedTimestampWithMicrosecondPreventingSyncDoubles / Time.MicrosecondsInASecond
      }`,
      'utf-8',
    ).toString('base64')
  }
}
