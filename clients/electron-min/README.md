# Minimal Electron comparison shell

This is not the product desktop app. It is the smallest Electron window that
loads a URL, used as the control side in the Tauri memory and startup
comparison.

```bash
npm install
npm install-scripts approve electron
node node_modules/electron/install.js
```

Newer npm versions block Electron's postinstall download. Run the install script
with Node 22: on Node 26 the cached zip extraction stops early and leaves no
binary.

```bash
./node_modules/.bin/electron .
SUBSTANDARD_NOTES_MEASURE=1 ./node_modules/.bin/electron .
```

It loads `https://substandardnotes.com` by default. Pass `--server <url>` to
measure against a local instance.

It prints `READY <ms>` when the page finishes loading. Electron is pinned to
`35.2.0`, the version the upstream Standard Notes desktop package uses.

Both shells load the same server, the same account and the same build of the web
app. The comparison only covers shell overhead, not product parity.
