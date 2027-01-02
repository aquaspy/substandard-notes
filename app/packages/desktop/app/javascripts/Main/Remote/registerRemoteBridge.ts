import { BrowserWindow, ipcMain } from 'electron'
import { RemoteBridge } from './RemoteBridge'
import { CrossProcessBridge } from '../../Renderer/CrossProcessBridge'

const callChannel = 'substandard-notes:bridge-call'

const callableMethods: Array<keyof CrossProcessBridge> = [
  'closeWindow',
  'minimizeWindow',
  'maximizeWindow',
  'unmaximizeWindow',
  'isWindowMaximized',
  'getKeychainValue',
  'setKeychainValue',
  'clearKeychainValue',
  'displayAppMenu',
  'onSearch',
  'destroyAllData',
  'wasLegacyTextBackupsExplicitlyDisabled',
  'getLegacyTextBackupsLocation',
  'saveTextBackupData',
  'savePlaintextNoteBackup',
  'openLocation',
  'presentDirectoryPickerForLocationChangeAndTransferOld',
  'getDirectoryManagerLastErrorMessage',
  'getPlaintextBackupsMappingFile',
  'persistPlaintextBackupsMappingFile',
  'getTextBackupsCount',
  'getUserDocumentsDirectory',
  'monitorPlaintextBackupsLocationForChanges',
  'joinPaths',
  'syncMainProcessLocalization',
  'readWebLocaleFile',
]

/**
 * Exposes only the explicit bridge surface over IPC. There is no remote module
 * and no generic object access from the renderer. Static boot values reach the
 * preload through webPreferences.additionalArguments instead of a synchronous
 * IPC channel.
 */
export function registerRemoteBridge(window: BrowserWindow, bridge: RemoteBridge): void {
  const isTrustedSender = (event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent): boolean =>
    event.sender.id === window.webContents.id

  ipcMain.handle(callChannel, (event, method: string, args: unknown[]) => {
    if (!isTrustedSender(event)) {
      throw new Error('Untrusted IPC sender')
    }
    if (!callableMethods.includes(method as keyof CrossProcessBridge)) {
      throw new Error(`Unknown bridge method: ${method}`)
    }

    const fn = (bridge as unknown as Record<string, (...args: unknown[]) => unknown>)[method]
    if (typeof fn !== 'function') {
      throw new Error(`Bridge method is not callable: ${method}`)
    }

    return fn.apply(bridge, args)
  })

  window.on('closed', () => {
    ipcMain.removeHandler(callChannel)
  })
}
