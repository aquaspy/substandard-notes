import { splitQueryInString } from '@/Utils'
import { classNames } from '@standardnotes/utils'
import { getTitleForLinkedTag } from '@/Utils/Items/Display/getTitleForLinkedTag'
import { getIconForItem } from '@/Utils/Items/Icons/getIconForItem'
import { LinkableItem } from '@/Utils/Items/Search/LinkableItem'
import { observer } from 'mobx-react-lite'
import { useApplication } from '../ApplicationProvider'
import Icon from '../Icon/Icon'
import { getItemTitleInContextOfLinkBubble } from '@/Utils/Items/Search/doesItemMatchSearchQuery'

type Props = {
  item: LinkableItem
  searchQuery?: string
}

const LinkedItemMeta = ({ item, searchQuery }: Props) => {
  const application = useApplication()
  const iconData = getIconForItem(item, application)
  const tagTitle = getTitleForLinkedTag(item, application)
  const title = getItemTitleInContextOfLinkBubble(item)

  return (
    <>
      {iconData && <Icon type={iconData[0]} className={classNames('flex-shrink-0', iconData[1])} />}
      <div className="min-w-0 flex-grow break-words text-left text-base lg:text-sm">
        {tagTitle && <span className="text-passive-1">{tagTitle.titlePrefix}</span>}
        {searchQuery
          ? splitQueryInString(title, searchQuery).map((substring, index) => (
              <span
                key={index}
                className={`${
                  substring.toLowerCase() === searchQuery.toLowerCase()
                    ? 'whitespace-pre-wrap font-bold'
                    : 'whitespace-pre-wrap '
                }`}
              >
                {substring}
              </span>
            ))
          : title}
      </div>
    </>
  )
}

export default observer(LinkedItemMeta)
