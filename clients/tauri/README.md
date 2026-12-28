# Substandard Notes desktop shell (Tauri prototype)

This is a decision prototype, not a finished app. It exists to measure whether a
Tauri shell uses less memory and starts faster than Electron while loading the
same self-hosted Substandard Notes server.

## Design

The window loads the server URL directly instead of bundling `app/packages/web/dist`.
A bundled app runs under `tauri://localhost`, and cookies from an HTTP self-host
(`SameSite=Lax`) are not sent from that custom-scheme origin. Loading the
configured server keeps the app same-origin, so login, refresh and sync work the
same way they do in a browser.

No IPC, no tray, no updater, no embedded home-server in this prototype.

## Server configuration

Resolution order:

1. `--server <url>`
2. `SUBSTANDARD_NOTES_SERVER`
3. `$XDG_CONFIG_HOME/substandard-notes-desktop/config.json` (`{"serverUrl": "..."}`)
4. `http://localhost:8080`, written to the config file on first run

A settings UI is out of scope for the prototype.

## Build and run

```bash
cargo build --release
./target/release/substandard-notes-desktop --server http://localhost:8080
```

With the measurement probe:

```bash
SUBSTANDARD_NOTES_MEASURE=1 ./target/release/substandard-notes-desktop --server http://localhost:8080
```

The app prints `READY <ms>` when the page finishes loading.

## Bundle size note

Bundling (AppImage, deb) is disabled in `tauri.conf.json` so the prototype needs
no icons or packaging tooling. Measure the release binary size for the decision.
Enable `bundle.active` and add icons when this becomes a real client.
