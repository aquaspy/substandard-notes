# Substandard Notes desktop

Electron shell for Substandard Notes. The window loads the local web client from `app/index.html` and talks to the configured server through `/api`.

## Security model

- `sandbox: true`
- `contextIsolation: true`
- `nodeIntegration: false`
- Local `file://` assets with a content security policy
- Navigation away from the app URL blocked
- External links opened through an allowlist

Electron 45 removed the renderer `Buffer` global. A bundled `buffer/` polyfill loads before `app.js` and inside the preload. This keeps Node disabled.

## Development

Requirements: Node.js 22.14.0 and Yarn 3.2.1. The first desktop install also needs Node 16 for the `decrypt` git dependency and a Python environment with `setuptools` for `node-gyp`. See `../../UPSTREAM.md`.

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

The main process reads its server URL from the build constant. Runtime preferences, the keychain and the embedded home-server manager live in the Electron user data directory.

## Tests and measurement

```bash
yarn workspace @standardnotes/desktop tsc
yarn workspace @standardnotes/desktop lint
```

`SUBSTANDARD_NOTES_MEASURE=1` prints `READY <ms>` when the page finishes loading. `scripts/perf/measure-desktop.mjs` uses that line to record startup, CPU and RSS.

## Session cookies

The window runs on `file://`, so requests to the server are cross-site. A plain-HTTP server with `SameSite=Lax` does not keep a session. For a desktop self-host, serve the API over HTTPS with `COOKIE_SAME_SITE=None` and `COOKIE_SECURE=true`, or load the client from the server origin.

## Release

`electron-builder` 26 builds Linux, macOS and Windows targets. The repository does not ship signing keys. Update feeds point at the Substandard Notes releases page.
