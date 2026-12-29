import { LoggingDomain, log } from './../../../Logging'
import { PlaintextBackupsMapping, DesktopWatchedDirectoriesChange } from '@web/Application/Device/DesktopSnjsExports'
import { AppState } from '../../../AppState'
import { promises as fs } from 'fs'
import { WebContents } from 'electron'
import { StoreKeys } from '../Store/StoreKeys'
import path from 'path'
import { MessageToWebApp } from '../../Shared/IpcMessages'
import { FilesManagerInterface } from '../File/FilesManagerInterface'
import { sanitizeFileName } from '@standardnotes/utils'
import { AppName } from '../Strings'

const TextBackupFileExtension = '.txt'

/**
 * Plaintext note backups only. The desktop client no longer stores or backs
 * up attachments, so the old encrypted file-backup code is intentionally gone.
 */
type BackupsPaths = {
  documentsDir: string | undefined
  homeDir: string | undefined
}

export class PlaintextBackupsManager {
  private plaintextMappingCache?: PlaintextBackupsMapping

  constructor(
    private appState: AppState,
    private webContents: WebContents,
    private filesManager: FilesManagerInterface,
    private paths: BackupsPaths,
  ) {}

  async joinPaths(...paths: string[]): Promise<string> {
    return path.join(...paths)
  }

  async wasLegacyTextBackupsExplicitlyDisabled(): Promise<boolean> {
    const value = this.appState.store.get(StoreKeys.LegacyTextBackupsDisabled)
    return value === true
  }

  async getUserDocumentsDirectory(): Promise<string | undefined> {
    return this.paths.documentsDir
  }

  async getLegacyTextBackupsLocation(): Promise<string | undefined> {
    const savedLocation = this.appState.store.get(StoreKeys.LegacyTextBackupsLocation)
    if (savedLocation) {
      return savedLocation
    }

    const LegacyTextBackupsDirectory = `${AppName} Backups`
    const homeDir = this.paths.homeDir
    if (homeDir) {
      return path.join(homeDir, LegacyTextBackupsDirectory)
    }

    return undefined
  }

  async getTextBackupsCount(location: string): Promise<number> {
    let files = await fs.readdir(location)
    files = files.filter((fileName) => fileName.endsWith(TextBackupFileExtension))
    return files.length
  }

  async saveTextBackupData(location: string, data: string): Promise<void> {
    log(LoggingDomain.Backups, 'Saving text backup data', 'to', location)

    try {
      await this.filesManager.ensureDirectoryExists(location)
      const name = `${new Date().toISOString().replace(/:/g, '-')}${TextBackupFileExtension}`
      const filePath = path.join(location, name)
      await fs.writeFile(filePath, data)
      log(LoggingDomain.Backups, 'Finished saving text backup data', { success: true })
    } catch (err) {
      console.error('An error occurred saving backup file', err)
      log(LoggingDomain.Backups, 'Finished saving text backup data', { success: false })
    }
  }

  private getPlaintextMappingFilePath(location: string): string {
    return path.join(location, '.settings', 'info.json')
  }

  private async getPlaintextMappingFileFromDisk(location: string): Promise<PlaintextBackupsMapping | undefined> {
    return this.filesManager.readJSONFile<PlaintextBackupsMapping>(this.getPlaintextMappingFilePath(location))
  }

  private async savePlaintextBackupsMappingFile(
    location: string,
    file: PlaintextBackupsMapping,
  ): Promise<'success' | 'failed'> {
    await this.filesManager.writeJSONFile(this.getPlaintextMappingFilePath(location), file)

    return 'success'
  }

  private defaultPlaintextMappingFileValue(): PlaintextBackupsMapping {
    return { version: '1.0', files: {} }
  }

  async getPlaintextBackupsMappingFile(location: string): Promise<PlaintextBackupsMapping> {
    if (this.plaintextMappingCache) {
      return this.plaintextMappingCache
    }

    let data = await this.getPlaintextMappingFileFromDisk(location)

    if (!data) {
      data = this.defaultPlaintextMappingFileValue()
    }

    this.plaintextMappingCache = data

    return data
  }

