import { NoteContent, SNNote, classNames } from '@standardnotes/snjs'
import { useCallback, useEffect, useRef } from 'react'
import { c } from 'ttag'
import { MutuallyExclusiveMediaQueryBreakpoints, useMediaQuery } from '@/Hooks/useMediaQuery'
import { useLinkingController } from '@/Controllers/LinkingControllerProvider'
import LinkedItemBubblesContainer from '../LinkedItems/LinkedItemBubblesContainer'
import { getScrollParent } from '@/Utils'

export const ReadonlyNoteContent = ({
  note,
  content,
  showLinkedItems = true,
  scrollPos,
  shouldSyncScroll,
  onScroll,
}: {
  note: SNNote
  content: NoteContent
  showLinkedItems?: boolean
  scrollPos?: number
  shouldSyncScroll?: boolean
  onScroll?: ({ target }: { target: EventTarget | null }) => void
}) => {
  const linkingController = useLinkingController()

  const isMobileScreen = useMediaQuery(MutuallyExclusiveMediaQueryBreakpoints.sm)

  const containerRef = useRef<HTMLDivElement>(null)
  const scrollerRef = useRef<HTMLElement | null>()

  const setScroller = useCallback(() => {
    if (scrollerRef.current) {
      return
    }

    scrollerRef.current = containerRef.current?.querySelector<HTMLElement>('textarea, .ContentEditable__root')

    if (!scrollerRef.current) {
      return
    }

    const isScrollerOverflowing = scrollerRef.current.scrollHeight > scrollerRef.current.clientHeight
    if (!isScrollerOverflowing) {
      const closestScrollParent = getScrollParent(scrollerRef.current)
      if (closestScrollParent) {
        scrollerRef.current = closestScrollParent
      }
    }
  }, [])

  useEffect(() => {
    if (!shouldSyncScroll) {
      return
    }

    if (!containerRef.current) {
      return
    }

    if (!scrollerRef.current) {
      setScroller()
    }

    scrollerRef.current?.scrollTo({
      top: scrollPos,
    })
  }, [scrollPos, setScroller, shouldSyncScroll])


  return (
    <div className="flex h-full flex-grow flex-col overflow-hidden" ref={containerRef}>
      <div className={classNames('w-full px-4 pt-4 text-base font-bold')}>
        <div className="title">{content.title}</div>
      </div>
      {showLinkedItems && (
        <LinkedItemBubblesContainer
          item={note}
          linkingController={linkingController}
          readonly
          className={{ base: 'mt-2 px-4', withToggle: '!mt-1 !pt-0' }}
          isCollapsedByDefault={isMobileScreen}
        />
      )}
      <div className="relative mt-3 min-h-0 flex-grow overflow-hidden">
          {content.text.length ? (
            <textarea
              readOnly={true}
              className="font-editor h-full w-full resize-none border-0 bg-default p-4 pt-0 text-editor text-text"
              value={content.text}
              onScroll={onScroll}
            />
          ) : (
            <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-passive-0">
              {c('B4.Notes.EditingUI.Label').t`Empty note.`}
            </div>
          )}
      </div>
    </div>
  )
}
