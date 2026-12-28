import './BufferGlobal'
import { MessageToWebApp } from '../Shared/IpcMessages'
import { ElectronMainEvents, MainEventHandler } from '../Shared/ElectronMainEvents'
import { CrossProcessBridge } from './CrossProcessBridge'

const { contextBridge, ipcRenderer } = require('electron')

const callChannel = 'substandard-notes:bridge-call'
const getChannel = 'substandard-notes:bridge-get'

const call = (method: string, ...args: unknown[]) => ipcRenderer.invoke(callChannel, method, args)
const get = (property: string) => ipcRenderer.sendSync(getChannel, property)

const bridge: CrossProcessBridge = {
  get useNativeKeychain() {
    return get('useNativeKeychain') as boolean
  },
  get isMacOS() {
    return get('isMacOS') as boolean
  },
  get appVersion() {
    return get('appVersion') as string
  },
  get useSystemMenuBar() {
    return get('useSystemMenuBar') as boolean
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
