import type {
  DesktopDeviceInterface,
  Environment,
  RawKeychainValue,
  FileBackupReadToken,
  FileBackupReadChunkResponse,
  FileBackupsMapping,
  PlaintextBackupsMapping,
} from '@web/Application/Device/DesktopSnjsExports'
import type { DesktopExports } from '@web/Application/Device/DesktopExports'
import type { CrossProcessBridge } from './CrossProcessBridge'

/**
 * The renderer bundle must not embed a second copy of snjs/libsodium (1.18 MB
 * duplicated on every boot). The web bundle (web/app.js) already carries them
 * and exposes the runtime values this class needs on window.__desktopExports
 * (set by App.tsx at module evaluation time; index.html loads web/app.js
 * before renderer.js). Only type-only imports are used here so webpack elides
 * every @web/@standardnotes module from the renderer bundle.
 */
const desktopExports: DesktopExports | undefined = window.__desktopExports
if (!desktopExports) {
  throw new Error('window.__desktopExports is missing: web/app.js must evaluate before renderer.js on desktop')
}
const { WebOrDesktopDevice, Environment: EnvironmentValue } = desktopExports

export class DesktopDevice extends WebOrDesktopDevice implements DesktopDeviceInterface {
  public environment: Environment.Desktop = EnvironmentValue.Desktop
  public extensionsServerHost = ''

  constructor(
    private remoteBridge: CrossProcessBridge,
    appVersion: string,
  ) {
    super(appVersion)
  }

  // The desktop client uses an external server and no embedded home server.
  async getHomeServerUrl(): Promise<string | undefined> {
    return undefined
  }

  async getHomeServerLastErrorMessage(): Promise<string | undefined> {
    return 'The desktop client uses an external server. Start it with Docker or use substandardnotes.com.'
  }

  async isHomeServerRunning(): Promise<boolean> {
    return false
  }

  async activatePremiumFeatures(): Promise<string | undefined> {
    return undefined
  }

  async setHomeServerConfiguration(): Promise<void> {}

  async getHomeServerConfiguration(): Promise<string | undefined> {
    return undefined
  }

  async setHomeServerDataLocation(): Promise<void> {}

  startHomeServer(): Promise<string | undefined> {
    return Promise.resolve('The desktop client uses an external server.')
  }

  stopHomeServer(): Promise<string | undefined> {
    return Promise.resolve(undefined)
  }

  getHomeServerLogs(): Promise<string[]> {
    return Promise.resolve([])
  }

  openLocation(path: string): Promise<void> {
    return this.remoteBridge.openLocation(path)
  }

  presentDirectoryPickerForLocationChangeAndTransferOld(
    appendPath: string,
    oldLocation?: string | undefined,
  ): Promise<string | undefined> {
    return this.remoteBridge.presentDirectoryPickerForLocationChangeAndTransferOld(appendPath, oldLocation)
  }

  getDirectoryManagerLastErrorMessage(): Promise<string | undefined> {
    return this.remoteBridge.getDirectoryManagerLastErrorMessage()
  }

  // Attachments are not part of Substandard Notes. Keep the interface methods
  // as safe no-ops so old migrations cannot crash.
  async getFilesBackupsMappingFile(): Promise<FileBackupsMapping> {
    return { version: '1.0.0', files: {} }
  }

  async saveFilesBackupsFile(): Promise<'success' | 'failed'> {
    return 'failed'
  }

  async getFileBackupReadToken(): Promise<FileBackupReadToken> {
    throw new Error('File backups are not supported.')
  }

  async readNextChunk(): Promise<FileBackupReadChunkResponse> {
    throw new Error('File backups are not supported.')
  }

  async isLegacyFilesBackupsEnabled(): Promise<boolean> {
    return false
  }

  async getLegacyFilesBackupsLocation(): Promise<string | undefined> {
    return undefined
  }

  async migrateLegacyFileBackupsToNewStructure(): Promise<void> {}

  getPlaintextBackupsMappingFile(location: string): Promise<PlaintextBackupsMapping> {
    return this.remoteBridge.getPlaintextBackupsMappingFile(location)
  }

  persistPlaintextBackupsMappingFile(location: string): Promise<void> {
    return this.remoteBridge.persistPlaintextBackupsMappingFile(location)
  }

  getTextBackupsCount(location: string): Promise<number> {
    return this.remoteBridge.getTextBackupsCount(location)
  }

  async getKeychainValue(): Promise<RawKeychainValue> {
    return (await this.remoteBridge.getKeychainValue()) as RawKeychainValue
  }

  async setKeychainValue(value: RawKeychainValue) {
    await this.remoteBridge.setKeychainValue(value)
  }

  async clearRawKeychainValue() {
    await this.remoteBridge.clearKeychainValue()
  }

  syncComponents(): void {}

  onSearch(text: string) {
    this.remoteBridge.onSearch(text)
  }

  async clearAllDataFromDevice(workspaceIdentifiers: string[]): Promise<{ killsApplication: boolean }> {
    await super.clearAllDataFromDevice(workspaceIdentifiers)

    this.remoteBridge.destroyAllData()

    return { killsApplication: true }
  }

  wasLegacyTextBackupsExplicitlyDisabled(): Promise<boolean> {
    return this.remoteBridge.wasLegacyTextBackupsExplicitlyDisabled()
  }

  getUserDocumentsDirectory(): Promise<string | undefined> {
    return this.remoteBridge.getUserDocumentsDirectory()
  }

  getLegacyTextBackupsLocation(): Promise<string | undefined> {
    return this.remoteBridge.getLegacyTextBackupsLocation()
  }

  saveTextBackupData(workspaceId: string, data: string): Promise<void> {
    return this.remoteBridge.saveTextBackupData(workspaceId, data)
  }

  savePlaintextNoteBackup(location: string, uuid: string, name: string, tags: string[], data: string): Promise<void> {
    return this.remoteBridge.savePlaintextNoteBackup(location, uuid, name, tags, data)
  }

  monitorPlaintextBackupsLocationForChanges(backupsDirectory: string): Promise<void> {
    return this.remoteBridge.monitorPlaintextBackupsLocationForChanges(backupsDirectory)
  }

  joinPaths(...paths: string[]): Promise<string> {
    return this.remoteBridge.joinPaths(...paths)
  }

  async performHardReset(): Promise<void> {
    console.error('performHardReset is not yet implemented')
  }

  isDeviceDestroyed(): boolean {
    return false
  }

  async askForMediaAccess(): Promise<boolean> {
    return false
  }
}
