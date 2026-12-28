/* eslint-disable no-console */
import { app, ipcMain, shell } from 'electron'
import log from 'electron-log'
import fs from 'fs-extra'
import path from 'path'
import './@types/modules'
import { initializeApplication } from './application'
import { enableExperimentalFeaturesForFileAccessFix } from './enableExperimentalWebFeatures'
import { CommandLineArgs } from './javascripts/Shared/CommandLineArgs'
import { setupTesting } from './javascripts/Main/Utils/Testing'
import { isTesting } from './javascripts/Main/Utils/Utils'

enableExperimentalFeaturesForFileAccessFix()

if (isTesting()) {
  setupTesting()
}

require('@electron/remote/main').initialize()

/** Allow a custom userData path to be used. */
const userDataPathIndex = process.argv.indexOf(CommandLineArgs.UserDataPath)

if (userDataPathIndex > 0) {
  let userDataPath = process.argv[userDataPathIndex + 1]
  if (typeof userDataPath === 'string') {
    userDataPath = path.resolve(userDataPath)

    /** Make sure the path is actually a writeable folder */
    try {
      fs.closeSync(fs.openSync(path.join(userDataPath, 'sn-test-file'), 'w'))
    } catch {
      console.error('Failed to write to provided user data path. Aborting')
      app.exit(1)
    }

    app.setPath('userData', userDataPath)
  }
}

log.transports.file.level = 'info'

process.on('uncaughtException', (err) => {
  console.error('Uncaught exception', err)
})

initializeApplication({
  app,
  shell,
  ipcMain,
})
