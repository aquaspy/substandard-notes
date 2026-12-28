import { DomainEventPublisherInterface } from '@standardnotes/domain-events'

import { Item } from '../../../Item/Item'
import { ItemHash } from '../../../Item/ItemHash'
import { ItemRepositoryInterface } from '../../../Item/ItemRepositoryInterface'

export interface UpdateExistingItemDTO {
  existingItem: Item
  itemHash: ItemHash
  sessionUuid: string | null
  performingUserUuid: string
  isFreeUser: boolean
  itemRepository?: ItemRepositoryInterface
  eventPublisher?: DomainEventPublisherInterface
}
