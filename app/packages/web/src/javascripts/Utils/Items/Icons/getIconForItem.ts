import { IconType, FileItem, SNNote, SNTag, DecryptedItemInterface, SmartView } from '@standardnotes/snjs'
import { getIconForFileType } from './getIconForFileType'
import { WebApplicationInterface } from '@standardnotes/ui-services'

export function getIconForItem(
  item: DecryptedItemInterface,
  _application: WebApplicationInterface,
): [IconType, string] | null {
  if (item instanceof SNNote) {
    return null
  } else if (item instanceof FileItem) {
    const icon = getIconForFileType(item.mimeType)
    return [icon, 'text-info']
  } else if (item instanceof SNTag || item instanceof SmartView) {
    return [item.iconString as IconType, 'text-info']
  }

  throw new Error('Unhandled case in getItemIcon')
}
