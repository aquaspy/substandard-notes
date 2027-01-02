import './BufferGlobal'
import { MessageToWebApp } from '../Shared/IpcMessages'
import type { ElectronMainEvents, MainEventHandler } from '../Shared/ElectronMainEvents'
import type { CrossProcessBridge } from './CrossProcessBridge'

const { contextBridge, ipcRenderer } = require('electron')

const callChannel = 'substandard-notes:bridge-call'

const call = (method: string, ...args: unknown[]) => ipcRenderer.invoke(callChannel, method, args)

/**
 * Static boot values passed by the main process through
 * webPreferences.additionalArguments (`--sn-boot=<json>`). Reading them here
 * replaces four blocking ipcRenderer.sendSync round trips that used to run at
 * renderer boot. Verified on Electron 45: process.argv is available in
 * sandboxed preloads and carries additionalArguments.
 */
type BootArguments = {
  useNativeKeychain: boolean
  isMacOS: boolean
  appVersion: string
  useSystemMenuBar: boolean
}

const BOOT_ARG_PREFIX = '--sn-boot='

function readBootArguments(): BootArguments {
  const entry = process.argv.find((arg) => arg.startsWith(BOOT_ARG_PREFIX))
  if (!entry) {
    throw new Error(`missing ${BOOT_ARG_PREFIX} in process.argv`)
  }
  return JSON.parse(entry.slice(BOOT_ARG_PREFIX.length)) as BootArguments
}

const boot = readBootArguments()

const bridge: CrossProcessBridge = {
  get useNativeKeychain() {
    return boot.useNativeKeychain
  },
  get isMacOS() {
    return boot.isMacOS
  },
  get appVersion() {
    return boot.appVersion
  },
  get useSystemMenuBar() {
    return boot.useSystemMenuBar
  },
  closeWindow: () => void call('closeWindow'),
  minimizeWindow: () => void call('minimizeWindow'),
  maximizeWindow: () => void call('maximizeWindow'),
  unmaximizeWindow: () => void call('unmaximizeWindow'),
  isWindowMaximized: () => call('isWindowMaximized') as Promise<boolean>,
  getKeychainValue: () => call('getKeychainValue'),
  setKeychainValue: (value) => call('setKeychainValue', value) as Promise<void>,
  clearKeychainValue: () => call('clearKeychainValue') as Promise<boolean>,
  displayAppMenu: () => void call('displayAppMenu'),
  onSearch: (text) => void call('onSearch', text),
  destroyAllData: () => void call('destroyAllData'),
  wasLegacyTextBackupsExplicitlyDisabled: () => call('wasLegacyTextBackupsExplicitlyDisabled') as Promise<boolean>,
  getLegacyTextBackupsLocation: () => call('getLegacyTextBackupsLocation') as Promise<string | undefined>,
  saveTextBackupData: (location, data) => call('saveTextBackupData', location, data) as Promise<void>,
  savePlaintextNoteBackup: (location, uuid, name, tags, data) =>
    call('savePlaintextNoteBackup', location, uuid, name, tags, data) as Promise<void>,
  openLocation: (path) => call('openLocation', path) as Promise<void>,
  presentDirectoryPickerForLocationChangeAndTransferOld: (appendPath, oldLocation) =>
    call('presentDirectoryPickerForLocationChangeAndTransferOld', appendPath, oldLocation) as Promise<
      string | undefined
    >,
  getDirectoryManagerLastErrorMessage: () => call('getDirectoryManagerLastErrorMessage') as Promise<string | undefined>,
  getPlaintextBackupsMappingFile: (location) => call('getPlaintextBackupsMappingFile', location),
  persistPlaintextBackupsMappingFile: (location) =>
    call('persistPlaintextBackupsMappingFile', location) as Promise<void>,
  getTextBackupsCount: (location) => call('getTextBackupsCount', location) as Promise<number>,
  getUserDocumentsDirectory: () => call('getUserDocumentsDirectory') as Promise<string | undefined>,
  monitorPlaintextBackupsLocationForChanges: (backupsDirectory) =>
    call('monitorPlaintextBackupsLocationForChanges', backupsDirectory) as Promise<void>,
  joinPaths: (...paths) => call('joinPaths', ...paths) as Promise<string>,
  syncMainProcessLocalization: (state) => call('syncMainProcessLocalization', state) as Promise<void>,
  readWebLocaleFile: (relativePath) => call('readWebLocaleFile', relativePath) as Promise<string>,
}

const mainEvents: ElectronMainEvents = {
  setUpdateAvailableHandler: (handler: MainEventHandler) => ipcRenderer.on(MessageToWebApp.UpdateAvailable, handler),

  setWindowBlurredHandler: (handler: MainEventHandler) => ipcRenderer.on(MessageToWebApp.WindowBlurred, handler),

  setWindowFocusedHandler: (handler: MainEventHandler) => ipcRenderer.on(MessageToWebApp.WindowFocused, handler),

  setWatchedDirectoriesChangeHandler: (handler: MainEventHandler) =>
    ipcRenderer.on(MessageToWebApp.WatchedDirectoriesChanges, handler),

  setConsoleLogHandler: (handler: MainEventHandler) => ipcRenderer.on(MessageToWebApp.ConsoleLog, handler),
}

process.once('loaded', function () {
  contextBridge.exposeInMainWorld('electronRemoteBridge', bridge)
  contextBridge.exposeInMainWorld('electronMainEvents', mainEvents)
})
