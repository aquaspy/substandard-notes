/** @see: https://medium.com/@TwitterArchiveEraser/notarize-electron-apps-7a5f988406db */

const fs = require('fs')
const path = require('path')
const electronNotarize = require('@electron/notarize')

module.exports = async function (params) {
  const platformName = params.electronPlatformName
  if (platformName !== 'darwin') {
    return
  }

  const { APPLE_TEAM_ID, NOTARIZE_APPLE_ID, NOTARIZE_APPLE_ID_PASSWORD } = process.env
  if (!APPLE_TEAM_ID || !NOTARIZE_APPLE_ID || !NOTARIZE_APPLE_ID_PASSWORD) {
    console.log('Skipping macOS notarization: Apple credentials are not configured.')
    return
  }

  console.log('afterSign hook triggered')

  const { appId } = JSON.parse(await fs.promises.readFile('./package.json')).build

  const appPath = path.join(params.appOutDir, `${params.packager.appInfo.productFilename}.app`)
  await fs.promises.access(appPath)

  console.log(`Notarizing ${appId} found at ${appPath}`)

  await electronNotarize.notarize({
    teamId: APPLE_TEAM_ID,
    appBundleId: appId,
    appPath: appPath,
    appleId: NOTARIZE_APPLE_ID,
    appleIdPassword: NOTARIZE_APPLE_ID_PASSWORD,
  })

  console.log(`Done notarizing ${appId}`)
}
