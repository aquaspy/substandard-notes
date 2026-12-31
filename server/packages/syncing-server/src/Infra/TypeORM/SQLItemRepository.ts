import { QueryRunner, Repository, SelectQueryBuilder } from 'typeorm'
import { MapperInterface, Uuid } from '@standardnotes/domain-core'
import { Logger } from 'winston'
import * as uuid from 'uuid'

import { Item } from '../../Domain/Item/Item'
import { ItemQuery } from '../../Domain/Item/ItemQuery'
import { ItemRepositoryInterface } from '../../Domain/Item/ItemRepositoryInterface'
import { ExtendedIntegrityPayload } from '../../Domain/Item/ExtendedIntegrityPayload'
import { ItemContentSizeDescriptor } from '../../Domain/Item/ItemContentSizeDescriptor'
import { SQLItem } from './SQLItem'

/**
 * SQLite has a single shared connection per DataSource, so overlapping
 * transactions from concurrent requests would interleave on that connection
 * and fail (or worse, roll back another request's writes). Queue transactions
 * per connection to keep each batch atomic without blocking reads from other
 * repositories (which use their own connections in the home-server).
 */
const transactionQueues = new WeakMap<object, Promise<void>>()

/**
 * Formats a Date the way TypeORM's SQLite driver stores `datetime` columns
 * (UTC `YYYY-MM-DD HH:mm:ss.SSS`), matching rows written through the
 * revisions repository so both writers produce identical values.
 */
function formatUtcDatetime(date: Date): string {
  return date.toISOString().replace('T', ' ').slice(0, 23)
}

/**
 * Formats the revision `creation_date` (a `date` column) exactly as the old
 * dump-based path stored it: the revisions mapper kept the UTC calendar day
 * (`YYYY-MM-DD`) as a UTC-midnight Date, and TypeORM then stored that Date's
 * local calendar day. Reproducing both steps keeps stored values identical
 * to revisions written before this change.
 */
function formatRevisionCreationDate(date: Date): string {
  const utcMidnight = new Date(date.toISOString().slice(0, 10))
  const year = String(utcMidnight.getFullYear()).padStart(4, '0')
  const month = String(utcMidnight.getMonth() + 1).padStart(2, '0')
  const day = String(utcMidnight.getDate()).padStart(2, '0')

  return `${year}-${month}-${day}`
}

export class SQLItemRepository implements ItemRepositoryInterface {
  constructor(
    protected ormRepository: Repository<SQLItem>,
    protected mapper: MapperInterface<Item, SQLItem>,
    protected logger: Logger,
    protected queryRunner?: QueryRunner,
  ) {}

  async deleteByUserUuidInSharedVaults(userUuid: Uuid, sharedVaultUuids: Uuid[]): Promise<void> {
    await this.ormRepository
      .createQueryBuilder('item')
      .delete()
      .from('items')
      .where('user_uuid = :userUuid', { userUuid: userUuid.value })
      .andWhere('shared_vault_uuid IN (:...sharedVaultUuids)', {
        sharedVaultUuids: sharedVaultUuids.map((uuid) => uuid.value),
      })
      .execute()
  }

  async deleteByUserUuidAndNotInSharedVault(userUuid: Uuid): Promise<void> {
    await this.ormRepository
      .createQueryBuilder('item')
      .delete()
      .from('items')
      .where('user_uuid = :userUuid', { userUuid: userUuid.value })
      .andWhere('shared_vault_uuid IS NULL')
      .execute()
  }

  async updateSharedVaultOwner(dto: { sharedVaultUuid: Uuid; fromOwnerUuid: Uuid; toOwnerUuid: Uuid }): Promise<void> {
    await this.ormRepository
      .createQueryBuilder('item')
      .update()
      .set({
        userUuid: dto.toOwnerUuid.value,
      })
      .where('user_uuid = :fromOwnerUuid AND shared_vault_uuid = :sharedVaultUuid', {
        fromOwnerUuid: dto.fromOwnerUuid.value,
        sharedVaultUuid: dto.sharedVaultUuid.value,
      })
      .execute()
  }

