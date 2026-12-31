import { doListItemPropsMeritRerender } from './AbstractListItemProps'
import { AbstractListItemProps } from './AbstractListItemProps'
import { ListableContentItem } from './ListableContentItem'

describe('doListItemPropsMeritRerender', () => {
  const item = { uuid: 'item-uuid' } as ListableContentItem

  const baseProps = {
    item,
    tags: [],
    selected: false,
    hideDate: false,
    hideTags: false,
    hidePreview: false,
    sortBy: undefined,
    isMobileScreen: false,
  } as unknown as AbstractListItemProps<ListableContentItem>

  it('does not merit a rerender when props are unchanged', () => {
    expect(doListItemPropsMeritRerender(baseProps, { ...baseProps })).toBe(false)
  })

  it('merits a rerender when the shared mobile-screen state flips', () => {
    expect(doListItemPropsMeritRerender(baseProps, { ...baseProps, isMobileScreen: true })).toBe(true)
    expect(doListItemPropsMeritRerender({ ...baseProps, isMobileScreen: true }, baseProps)).toBe(true)
  })
})
