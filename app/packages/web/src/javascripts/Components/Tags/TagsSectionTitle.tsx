import { observer } from 'mobx-react-lite'
import { FunctionComponent } from 'react'
import { c } from 'ttag'

const TagsSectionTitle: FunctionComponent = () => {
  return (
    <div className="title text-base md:text-sm">
      <span className="font-bold">{c('B4.Notes.TagsLinkedItems.Label').t`Tags`}</span>
    </div>
  )
}

export default observer(TagsSectionTitle)
