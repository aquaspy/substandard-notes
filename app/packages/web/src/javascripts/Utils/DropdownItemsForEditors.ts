import { GetIframeAndNativeEditors, NativeFeatureIdentifier, NoteType } from '@standardnotes/features'
import { getIconAndTintForNoteType } from './Items/Icons/getIconAndTintForNoteType'
import { DropdownItem } from '@/Components/Dropdown/DropdownItem'
import { WebApplicationInterface } from '@standardnotes/ui-services'
import { classNames } from '@standardnotes/snjs'

export type EditorOption = DropdownItem & {
  value: string
  isLabs?: boolean
}

/**
 * Substandard Notes ships the Plain Editor only, so the editor picker
 * (new-note defaults and header preferences) offers just that one.
 */
export function getDropdownItemsForAllEditors(_application: WebApplicationInterface): EditorOption[] {
  const plainEditor = GetIframeAndNativeEditors().find(
    (editor) => editor.identifier === NativeFeatureIdentifier.TYPES.PlainEditor,
  )

  if (!plainEditor) {
    return [
      {
        label: 'Plain text',
        value: NativeFeatureIdentifier.TYPES.PlainEditor,
      },
    ]
  }

  const [iconType, tint] = getIconAndTintForNoteType(plainEditor.note_type)

  return [
    {
      label: plainEditor.name,
      value: plainEditor.identifier,
      ...(iconType ? { icon: iconType } : null),
      ...(tint
        ? {
            iconClassName: classNames(
              `text-accessory-tint-${tint}`,
              plainEditor.note_type === NoteType.Plain && 'group-hover:text-info-contrast',
            ),
          }
        : null),
    },
  ]
}
