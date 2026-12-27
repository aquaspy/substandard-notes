import { WebApplication } from '@/Application/WebApplication'
import { NoteType, PrefKey, SNNote, PrefValue } from '@standardnotes/snjs'
import { WebApplicationInterface } from '@standardnotes/ui-services'
import { parseAndCreateZippableFileName, sanitizeFileName } from '@standardnotes/utils'
import { AppName, jtString } from '@standardnotes/features'
import { c } from 'ttag'

export const getNoteFormat = (application: WebApplicationInterface, note: SNNote) => {
  if (note.noteType === NoteType.Super) {
    return 'txt'
  }

  const editor = application.componentManager.editorForNote(note)
  return editor.fileType
}

export const getNoteFileName = (application: WebApplicationInterface, note: SNNote): string => {
  const format = getNoteFormat(application, note)
  const filename = sanitizeFileName(note.title)
  return `${filename}.${format}`
}

export const getNoteBlob = async (
  application: WebApplication,
  note: SNNote,
  _superEmbedBehavior?: PrefValue[PrefKey.SuperNoteExportEmbedBehavior],
) => {
  const format: string = getNoteFormat(application, note)
  let type: string
  switch (format) {
    case 'html':
      type = 'text/html'
      break
    case 'json':
      type = 'application/json'
      break
    case 'md':
      type = 'text/markdown'
      break
    case 'pdf':
      type = 'application/pdf'
      break
    default:
      type = 'text/plain'
      break
  }
  const blob = new Blob([note.text], {
    type,
  })
  return blob
}

export const noteHasEmbeddedFiles = (note: SNNote) => {
  return note.text.includes('"type":"snfile"')
}

export const createNoteExport = async (
  application: WebApplication,
  notes: SNNote[],
): Promise<
  | {
      blob: Blob
      fileName: string
    }
  | undefined
> => {
  if (notes.length === 0) {
    return
  }

  if (notes.length === 1) {
    const blob = await getNoteBlob(application, notes[0])
    const fileName = getNoteFileName(application, notes[0])
    return {
      blob,
      fileName,
    }
  }

  const zip = await import('@zip.js/zip.js')
  const zipFS = new zip.fs.FS()
  const { root } = zipFS

  const filenameCounts: Record<string, number> = {}

  for (const note of notes) {
    const blob = await getNoteBlob(application, note)
    const _name = parseAndCreateZippableFileName(getNoteFileName(application, note))

    filenameCounts[_name] = filenameCounts[_name] == undefined ? 0 : filenameCounts[_name] + 1

    const currentFileNameIndex = filenameCounts[_name]

    const fileName = parseAndCreateZippableFileName(_name, currentFileNameIndex > 0 ? ` - ${currentFileNameIndex}` : '')

    root.addBlob(fileName, blob)
  }

  const zippedBlob = await zipFS.exportBlob()
  const formattedDate = application.archiveService.formattedDateForExports()

  return {
    blob: zippedBlob,
    fileName: jtString(c('B4.Notes.EditorOptions.Label').jt`${AppName} Export - ${formattedDate}.zip`),
  }
}