  async savePlaintextNoteBackup(
    location: string,
    uuid: string,
    name: string,
    tags: string[],
    data: string,
  ): Promise<void> {
    log(LoggingDomain.Backups, 'Saving plaintext note backup', uuid, 'to', location)

    const mapping = await this.getPlaintextBackupsMappingFile(location)
    if (!mapping.files[uuid]) {
      mapping.files[uuid] = []
    }

    const removeNoteFromAllDirectories = async () => {
      const records = mapping.files[uuid]
      for (const record of records) {
        const filePath = path.join(location, record.path)
        await this.filesManager.deleteFileIfExists(filePath)
      }
      mapping.files[uuid] = []
    }

    await removeNoteFromAllDirectories()

    const writeFileToPath = async (absolutePath: string, filename: string, data: string, forTag?: string) => {
      const findMappingRecord = (tag?: string) => {
        const records = mapping.files[uuid]
        return records.find((record) => record.tag === tag)
      }

      await this.filesManager.ensureDirectoryExists(absolutePath)

      const relativePath = forTag ?? ''
      const filenameWithSlashesEscaped = filename.replace(/\//g, '\u2215')
      const sanitizedFilename = sanitizeFileName(filenameWithSlashesEscaped)
      const fileAbsolutePath = path.resolve(absolutePath, relativePath, sanitizedFilename)

      if (!this.filesManager.isChildOfDir(path.resolve(absolutePath), fileAbsolutePath)) {
        throw new Error(`Plaintext backup path escapes backup directory: ${forTag}`)
      }

      await this.filesManager.writeFile(fileAbsolutePath, data)

      const existingRecord = findMappingRecord(forTag)
      if (!existingRecord) {
        mapping.files[uuid].push({
          tag: forTag,
          path: path.join(relativePath, sanitizedFilename),
        })
      } else {
        existingRecord.path = path.join(relativePath, sanitizedFilename)
        existingRecord.tag = forTag
      }
    }

    const uuidPart = uuid.split('-')[0]
    const condensedUuidPart = uuidPart.substring(0, 4)
    if (tags.length === 0) {
      await writeFileToPath(location, `${name}-${condensedUuidPart}.txt`, data)
    } else {
      for (const tag of tags) {
        await writeFileToPath(location, `${name}-${condensedUuidPart}.txt`, data, tag)
      }
    }
  }

  async persistPlaintextBackupsMappingFile(location: string): Promise<void> {
    if (!this.plaintextMappingCache) {
      return
    }

    await this.savePlaintextBackupsMappingFile(location, this.plaintextMappingCache)
  }

  async monitorPlaintextBackupsLocationForChanges(backupsDirectory: string): Promise<void> {
    const FEATURE_ENABLED = false
    if (!FEATURE_ENABLED) {
      return
    }

    try {
      const watcher = fs.watch(backupsDirectory, { recursive: true })
      for await (const event of watcher) {
        const { eventType, filename } = event
        if (!filename) {
          continue
        }

        if (eventType !== 'change' && eventType !== 'rename') {
          continue
        }
        const itemUuid = await this.findUuidForPlaintextBackupFileName(backupsDirectory, filename)
        if (itemUuid) {
          try {
            const change: DesktopWatchedDirectoriesChange = {
              itemUuid,
              path: path.join(backupsDirectory, filename),
              type: eventType,
              content: await fs.readFile(path.join(backupsDirectory, filename), 'utf-8'),
            }
            this.webContents.send(MessageToWebApp.WatchedDirectoriesChanges, [change])
          } catch (err) {
            log(LoggingDomain.Backups, 'Error processing watched change', err)
            continue
          }
        }
      }
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        return
      }
      throw err
    }
  }

  private async findUuidForPlaintextBackupFileName(
    backupsDirectory: string,
    targetFilename: string,
  ): Promise<string | undefined> {
    const mapping = await this.getPlaintextBackupsMappingFile(backupsDirectory)

    return Object.keys(mapping.files).find((uuid) => {
      const entries = mapping.files[uuid]
      for (const entry of entries) {
        if (path.basename(entry.path) === targetFilename) {
          return true
        }
      }
      return false
    })
  }
}