  async unassignFromSharedVault(sharedVaultUuid: Uuid): Promise<void> {
    await this.ormRepository
      .createQueryBuilder('item')
      .update()
      .set({
        sharedVaultUuid: null,
      })
      .where('shared_vault_uuid = :sharedVaultUuid', {
        sharedVaultUuid: sharedVaultUuid.value,
      })
      .execute()
  }

  async removeByUuid(uuid: Uuid): Promise<void> {
    await this.ormRepository
      .createQueryBuilder('item')
      .delete()
      .from('items')
      .where('uuid = :uuid', { uuid: uuid.value })
      .execute()
  }

  async insert(item: Item): Promise<void> {
    const projection = this.mapper.toProjection(item)

    await this.ormRepository.insert(projection)
  }

  async update(item: Item): Promise<void> {
    const projection = this.mapper.toProjection(item)

    const { uuid, ...updateValues } = projection

    await this.ormRepository.update({ uuid: uuid }, updateValues)
  }

  async remove(item: Item): Promise<void> {
    await this.ormRepository.remove(this.mapper.toProjection(item))
  }

  async updateContentSize(itemUuid: string, contentSize: number): Promise<void> {
    await this.ormRepository
      .createQueryBuilder('item')
      .update()
      .set({
        contentSize,
      })
      .where('uuid = :itemUuid', {
        itemUuid,
      })
      .execute()
  }

  async findContentSizeForComputingTransferLimit(query: ItemQuery): Promise<ItemContentSizeDescriptor[]> {
    let rows: Array<{ uuid: string; contentSize: number | null; updatedAt: number }>

    if (query.includeSharedVaultUuids && query.includeSharedVaultUuids.length > 0) {
      /**
       * A single `user_uuid = ? OR shared_vault_uuid IN (...)` query cannot use
       * an ordered index, so SQLite falls back to scanning the `deleted` index
       * and sorting in a temp b-tree. Even `shared_vault_uuid IN (...)` alone
       * loses the ordered index as soon as there is more than one vault.
       *
       * Query each branch separately so every query is a simple equality
       * lookup on an index that already provides the requested order, then
       * merge the already-sorted branches in memory.
       */
      const userQuery: ItemQuery = {
        ...query,
        includeSharedVaultUuids: undefined,
        exclusiveSharedVaultUuids: undefined,
      }
      const sharedQueries = query.includeSharedVaultUuids.map((sharedVaultUuid) => {
        const sharedQuery: ItemQuery = {
          ...query,
          userUuid: undefined,
          includeSharedVaultUuids: undefined,
          exclusiveSharedVaultUuids: [sharedVaultUuid],
        }

        return this.findContentSizeRows(sharedQuery)
      })

      const [userRows, ...sharedRowsByVault] = await Promise.all([
        this.findContentSizeRows(userQuery),
        ...sharedQueries,
      ])

      const seen = new Set<string>()
      const merged: Array<{ uuid: string; contentSize: number | null; updatedAt: number }> = []
      for (const rowsForQuery of [userRows, ...sharedRowsByVault]) {
        for (const row of rowsForQuery) {
          if (seen.has(row.uuid)) {
            continue
          }
          seen.add(row.uuid)
          merged.push(row)
        }
      }
      merged.sort((a, b) => a.updatedAt - b.updatedAt)
      rows = query.limit === undefined ? merged : merged.slice(0, query.limit)
    } else {
      rows = await this.findContentSizeRows(query)
    }

    const itemContentSizeDescriptors: ItemContentSizeDescriptor[] = []
    for (const item of rows) {
      const ItemContentSizeDescriptorOrError = ItemContentSizeDescriptor.create(item.uuid, item.contentSize)
      if (ItemContentSizeDescriptorOrError.isFailed()) {
        this.logger.error(
          `Failed to create ItemContentSizeDescriptor for item ${
            item.uuid
          }: ${ItemContentSizeDescriptorOrError.getError()}`,
        )
        continue
      }
      itemContentSizeDescriptors.push(ItemContentSizeDescriptorOrError.getValue())
    }

    return itemContentSizeDescriptors
  }

