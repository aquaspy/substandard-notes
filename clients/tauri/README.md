# Substandard Notes Tauri prototype

> This is a prototype, not the official desktop client. The official desktop client is `app/packages/desktop` (Electron), and releases build that package. This Tauri shell is kept as an experiment.

A small Tauri desktop client for a self-hosted Substandard Notes server. The
window loads the configured server URL directly, so the app stays same-origin
with the server and cookies, login, refresh and sync work as in a browser.

## Security model

- Zero IPC. The webview has no Tauri commands and no path to Rust.
- No capabilities, no plugins, no `withGlobalTauri`, and no Tauri asset
  protocol in the window.
- No embedded home server.
- No native keychain.
- No automatic backups. Manual export still downloads through the webview and
  is forced into the downloads directory.
- Remote servers must use HTTPS. Plain HTTP is accepted only for loopback hosts
  (`localhost`, `*.localhost`, loopback IP addresses).
- Server URLs with credentials, unsupported schemes, or an empty host are
  rejected.
- Navigation is locked to the exact server origin and `about:blank`. Other
  links open in the system browser only when they are HTTPS, loopback HTTP, or
  `mailto`. `tauri://`, `file://` and `javascript:` navigation is refused.
- New windows are always denied. Allowed external links open in the system
  browser.
- Downloads are limited to `http`, `https`, `blob` and `data` URLs. The
  destination is forced to `dirs::download_dir()` with a sanitized file name.
- The CSP is enforced by the server (`docker/web/server.mjs`). The client cannot
  set a CSP header for remote content and does not fake one. Instead the client
  refuses privileges and exposes no IPC.
- On Linux the app refuses to start without the WebKit sandbox. It checks that
  `bwrap` exists in `PATH` and that `bwrap --ro-bind / / --dev /dev --proc /proc true`
  succeeds, then sets `WEBKIT_FORCE_SANDBOX=1` before GTK/WebKit initializes.
  `SUBSTANDARD_NOTES_ALLOW_UNSANDBOXED=1` bypasses the refusal with a loud
  warning.
- Linux artifacts are deb, rpm and AppImage. The AppImage cannot enable the
  WebKit bubblewrap sandbox, because the bundle rewrites the bwrap path, so it
  refuses to start unless the user sets `SUBSTANDARD_NOTES_ALLOW_UNSANDBOXED=1`.
  Prefer deb or rpm for anything that needs the sandbox.

## Server configuration

Resolution order:

1. `--server <url>` or `--server=<url>`
2. `SUBSTANDARD_NOTES_SERVER`
3. `$XDG_CONFIG_HOME/substandard-notes-desktop/config.json` (`{"serverUrl": "..."}`)
4. `https://substandardnotes.com`, persisted atomically on first run

The default is the official instance. Any other instance works by passing it
with `--server`, the environment variable, or the config file.

The config directory is created with mode `0700` and the config file with mode
`0600` on Unix. Writes use a temporary file and rename.

## Build, run, test

```bash
cd clients/tauri
cargo test
cargo build --release
./target/release/substandard-notes-desktop --server http://localhost:8080
```

Bundle a release for the current platform:

```bash
cargo tauri build
```

On Linux `tauri.linux.conf.json` limits the bundle to `deb` and `rpm`. The
binary is about 3.6 MB stripped.

With the startup measurement probe:

```bash
SUBSTANDARD_NOTES_MEASURE=1 ./target/release/substandard-notes-desktop --server http://localhost:8080
```

The app prints `READY <ms>` when the page finishes loading.

## Manual runtime sandbox check on Linux

Run the app, then from another terminal:

```bash
ps -eo comm,args | grep -c '[b]wrap'
```

Confirm the count is at least one and that a `WebKitWebProcess` runs under
`bwrap`.
