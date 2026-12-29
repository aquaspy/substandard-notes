import { ContentType } from '@standardnotes/snjs'
import { DecryptedItemInterface } from '@standardnotes/snjs'
import { WebApplicationInterface } from '@standardnotes/ui-services'
import { getLinkingSearchResults } from './getSearchResults'

function createItem(
  overrides: Partial<DecryptedItemInterface> & { title: string },
): DecryptedItemInterface {
  return {
    uuid: Math.random().toString(),
    content_type: ContentType.TYPES.Tag,
    archived: false,
    trashed: false,
    references: [],
    ...overrides,
  } as unknown as DecryptedItemInterface
}

function createApplication(items: DecryptedItemInterface[]): WebApplicationInterface {
  return {
    items: {
      getItems: jest.fn().mockReturnValue(items),
      getTagLongTitle: (tag: DecryptedItemInterface) => tag.title ?? '',
    },
  } as unknown as WebApplicationInterface
}

describe('getLinkingSearchResults', () => {
  const activeItem = createItem({ title: 'Active Note', uuid: 'active-uuid', content_type: ContentType.TYPES.Note })

  it('returns unlinked tags on empty query when returnEmptyIfQueryEmpty is false', () => {
    const tag = createItem({ title: 'Work', uuid: 'tag-1' })
    const note = createItem({ title: 'Another Note', uuid: 'note-1', content_type: ContentType.TYPES.Note })
    const application = createApplication([tag, note, activeItem])

    const results = getLinkingSearchResults('', application, activeItem, { returnEmptyIfQueryEmpty: false })

    expect(results.unlinkedItems.map((item) => item.uuid)).toContain('tag-1')
    expect(results.unlinkedItems.map((item) => item.uuid)).toContain('note-1')
    expect(results.unlinkedItems.map((item) => item.uuid)).not.toContain('active-uuid')
    expect(results.shouldShowCreateTag).toBe(false)
  })

  it('excludes archived and trashed items on empty query', () => {
    const tag = createItem({ title: 'Work', uuid: 'tag-1' })
    const archivedTag = createItem({ title: 'Archived Tag', uuid: 'tag-archived', archived: true })
    const trashedTag = createItem({ title: 'Trashed Tag', uuid: 'tag-trashed', trashed: true })
    const archivedNote = createItem({
      title: 'Archived Note',
      uuid: 'note-archived',
      content_type: ContentType.TYPES.Note,
      archived: true,
    })
    const application = createApplication([tag, archivedTag, trashedTag, archivedNote, activeItem])

    const results = getLinkingSearchResults('', application, activeItem, { returnEmptyIfQueryEmpty: false })

    const uuids = results.unlinkedItems.map((item) => item.uuid)
    expect(uuids).toContain('tag-1')
    expect(uuids).not.toContain('tag-archived')
    expect(uuids).not.toContain('tag-trashed')
    expect(uuids).not.toContain('note-archived')
  })

  it('excludes already-linked items from unlinkedItems on empty query', () => {
    const linkedTag = createItem({ title: 'Linked', uuid: 'tag-linked' })
    const unlinkedTag = createItem({ title: 'Unlinked', uuid: 'tag-unlinked' })
    const activeWithRef = createItem({
      title: 'Active Note',
      uuid: 'active-uuid',
      content_type: ContentType.TYPES.Note,
      references: [{ uuid: 'tag-linked' }],
    } as Partial<DecryptedItemInterface> & { title: string })
    const application = createApplication([linkedTag, unlinkedTag, activeWithRef])

    const results = getLinkingSearchResults('', application, activeWithRef, { returnEmptyIfQueryEmpty: false })

    expect(results.unlinkedItems.map((item) => item.uuid)).toEqual(['tag-unlinked'])
    expect(results.linkedItems.map((item) => item.uuid)).toEqual(['tag-linked'])
  })

  it('does not offer to create a tag for a whitespace-only query', () => {
    const tag = createItem({ title: 'Work', uuid: 'tag-1' })
    const application = createApplication([tag, activeItem])

    const results = getLinkingSearchResults('   ', application, activeItem, { returnEmptyIfQueryEmpty: false })

    expect(results.shouldShowCreateTag).toBe(false)
  })

  it('returns empty on empty query by default', () => {
    const tag = createItem({ title: 'Work', uuid: 'tag-1' })
    const application = createApplication([tag, activeItem])

    const results = getLinkingSearchResults('', application, activeItem)

    expect(results.unlinkedItems).toHaveLength(0)
    expect(results.shouldShowCreateTag).toBe(false)
  })

  it('filters by typed query and offers tag creation for a new title', () => {
    const tag = createItem({ title: 'Work', uuid: 'tag-1' })
    const application = createApplication([tag, activeItem])

    const results = getLinkingSearchResults('New Tag', application, activeItem, { returnEmptyIfQueryEmpty: false })

    expect(results.unlinkedItems).toHaveLength(0)
    expect(results.shouldShowCreateTag).toBe(true)
  })

  it('does not offer tag creation when the typed query exactly matches an existing tag', () => {
    const tag = createItem({ title: 'Work', uuid: 'tag-1' })
    const application = createApplication([tag, activeItem])

    const results = getLinkingSearchResults('Work', application, activeItem, { returnEmptyIfQueryEmpty: false })

    expect(results.unlinkedItems.map((item) => item.uuid)).toContain('tag-1')
    expect(results.shouldShowCreateTag).toBe(false)
  })

  it('matches typed queries case-insensitively', () => {
    const tag = createItem({ title: 'Work', uuid: 'tag-1' })
    const application = createApplication([tag, activeItem])

    const results = getLinkingSearchResults('work', application, activeItem, { returnEmptyIfQueryEmpty: false })

    expect(results.unlinkedItems.map((item) => item.uuid)).toContain('tag-1')
  })
})