  private async findContentSizeRows(
    query: ItemQuery,
  ): Promise<Array<{ uuid: string; contentSize: number | null; updatedAt: number }>> {
    const queryBuilder = this.createFindAllQueryBuilder(query)
    queryBuilder.select('item.uuid', 'uuid')
    queryBuilder.addSelect('item.content_size', 'contentSize')
    queryBuilder.addSelect('item.updated_at_timestamp', 'updatedAt')

    const rows = await queryBuilder.getRawMany<{
      uuid: string
      contentSize: number | string | null
      updatedAt: number | string
    }>()

    return rows.map((row) => ({
      uuid: row.uuid,
      contentSize: row.contentSize === null ? null : Number(row.contentSize),
      updatedAt: Number(row.updatedAt),
    }))
  }

  async findByUuid(uuid: Uuid): Promise<Item | null> {
    const persistence = await this.ormRepository
      .createQueryBuilder('item')
      .where('item.uuid = :uuid', {
        uuid: uuid.value,
      })
      .getOne()

    if (persistence === null) {
      return null
    }

    try {
      const item = this.mapper.toDomain(persistence)

      return item
    } catch (error) {
      this.logger.error(
        `Failed to map item ${uuid.value} for user ${persistence.userUuid} by uuid: ${(error as Error).message}`,
      )

      return null
    }
  }

  async findDatesForComputingIntegrityHash(userUuid: string): Promise<Array<{ updated_at_timestamp: number }>> {
    const queryBuilder = this.ormRepository.createQueryBuilder('item')
    queryBuilder.select('item.updated_at_timestamp')
    queryBuilder.where('item.user_uuid = :userUuid', { userUuid: userUuid })
    queryBuilder.andWhere('item.deleted = :deleted', { deleted: false })

    const items = await queryBuilder.getRawMany()

    return items.sort((itemA, itemB) => itemB.updated_at_timestamp - itemA.updated_at_timestamp)
  }

  async findItemsForComputingIntegrityPayloads(userUuid: string): Promise<ExtendedIntegrityPayload[]> {
    const queryBuilder = this.ormRepository.createQueryBuilder('item')
    queryBuilder.select('item.uuid', 'uuid')
    queryBuilder.addSelect('item.updated_at_timestamp', 'updated_at_timestamp')
    queryBuilder.addSelect('item.content_type', 'content_type')
    queryBuilder.where('item.user_uuid = :userUuid', { userUuid: userUuid })
    queryBuilder.andWhere('item.deleted = :deleted', { deleted: false })

    const items = await queryBuilder.getRawMany()

    return items.sort((itemA, itemB) => itemB.updated_at_timestamp - itemA.updated_at_timestamp)
  }

  async findByUuids(uuids: string[]): Promise<Item[]> {
    if (uuids.length === 0) {
      return []
    }

    /**
     * Keep the number of bound parameters below SQLite's historical limit
     * (999), so a large sync payload cannot fail because of one big IN list.
     */
    const chunkSize = 500
    const items: Item[] = []
    for (let index = 0; index < uuids.length; index += chunkSize) {
      const chunk = uuids.slice(index, index + chunkSize)

      const persistence = await this.ormRepository
        .createQueryBuilder('item')
        .where('item.uuid IN (:...uuids)', { uuids: chunk })
        .getMany()

      for (const persistenceItem of persistence) {
        try {
          items.push(this.mapper.toDomain(persistenceItem))
        } catch (error) {
          this.logger.error(
            `Failed to map item ${persistenceItem.uuid} for user ${persistenceItem.userUuid} by uuids: ${
              (error as Error).message
            }`,
          )
        }
      }
    }

    return items
  }

