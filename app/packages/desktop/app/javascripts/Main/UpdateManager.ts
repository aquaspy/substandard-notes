import { compareVersions } from 'compare-versions'
import { BrowserWindow, dialog, shell } from 'electron'
import electronLog from 'electron-log'
import { MessageType } from '../../../test/TestIpcMessage'
import { AppState } from '../../AppState'
import { MessageToWebApp } from '../Shared/IpcMessages'
import { StoreKeys } from './Store/StoreKeys'
import { updates as str } from './Strings'
import { autoUpdatingAvailable } from './Types/Constants'
import { handleTestMessage } from './Utils/Testing'
import { isTesting } from './Utils/Utils'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function logError(...message: any) {
  console.error('updateManager:', ...message)
}

if (isTesting()) {
  // eslint-disable-next-line no-var
  var notifiedStateUpdate = false
}

/**
 * Minimum interval between automatic update checks. Persisted in the store so
 * the cooldown survives restarts; manual menu checks always bypass it.
 */
const UPDATE_CHECK_COOLDOWN_MS = 12 * 60 * 60 * 1000

type UpdateStateListener = () => void

/**
 * Plain observable state with a tiny typed event emitter, replacing mobx in
 * the main process bundle (mobx was only used here and for one menu autorun).
 */
export class UpdateState {
  latestVersion: string | null = null
  enableAutoUpdate: boolean
  checkingForUpdate = false
  autoUpdateDownloaded = false
  lastCheck: Date | null = null

  private listeners = new Set<UpdateStateListener>()

  constructor(private appState: AppState) {
    this.enableAutoUpdate = autoUpdatingAvailable && appState.store.get(StoreKeys.EnableAutoUpdate)
    this.lastCheck = null

    if (isTesting()) {
      handleTestMessage(MessageType.UpdateState, () => ({
        lastCheck: this.lastCheck,
      }))
    }
  }

  subscribe(listener: UpdateStateListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener()
    }
  }

  get updateNeeded(): boolean {
    if (this.latestVersion) {
      return compareVersions(this.latestVersion, this.appState.version) === 1
    } else {
      return false
    }
  }

  toggleAutoUpdate(): void {
    this.enableAutoUpdate = !this.enableAutoUpdate
    this.appState.store.set(StoreKeys.EnableAutoUpdate, this.enableAutoUpdate)
    this.emit()
  }

  setCheckingForUpdate(checking: boolean): void {
    this.checkingForUpdate = checking
    this.emit()
  }

  autoUpdateHasBeenDownloaded(version: string | null): void {
    this.autoUpdateDownloaded = true
    this.latestVersion = version
    this.emit()
  }

  checkedForUpdate(latestVersion: string | null): void {
    this.lastCheck = new Date()
    this.latestVersion = latestVersion
    this.emit()
  }
}

let updatesSetup = false

export function setupUpdates(window: BrowserWindow, appState: AppState): void {
  if (!autoUpdatingAvailable) {
    return
  }
  if (updatesSetup) {
    throw Error('Already set up updates.')
  }
  const { store } = appState

  const { autoUpdater } = require('electron-updater') as typeof import('electron-updater')
  autoUpdater.logger = electronLog

  const updateState = appState.updates

  autoUpdater.on('update-downloaded', (info: { version?: string }) => {
    window.webContents.send(MessageToWebApp.UpdateAvailable, null)
    updateState.autoUpdateHasBeenDownloaded(info.version || null)
  })

  autoUpdater.on('error', (error: Error) => {
    const message = error.message || ''
    const offline =
      /ENOTFOUND|ETIMEDOUT|ECONNREFUSED|ERR_INTERNET_DISCONNECTED|net::|ERR_UPDATER_CHANNEL_FILE_NOT_FOUND|ERR_UPDATER_LATEST_VERSION_NOT_FOUND/i.test(
        message,
      )
    if (!offline) {
      logError(error)
    }
  })
  autoUpdater.on(MessageToWebApp.UpdateAvailable, (info: { version?: string }) => {
    updateState.checkedForUpdate(info.version || null)
    if (updateState.enableAutoUpdate) {
      const canUpdate = updateState.enableAutoUpdate
      autoUpdater.autoInstallOnAppQuit = canUpdate
      autoUpdater.autoDownload = canUpdate
    }
  })
  autoUpdater.on('update-not-available', (info: { version?: string }) => {
    updateState.checkedForUpdate(info.version || null)
  })

  updatesSetup = true

  if (isTesting()) {
    handleTestMessage(MessageType.AutoUpdateEnabled, () => store.get(StoreKeys.EnableAutoUpdate))
    handleTestMessage(MessageType.CheckForUpdate, () => checkForUpdate(appState, updateState))
    // eslint-disable-next-line block-scoped-var
    handleTestMessage(MessageType.UpdateManagerNotifiedStateChange, () => notifiedStateUpdate)
  } else {
    void checkForUpdate(appState, updateState)
  }
}

export function openChangelog(): void {
  const url = 'https://github.com/aquaspy/substandard-notes/releases'
  void shell.openExternal(url)
}

function quitAndInstall(window: BrowserWindow) {
  setTimeout(() => {
    const { autoUpdater } = require('electron-updater') as typeof import('electron-updater')
    // index.js prevents close event on some platforms
    window.removeAllListeners('close')
    window.close()
    autoUpdater.quitAndInstall(false)
  }, 0)
}

export async function showUpdateInstallationDialog(parentWindow: BrowserWindow, appState: AppState): Promise<void> {
  if (!appState.updates.latestVersion) {
    return
  }

  const result = await dialog.showMessageBox(parentWindow, {
    type: 'info',
    title: str().updateReady.title,
    message: str().updateReady.message(appState.updates.latestVersion),
    buttons: [str().updateReady.installLater, str().updateReady.quitAndInstall],
    cancelId: 0,
  })

  const buttonIndex = result.response
  if (buttonIndex === 1) {
    quitAndInstall(parentWindow)
  }
}

export async function checkForUpdate(appState: AppState, state: UpdateState, userTriggered = false): Promise<void> {
  const { autoUpdater } = require('electron-updater') as typeof import('electron-updater')

  if (!autoUpdatingAvailable) {
    return
  }

  if (!userTriggered) {
    const lastCheck = appState.store.get(StoreKeys.LastUpdateCheck) ?? 0
    if (Date.now() - lastCheck < UPDATE_CHECK_COOLDOWN_MS) {
      return
    }
  }

  if (state.enableAutoUpdate || userTriggered) {
    state.setCheckingForUpdate(true)

    try {
      const result = userTriggered ? await autoUpdater.checkForUpdatesAndNotify() : await autoUpdater.checkForUpdates()

      if (!result) {
        return
      }

      state.checkedForUpdate(result.updateInfo.version)
      // Persist the check time so the 12h cooldown survives restarts. Only
      // successful checks start the cooldown; failures retry on next launch.
      appState.store.set(StoreKeys.LastUpdateCheck, Date.now())

      if (userTriggered) {
        let message
        if (state.updateNeeded && state.latestVersion) {
          message = str().finishedChecking.updateAvailable(state.latestVersion)
        } else {
          message = str().finishedChecking.noUpdateAvailable(appState.version)
        }

        void dialog.showMessageBox({
          title: str().finishedChecking.title,
          message,
        })
      }
    } catch (error) {
      if (userTriggered) {
        void dialog.showMessageBox({
          title: str().finishedChecking.title,
          message: str().finishedChecking.error(JSON.stringify(error)),
        })
      }
    } finally {
      state.setCheckingForUpdate(false)
    }
  }
}
