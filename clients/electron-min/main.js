const { app, BrowserWindow } = require('electron')

const started = Date.now()

function serverUrl() {
  const index = process.argv.indexOf('--server')
  if (index !== -1 && process.argv[index + 1]) return process.argv[index + 1]
  return process.env.SUBSTANDARD_NOTES_SERVER || 'https://substandardnotes.com'
}

function main() {
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 720,
    minHeight: 480,
    title: 'Substandard Notes',
    show: true,
  })

  window.loadURL(serverUrl())

  window.webContents.on('did-finish-load', () => {
    if (process.env.SUBSTANDARD_NOTES_MEASURE) {
      console.log(`READY ${Date.now() - started} ms`)
    }
  })

  window.on('closed', () => app.quit())
}

app.whenReady().then(main)
app.on('window-all-closed', () => app.quit())