  async runInTransaction<T>(fn: (repository: ItemRepositoryInterface) => Promise<T>): Promise<T> {
    const connection = this.ormRepository.manager.connection
    const previous = transactionQueues.get(connection) ?? Promise.resolve()
    let releaseQueue: () => void = () => {}
    const current = new Promise<void>((resolve) => {
      releaseQueue = resolve
    })
    const queued = previous.then(() => current)
    transactionQueues.set(connection, queued)

    await previous

    try {
      const queryRunner = connection.createQueryRunner()

      try {
        await queryRunner.connect()
        if ((connection.options as { type: string }).type === 'better-sqlite3') {
          /**
           * A deferred BEGIN can upgrade from read to write after another
           * connection (auth or revisions in the home-server) commits, which
           * SQLite rejects with SQLITE_BUSY_SNAPSHOT and can roll back the
           * transaction, dropping our savepoints. Ask for the write lock up
           * front so busy_timeout applies instead.
           */
          await queryRunner.query('BEGIN IMMEDIATE')
          const internals = queryRunner as unknown as { isTransactionActive: boolean; transactionDepth: number }
          internals.isTransactionActive = true
          internals.transactionDepth = 1
        } else {
          await queryRunner.startTransaction()
        }

        try {
          const transactionalRepository = new SQLItemRepository(
            queryRunner.manager.getRepository(SQLItem),
            this.mapper,
            this.logger,
            queryRunner,
          )
          const result = await fn(transactionalRepository)
          await queryRunner.commitTransaction()

          return result
        } catch (error) {
          try {
            await queryRunner.rollbackTransaction()
          } catch {
            // SQLite may have rolled back the transaction already; keep the original error.
          }
          throw error
        }
      } finally {
        await queryRunner.release()
      }
    } finally {
      releaseQueue()
      if (transactionQueues.get(connection) === queued) {
        transactionQueues.delete(connection)
      }
    }
  }

  async withSavepoint<T>(name: string, fn: () => Promise<T>): Promise<T> {
    if (!this.queryRunner) {
      return fn()
    }

    const savepoint = name.replace(/[^a-zA-Z0-9_]/g, '_')
    await this.queryRunner.query(`SAVEPOINT ${savepoint}`)

    try {
      const result = await fn()
      await this.queryRunner.query(`RELEASE SAVEPOINT ${savepoint}`)

      return result
    } catch (error) {
      try {
        await this.queryRunner.query(`ROLLBACK TO SAVEPOINT ${savepoint}`)
        await this.queryRunner.query(`RELEASE SAVEPOINT ${savepoint}`)
      } catch {
        // Preserve the failure that triggered the savepoint rollback.
      }
      throw error
    }
  }

  /**
   * Inserts the revision snapshot for a just-saved item.
   *
   * The home-server runs three TypeORM DataSources (auth, syncing,
   * revisions) against the same SQLite file on separate connections. The
   * revisions DataSource cannot join this repository's transaction, so the
   * insert deliberately runs through this repository's own connection: on
   * the transactional repository created by `runInTransaction` that is the
   * query runner holding the item save transaction, which makes item +
   * revision commit (or roll back) atomically with a single fsync under
   * `synchronous=FULL`. The `revisions_revisions` table lives in the same
   * database file, so the revisions service reads the row normally after
   * commit. Table/column names are fixed literals; every value is a bound
   * parameter.
   *
   * Field mapping mirrors the old dump path (ItemBackupMapper ->
   * RevisionItemStringMapper -> SQLRevisionPersistenceMapper): snapshot of
   * the saved item, shared-vault association only when present on the item,
   * fresh revision uuid, and creation timestamps of now.
   */
  async insertRevisionForItem(item: Item): Promise<void> {
    const now = new Date()
    const sharedVaultAssociation = item.props.sharedVaultAssociation
    const params = [
      uuid.v4(),
      item.id.toString(),
      item.props.userUuid.value,
      item.props.content,
      item.props.contentType.value,
      item.props.itemsKeyId,
      item.props.encItemKey,
      item.props.authHash,
      formatRevisionCreationDate(now),
      formatUtcDatetime(now),
      formatUtcDatetime(now),
      sharedVaultAssociation ? sharedVaultAssociation.props.lastEditedBy.value : null,
      sharedVaultAssociation ? sharedVaultAssociation.props.sharedVaultUuid.value : null,
      item.props.keySystemAssociation ? item.props.keySystemAssociation.props.keySystemIdentifier : null,
    ]
    const sql =
      'INSERT INTO revisions_revisions' +
      ' (uuid, item_uuid, user_uuid, content, content_type, items_key_id, enc_item_key, auth_hash,' +
      ' creation_date, created_at, updated_at, edited_by, shared_vault_uuid, key_system_identifier)' +
      ' VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'

    if (this.queryRunner) {
      await this.queryRunner.query(sql, params)
    } else {
      await this.ormRepository.query(sql, params)
    }
  }

