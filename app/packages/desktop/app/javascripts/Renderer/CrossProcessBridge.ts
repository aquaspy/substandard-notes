import { PlaintextBackupsMapping } from '@web/Application/Device/DesktopSnjsExports'
import { NativeLocalizationState } from '@standardnotes/snjs'

export interface CrossProcessBridge {
  get useNativeKeychain(): boolean
  get rendererPath(): string
  get isMacOS(): boolean
  get appVersion(): string
  get useSystemMenuBar(): boolean
  closeWindow(): void
  minimizeWindow(): void
  maximizeWindow(): void
  unmaximizeWindow(): void
  isWindowMaximized(): boolean
  getKeychainValue(): Promise<unknown>
  setKeychainValue: (value: unknown) => Promise<void>
  clearKeychainValue(): Promise<boolean>
  displayAppMenu(): void
  onSearch(text: string): void
  destroyAllData(): void
  wasLegacyTextBackupsExplicitlyDisabled(): Promise<boolean>
  getLegacyTextBackupsLocation(): Promise<string | undefined>
  saveTextBackupData(location: string, data: string): Promise<void>
  savePlaintextNoteBackup(location: string, uuid: string, name: string, tags: string[], data: string): Promise<void>
  openLocation(path: string): Promise<void>
  presentDirectoryPickerForLocationChangeAndTransferOld(
    appendPath: string,
    oldLocation?: string,
  ): Promise<string | undefined>
  getDirectoryManagerLastErrorMessage(): Promise<string | undefined>
  getPlaintextBackupsMappingFile(location: string): Promise<PlaintextBackupsMapping>
  persistPlaintextBackupsMappingFile(location: string): Promise<void>
  getTextBackupsCount(location: string): Promise<number>
  getUserDocumentsDirectory(): Promise<string | undefined>
  monitorPlaintextBackupsLocationForChanges(backupsDirectory: string): Promise<void>
  joinPaths(...paths: string[]): Promise<string>
  syncMainProcessLocalization(state: NativeLocalizationState): Promise<void>
  readWebLocaleFile(relativePath: string): Promise<string>
}
