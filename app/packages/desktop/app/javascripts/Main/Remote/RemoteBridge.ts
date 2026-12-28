import { CrossProcessBridge } from '../../Renderer/CrossProcessBridge'
import { Store } from '../Store/Store'
import { StoreKeys } from '../Store/StoreKeys'

import { PlaintextBackupsMapping, DirectoryManagerInterface } from '@web/Application/Device/DesktopSnjsExports'
import { app, BrowserWindow } from 'electron'
import { KeychainInterface } from '../Keychain/KeychainInterface'
import { MenuManagerInterface } from '../Menus/MenuManagerInterface'
import { SearchManagerInterface } from '../Search/SearchManagerInterface'
import { RemoteDataInterface } from './DataInterface'
import { readWebLocaleFile, syncMainProcessLocalization } from '../Localization/MainProcessLocalization'
import { NativeLocalizationState } from '@standardnotes/snjs'
import { PlaintextBackupsManager } from '../Backups/PlaintextBackupsManager'

/**
 * The remaining bridge surface. Extensions, packages, embedded home-server and
 * attachment backups are gone; only window, keychain, search, plaintext note
 * backups and directory helpers remain.
 */
export class RemoteBridge implements CrossProcessBridge {
  constructor(
    private window: BrowserWindow,
    private keychain: KeychainInterface,
    private search: SearchManagerInterface,
    private data: RemoteDataInterface,
    private menus: MenuManagerInterface,
    private backups: PlaintextBackupsManager,
    private directoryManager: DirectoryManagerInterface,
  ) {}

  get useNativeKeychain() {
    return Store.get(StoreKeys.UseNativeKeychain) ?? true
  }

  get isMacOS() {
    return process.platform === 'darwin'
  }

  get appVersion() {
    return app.getVersion()
  }

  get useSystemMenuBar() {
    return Store.get(StoreKeys.UseSystemMenuBar)
  }

  closeWindow() {
    this.window.close()
  }

  minimizeWindow() {
    this.window.minimize()
  }

  maximizeWindow() {
    this.window.maximize()
  }

  unmaximizeWindow() {
    this.window.unmaximize()
  }

  async isWindowMaximized() {
    return this.window.isMaximized()
  }

  async getKeychainValue() {
    return this.keychain.getKeychainValue()
  }

  async setKeychainValue(value: unknown) {
    return this.keychain.setKeychainValue(value)
  }

  async clearKeychainValue() {
    return this.keychain.clearKeychainValue()
  }

  onSearch(text: string) {
    this.search.findInPage(text)
  }

  destroyAllData() {
    this.data.destroySensitiveDirectories()
  }

  displayAppMenu() {
    this.menus.popupMenu()
  }

  wasLegacyTextBackupsExplicitlyDisabled(): Promise<boolean> {
    return this.backups.wasLegacyTextBackupsExplicitlyDisabled()
  }

  getLegacyTextBackupsLocation(): Promise<string | undefined> {
    return this.backups.getLegacyTextBackupsLocation()
  }

  saveTextBackupData(location: string, data: string): Promise<void> {
    return this.backups.saveTextBackupData(location, data)
  }

  savePlaintextNoteBackup(location: string, uuid: string, name: string, tags: string[], data: string): Promise<void> {
    return this.backups.savePlaintextNoteBackup(location, uuid, name, tags, data)
  }

  async openLocation(path: string): Promise<void> {
    return this.directoryManager.openLocation(path)
  }

  async presentDirectoryPickerForLocationChangeAndTransferOld(
    appendPath: string,
    oldLocation?: string | undefined,
  ): Promise<string | undefined> {
    return this.directoryManager.presentDirectoryPickerForLocationChangeAndTransferOld(appendPath, oldLocation)
  }

  async getDirectoryManagerLastErrorMessage(): Promise<string | undefined> {
    return this.directoryManager.getDirectoryManagerLastErrorMessage()
  }

  getPlaintextBackupsMappingFile(location: string): Promise<PlaintextBackupsMapping> {
    return this.backups.getPlaintextBackupsMappingFile(location)
  }

  persistPlaintextBackupsMappingFile(location: string): Promise<void> {
    return this.backups.persistPlaintextBackupsMappingFile(location)
  }

  getTextBackupsCount(location: string): Promise<number> {
    return this.backups.getTextBackupsCount(location)
  }

  getUserDocumentsDirectory(): Promise<string | undefined> {
    return this.backups.getUserDocumentsDirectory()
  }

  monitorPlaintextBackupsLocationForChanges(backupsDirectory: string): Promise<void> {
    return this.backups.monitorPlaintextBackupsLocationForChanges(backupsDirectory)
  }

  joinPaths(...paths: string[]): Promise<string> {
    return this.backups.joinPaths(...paths)
  }

  syncMainProcessLocalization(state: NativeLocalizationState): Promise<void> {
    return syncMainProcessLocalization(state)
  }

  readWebLocaleFile(relativePath: string): Promise<string> {
    return readWebLocaleFile(relativePath)
  }
}