  async findByUuidAndUserUuid(uuid: string, userUuid: string): Promise<Item | null> {
    const persistence = await this.ormRepository
      .createQueryBuilder('item')
      .where('item.uuid = :uuid AND item.user_uuid = :userUuid', {
        uuid,
        userUuid,
      })
      .getOne()

    if (persistence === null) {
      return null
    }

    try {
      const item = this.mapper.toDomain(persistence)

      return item
    } catch (error) {
      this.logger.error(
        `Failed to map item ${uuid} for user ${persistence.userUuid} by uuid and userUuid: ${(error as Error).message}`,
      )

      return null
    }
  }

  async findAll(query: ItemQuery): Promise<Item[]> {
    const persistence = await this.createFindAllQueryBuilder(query).getMany()

    const domainItems: Item[] = []
    for (const persistencItem of persistence) {
      try {
        domainItems.push(this.mapper.toDomain(persistencItem))
      } catch (error) {
        this.logger.error(
          `Failed to map item ${persistencItem.uuid} for user ${persistencItem.userUuid} to domain: ${
            (error as Error).message
          }`,
        )
      }
    }

    return domainItems
  }

  async countAll(query: ItemQuery): Promise<number> {
    return this.createFindAllQueryBuilder(query).getCount()
  }

  async markItemsAsDeleted(itemUuids: Array<string>, updatedAtTimestamp: number): Promise<void> {
    await this.ormRepository
      .createQueryBuilder('item')
      .update()
      .set({
        deleted: true,
        content: null,
        encItemKey: null,
        authHash: null,
        updatedAtTimestamp,
      })
      .where('uuid IN (:...uuids)', {
        uuids: itemUuids,
      })
      .execute()
  }

  protected createFindAllQueryBuilder(query: ItemQuery): SelectQueryBuilder<SQLItem> {
    const queryBuilder = this.ormRepository.createQueryBuilder('item')

    if (query.sortBy !== undefined && query.sortOrder !== undefined) {
      queryBuilder.orderBy(`item.${query.sortBy}`, query.sortOrder)
    }

    if (query.includeSharedVaultUuids !== undefined && query.includeSharedVaultUuids.length > 0) {
      if (query.userUuid) {
        queryBuilder.where('(item.user_uuid = :userUuid OR item.shared_vault_uuid IN (:...includeSharedVaultUuids))', {
          userUuid: query.userUuid,
          includeSharedVaultUuids: query.includeSharedVaultUuids,
        })
      } else {
        queryBuilder.where('item.shared_vault_uuid IN (:...includeSharedVaultUuids)', {
          includeSharedVaultUuids: query.includeSharedVaultUuids,
        })
      }
    } else if (query.exclusiveSharedVaultUuids !== undefined && query.exclusiveSharedVaultUuids.length > 0) {
      queryBuilder.where('item.shared_vault_uuid IN (:...exclusiveSharedVaultUuids)', {
        exclusiveSharedVaultUuids: query.exclusiveSharedVaultUuids,
      })
    } else if (query.userUuid !== undefined) {
      queryBuilder.where('item.user_uuid = :userUuid', { userUuid: query.userUuid })
    }

    if (query.uuids && query.uuids.length > 0) {
      queryBuilder.andWhere('item.uuid IN (:...uuids)', { uuids: query.uuids })
    }
    if (query.deleted !== undefined) {
      queryBuilder.andWhere('item.deleted = :deleted', { deleted: query.deleted })
    }
    if (query.contentType) {
      if (Array.isArray(query.contentType)) {
        queryBuilder.andWhere('item.content_type IN (:...contentTypes)', { contentTypes: query.contentType })
      } else {
        queryBuilder.andWhere('item.content_type = :contentType', { contentType: query.contentType })
      }
    }
    if (query.lastSyncTime && query.syncTimeComparison) {
      queryBuilder.andWhere(`item.updated_at_timestamp ${query.syncTimeComparison} :lastSyncTime`, {
        lastSyncTime: query.lastSyncTime,
      })
    }
    if (query.createdBetween !== undefined) {
      queryBuilder.andWhere('item.created_at >= :createdAfter AND item.created_at <= :createdBefore', {
        createdAfter: query.createdBetween[0].toISOString(),
        createdBefore: query.createdBetween[1].toISOString(),
      })
    }
    if (query.offset !== undefined) {
      queryBuilder.skip(query.offset)
    }
    if (query.limit !== undefined) {
      queryBuilder.take(query.limit)
    }

    return queryBuilder
  }
}
