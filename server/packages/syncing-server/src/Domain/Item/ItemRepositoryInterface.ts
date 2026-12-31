import { Uuid } from '@standardnotes/domain-core'

import { Item } from './Item'
import { ItemQuery } from './ItemQuery'
import { ExtendedIntegrityPayload } from './ExtendedIntegrityPayload'
import { ItemContentSizeDescriptor } from './ItemContentSizeDescriptor'

export interface ItemRepositoryInterface {
  deleteByUserUuidAndNotInSharedVault(userUuid: Uuid): Promise<void>
  deleteByUserUuidInSharedVaults(userUuid: Uuid, sharedVaultUuids: Uuid[]): Promise<void>
  findAll(query: ItemQuery): Promise<Item[]>
  countAll(query: ItemQuery): Promise<number>
  findContentSizeForComputingTransferLimit(query: ItemQuery): Promise<Array<ItemContentSizeDescriptor>>
  findDatesForComputingIntegrityHash(userUuid: string): Promise<Array<{ updated_at_timestamp: number }>>
  findItemsForComputingIntegrityPayloads(userUuid: string): Promise<ExtendedIntegrityPayload[]>
  findByUuidAndUserUuid(uuid: string, userUuid: string): Promise<Item | null>
  findByUuid(uuid: Uuid): Promise<Item | null>
  findByUuids(uuids: string[]): Promise<Item[]>
  runInTransaction<T>(fn: (repository: ItemRepositoryInterface) => Promise<T>): Promise<T>
  withSavepoint<T>(name: string, fn: () => Promise<T>): Promise<T>
  /**
   * Inserts a revision snapshot of the (already saved) item into the
   * `revisions_revisions` table. Implementations must run the insert on the
   * same connection/transaction as the item save when called on a
   * transactional repository, so item and revision commit atomically.
   */
  insertRevisionForItem(item: Item): Promise<void>
  remove(item: Item): Promise<void>
  removeByUuid(uuid: Uuid): Promise<void>
  insert(item: Item): Promise<void>
  update(item: Item): Promise<void>
  markItemsAsDeleted(itemUuids: Array<string>, updatedAtTimestamp: number): Promise<void>
  updateContentSize(itemUuid: string, contentSize: number): Promise<void>
  unassignFromSharedVault(sharedVaultUuid: Uuid): Promise<void>
  updateSharedVaultOwner(dto: { sharedVaultUuid: Uuid; fromOwnerUuid: Uuid; toOwnerUuid: Uuid }): Promise<void>
}
