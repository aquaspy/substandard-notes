# Substandard Notes desktop

Electron shell for Substandard Notes. The window loads the local web client from `app/index.html` and talks to the configured server. It is the official Substandard Notes desktop client; the Tauri shell under `clients/tauri` is a prototype only.

## Security model

- `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, `webSecurity: true`
- No `@electron/remote`; a whitelisted, sender-checked IPC bridge exposed with `contextBridge`
- Local `file://` assets with a strict content security policy
- Navigation away from the app URL blocked; only `http:`/`https:` links open externally
- Camera, microphone, geolocation, notifications and other permission requests denied by default
- No embedded home server, extensions server, component packages or attachment backups

Electron 45 removed the renderer `Buffer` global. A bundled `buffer/` polyfill loads before `app.js` and inside the preload. This keeps Node disabled.

## Development

Requirements: Node.js 22.14.0 and Yarn 4.19.0. Native `keytar` builds need the usual `node-gyp` toolchain. See `../../UPSTREAM.md`.

From the repository root:

```bash
cd app
yarn install
yarn workspace @standardnotes/desktop build
./packages/desktop/node_modules/electron/dist/electron ./packages/desktop/app
```

Set `DEFAULT_SYNC_SERVER` at build time to point the renderer at a server:

```bash
DEFAULT_SYNC_SERVER=https://notes.example.com/api \
  yarn workspace @standardnotes/desktop build
```

The main process reads its default server URL from the build constant. Runtime preferences and the keychain live in the Electron user data directory. Run your own server with the root Docker Compose stack; the desktop client does not embed one.

## Tests and measurement

```bash
yarn workspace @standardnotes/desktop tsc
yarn workspace @standardnotes/desktop lint
yarn workspace @standardnotes/desktop ava
```

`SUBSTANDARD_NOTES_MEASURE=1` prints `READY <ms>` when the page finishes loading. `scripts/perf/measure-desktop.mjs` uses that line to record startup, CPU and RSS.

## Custom server sessions

The window runs on `file://`, so requests to a different origin are cross-site. For a self-hosted server, either serve the API over HTTPS with `COOKIE_SAME_SITE=None` and `COOKIE_SECURE=true`, or set `FORCE_LEGACY_SESSIONS=true` on the home-server so the desktop client can use header sessions. The default instance already negotiates header sessions.

## Release

`electron-builder` 26 builds Linux AppImage, deb and rpm in CI, with macOS/Windows targets available when signing is configured. The repository does not ship signing keys. Update feeds point at `aquaspy/substandard-notes` releases.
