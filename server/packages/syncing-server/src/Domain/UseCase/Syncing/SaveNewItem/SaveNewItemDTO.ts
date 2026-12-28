import { DomainEventPublisherInterface } from '@standardnotes/domain-events'

import { ItemHash } from '../../../Item/ItemHash'
import { ItemRepositoryInterface } from '../../../Item/ItemRepositoryInterface'

export interface SaveNewItemDTO {
  userUuid: string
  itemHash: ItemHash
  sessionUuid: string | null
  itemRepository?: ItemRepositoryInterface
  eventPublisher?: DomainEventPublisherInterface
}
