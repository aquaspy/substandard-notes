<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg">
  <img src="assets/logo-light.svg" alt="Substandard Notes" width="520">
</picture>

# Substandard Notes

Substandard Notes is a self-hosted, plain-text notes app. It is a fork of Standard Notes, narrowed to notes, flat tags and sync with your own server. The client encrypts every note with the Standard Notes protocol 004 (Argon2id and XChaCha20-Poly1305) before it leaves the device. The server stores ciphertext and never receives the plaintext account password or decryption keys.

## What it is today

| Platform | Status |
| --- | --- |
| **Web** | The primary target. Static client served by the Docker stack, with support for a custom server on another origin. |
| **Desktop (Electron)** | Official Electron 45.8.2 client with sandbox, context isolation, typed IPC, Wayland auto-detection and spellcheck. Releases build Linux AppImage, deb and rpm, Windows NSIS and unsigned macOS dmg and zip. |
| **Android** | Active target. A thin Kotlin + WebView shell (no React Native/Hermes) with an AndroidKeyStore keychain, BiometricPrompt biometrics, `FLAG_SECURE`, SQLite WAL storage and JSON backup import/export. Universal APK of ~2.6 MB. It needs Android System WebView (or Chrome) 111 or newer. Release APKs are signed in CI when the keystore secrets are configured. |
| **iOS** | No native app yet. Use the web app as a PWA in Safari. |

## Stack

Node.js 24.24.0 and Yarn 4.19.0 build both trees. Web, desktop and the shared packages use TypeScript 6.0.3, Babel 8, Jest 30 and ESLint 9 flat config. Web styling uses Tailwind CSS 4.3.5 and Sass 2.3.0. Web runs React 19.3.1, desktop runs Electron 45.8.2, and the Android shell is native Kotlin around the system WebView (no React Native, Hermes or Metro). The home-server is TypeScript compiled to JavaScript on Node.js, with one SQLite database (TypeORM 1.1.4 and `better-sqlite3` 13.2.0) and an in-memory cache. Client encryption stays on Standard Notes protocol 004 with `libsodium-wrappers` 0.7.10.

### iOS status

The current focus is **Android, Desktop (Electron) and Web**. There is no native iPhone app in the App Store.

On an iPhone you can use Substandard Notes today by opening the web app in Safari and adding it to the Home Screen. That works without an Apple Developer account and without an expiration date.

A native iOS app would need an Apple Developer Program membership, which costs **US$ 99 per year**, plus a Mac and ongoing maintenance. It will only be considered if the project grows enough or receives donations to cover that recurring cost. Until then, iOS is intentionally PWA-only.

## Goals

- Keep the product small: plain-text notes and flat tags.
- Keep E2EE and sync compatible with the Standard Notes protocol used by this fork.
- Keep self-hosting to a two-container Docker Compose stack with SQLite and no external services.
- Keep every feature free. There are no plans, upgrades, billing or purchase prompts.

## Features

- Plain-text notes with starred, archived, trash and untagged views.
- Flat tags with note counts.
- End-to-end encryption using protocol 004, Argon2id and XChaCha20-Poly1305.
- Zero-knowledge server: notes are ciphertext at rest and in transit.
- Sync with your own home-server.
- TOTP two-factor authentication and session revision history.
- Export to plain text and ZIP.
- Light, dark and system themes.
- Runtime configuration through `config.js`, with no rebuild needed for a server URL change.
- Web client that supports a custom server on another origin.
- Electron desktop with sandbox, context isolation, no Node integration, strict CSP, Wayland support, configurable spellcheck and Electron safeStorage keychain encryption.
- Android shell in Kotlin + WebView with an AndroidKeyStore keychain, BiometricPrompt biometrics, `FLAG_SECURE` screenshot blocking, SQLite WAL note storage and JSON backup import/export.

## Non-goals

- Rich text, Markdown, spreadsheets, files, attachments, folders, vaults, listed publishing, smart views, plugins or components.
- Paid plans, subscriptions, billing or upgrade prompts.
- A hosted service. You run the server.
- Compatibility with the official Standard Notes hosting service.
- A native iOS app for now; see the iOS note above.

## How it differs from Standard Notes

- **Plain text only.** No Super Editor, no editor extensions, no iframes, no components/plugins, no smart views and no folders/vaults in the client.
- **No billing.** No plans, subscriptions, App Store/Play billing, purchase prompts or paid features.
- **No files or attachments.** The client does not upload, download, preview or back up binary attachments.
- **Single-process server.** The home-server is a single SQLite-backed Node process with an in-memory cache. The default path has no MySQL, Redis, LocalStack, S3, SQS, SNS, gRPC or separate files service.
- **One shared client.** Web, Electron and Android load the same plain-text client.
- **Self-hosted by default.** The default deployment is a two-container Compose stack you run yourself, not a hosted account.

## Compatibility with official Standard Notes

Compatibility is explicit and deliberate. The following are **guaranteed compatible** with the official Standard Notes client and server:

- **Encryption protocol `004`** — Argon2id key derivation and XChaCha20-Poly1305 authenticated encryption.
- **Key derivation and `key_params`** — same shape and semantics as the official client.
- **Payload and encrypted item formats** — items, payloads and encrypted strings are stored and synced identically.
- **Auth/sync API contract** — sign-in, sign-up, session refresh and sync request/response shapes match the official `home-server` API.
- **Backup/export JSON** — a backup exported here imports into the official client, and an official-client backup imports here.

The following are **incompatible by design** and will not be added:

- The hosted `standardnotes.com` service and accounts on it.
- Billing, plans, subscriptions and purchase prompts.
- Super Editor, extensions, iframes, components and plugins.
- Binary attachments / Files.
- Folders, vaults and smart views.
- Cluster infrastructure (MySQL, Redis, S3, gRPC) in the default `home-server` path.

See `AGENTS.md` for the full compatibility rules that govern contributions.

## Self-host with Docker

Requirements: Docker Engine with Compose, or Podman with the Docker-compatible API. The stack exposes one HTTP port and stores data in a named volume. It does not bundle Nginx or another reverse proxy.

```bash
git clone https://github.com/aquaspy/substandard-notes.git
cd substandard-notes
cp .env.example .env
docker compose up -d --build
```

Open `http://localhost:8080` and create the first account. After that, set `DISABLE_USER_REGISTRATION=true` in `.env` and run `docker compose up -d` again.

The stack has two services:

- `web` serves the built client and proxies `/api` to `server`.
- `server` runs the home-server with SQLite in the `substandard-notes-data` volume.

The web container listens on `127.0.0.1:8080` by default. Change `SUBSTANDARD_NOTES_BIND` and `SUBSTANDARD_NOTES_PORT` to move it.

### HTTPS behind a reverse proxy

Run the stack on loopback and put Caddy or Nginx in front of it. A Caddy site block is enough:

```caddyfile
notes.example.com {
  reverse_proxy 127.0.0.1:8080
}
```

Set these values in `.env` for HTTPS:

```bash
SUBSTANDARD_NOTES_BIND=127.0.0.1
COOKIE_DOMAIN=notes.example.com
COOKIE_SECURE=true
COOKIE_SAME_SITE=Lax
COOKIE_PARTITIONED=false
```

`Lax` works because the client and API share one origin behind the proxy. Keep `COOKIE_PARTITIONED=false` for the same reason.

An Nginx location is equivalent:

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

### Public server checklist

Before exposing the instance on the internet:

1. Create your account, then set `DISABLE_USER_REGISTRATION=true` in `.env` and run `docker compose up -d`.
2. Cap request bodies with `HTTP_REQUEST_PAYLOAD_LIMIT_MEGABYTES=10`. The server default is 50 MB for large imports; 10 MB is enough for normal notes and limits memory use per request.
3. Put a rate limit in front of the API. Limit `/api/` rather than static assets.

Nginx example:

```nginx
limit_req_zone $binary_remote_addr zone=notes_api:10m rate=20r/s;

server {
    location /api/ {
        limit_req zone=notes_api burst=40 nodelay;
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Caddy needs the `caddy-ratelimit` plugin for the same control:

```caddyfile
notes.example.com {
  rate_limit {
    zone notes_api {
      key {remote_host}
      events 20
      window 1s
    }
  }
  reverse_proxy 127.0.0.1:8080
}
```

Cloudflare's rate limiting rules or a provider WAF are equivalent. Keep the proxy in front of the loopback-only Compose port; do not publish the server port directly.

### Updating

```bash
git pull
docker compose up -d --build
```

The named volume survives rebuilds. The server runs its SQLite migrations at startup.

## Configuration

Copy `.env.example` to `.env` and edit it. Docker Compose reads the file from the repository root.

| Variable | Default | Purpose |
| --- | --- | --- |
| `SUBSTANDARD_NOTES_BIND` | `127.0.0.1` | Host interface for the web port. Keep loopback behind a proxy. |
| `SUBSTANDARD_NOTES_PORT` | `8080` | Host port for the web container. |
| `COOKIE_DOMAIN` | `localhost` | Cookie domain. Set the public host behind HTTPS. |
| `COOKIE_SECURE` | `false` | Set `true` when the public origin uses HTTPS. |
| `COOKIE_SAME_SITE` | `Lax` | `Lax` for a same-origin proxy. `None` requires `COOKIE_SECURE=true`. |
| `COOKIE_PARTITIONED` | `false` | Keep `false` for a same-origin proxy. |
| `DISABLE_USER_REGISTRATION` | `false` | Set `true` after creating your account. |
| `HTTP_REQUEST_PAYLOAD_LIMIT_MEGABYTES` | `50` | Maximum JSON/raw request body. Use `10` on a public instance. |
| `FREE_REVISIONS_FREQUENCY` | `300` | Seconds between remote revision snapshots. |
| `LOG_LEVEL` | `info` | Server log level. |
| `CORS_ALLOWED_ORIGINS` | empty | Extra origins when the client is served from another host. |

Desktop clients connecting to a self-hosted server on another origin can use header sessions. Set `FORCE_LEGACY_SESSIONS=true` on the home-server when the desktop client cannot keep cookies for the server origin.

## Data, backup and restore

The stack writes to the `substandard-notes-data` named volume:

```text
substandard-notes-data
|-- database/home_server.sqlite
|-- secrets.env
```

Back up a running stack by archiving the volume:

```bash
docker compose stop
docker run --rm \
  -v substandard-notes-data:/data:ro \
  -v "$PWD":/backup \
  alpine tar czf /backup/substandard-notes-backup.tar.gz -C /data .
docker compose start
```

Restore into a fresh volume:

```bash
docker compose down
docker volume rm substandard-notes-data
docker volume create substandard-notes-data
docker run --rm \
  -v substandard-notes-data:/data \
  -v "$PWD":/backup \
  alpine tar xzf /backup/substandard-notes-backup.tar.gz -C /data
docker compose up -d
```

The database holds ciphertext. Without the account password, a backup cannot be decrypted.

## Architecture

```text
Browser / Electron / Android WebView
  |
  v
Web client (plain text, E2EE protocol 004)
  |
  v
home-server (Node 24.24, TypeScript 6, SQLite, memory cache)
  |
  v
substandard-notes-data volume
  |-- database/home_server.sqlite
  |-- secrets.env
```

The default server path has no MySQL, Redis, LocalStack, files service, S3, SQS, SNS or gRPC transport. The standalone cluster-oriented code remains in the repository for upstream compatibility, but it is not part of the home-server deployment.

Repository layout:

```text
app/                    web client, shared packages and Electron desktop
android/                Kotlin + WebView Android client
server/                 home-server and shared server packages
docker/                 Dockerfiles, web static server and server entrypoint
clients/                minimal Electron comparison shell (legacy benchmark control)
scripts/perf/           performance harness
scripts/e2e/            browser, Android and desktop checks
docker-compose.yml      two-service production stack
.env.example            deployment overrides
UPSTREAM.md             upstream pins, licenses and build notes
```

## Clients

### Web

The web client is the reference implementation and the most tested target. It supports the default same-origin Docker deployment and a custom server on another origin through the ServerPicker and header-session negotiation.

### Desktop (Electron)

The official desktop client is `app/packages/desktop`. It runs Electron 45.8.2 with `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, `webSecurity: true`, no `@electron/remote`, a whitelisted IPC bridge and a strict CSP. It uses `--ozone-platform-hint=auto` on Linux, ships Substandard Notes icons and supports spellcheck for any languages enabled from the menu (none enabled by default). Releases build AppImage, deb and rpm on Linux, an NSIS installer on Windows, and unsigned dmg and zip builds on macOS.

The desktop client encrypts session data with Electron safeStorage and stores the ciphertext in `keychain.safe.json` in its user data directory. macOS and Linux use an OS keyring key; Windows uses DPAPI. The file is written atomically with `0600` permissions. On Linux the client verifies that safeStorage's asynchronous provider really used the OS keyring (Secret Service or KWallet) and refuses the hardcoded-password fallback instead of trusting `getSelectedStorageBackend()`, and it never falls back to plaintext or localStorage. Existing keytar entries are not migrated, so users upgrading from the keytar build sign in once.

**Release 0.8 performance** (measured on the maintainer's machine, 300-note account, 5 online + 5 offline rounds per side; full data in `scripts/perf/electron-0.8-results.md` and `scripts/perf/electron-0.8-baseline.json`): cold-start `READY` 408 → 354 ms (–13%), app-ready (list + editor painted) 558 → 523 ms, note-switch p95 19.4 → 16.6 ms, typing frames over 16.7 ms –39% (medium notes) and –58% (50 KiB notes), idle PSS 415 → 409 MiB, `app.asar` 89.6 → 6.0 MiB (–93%), Linux AppImage 238.8 → 96.0 MiB (–60%), deb 209.2 → 96.6 MiB (–54%). The renderer bundle went from 1.18 MB to 5.5 KB by removing a duplicated copy of snjs/libsodium, 9.1 MB of leaking source maps were stopped, and the updater, keychain probe and synchronous IPCs were moved off the boot path — with no change to the sandbox, CSP, context isolation or safeStorage verification. A pre-tag review also caught a packaging bug: `electron` and the webpack-bundled dependencies sat in `dependencies` of the outer package.json, so electron-builder packed a second full Electron copy (275 MiB) plus ~51 MiB of dead node_modules into the installer; moving all build-time deps to `devDependencies` removed them (the webpack bundle is self-contained at runtime), and the packaged binary was verified end-to-end (boot from asar, sign-in, 300 notes decrypted, full benchmark round passing with the same timings as the dev app).

### Android

The Android client (`android/`) is a thin **Kotlin + WebView** shell around the same web client — no React Native, Hermes, Metro or native `.so` libraries. A single `MainActivity` hosts a WebView that loads `app/packages/web/dist` through `WebViewAssetLoader` from the virtual HTTPS origin `https://appassets.androidplatform.net` (accepted by the home-server CORS allowlist), with file/content access disabled, mixed content blocked and DevTools enabled only in debug builds. The native layer provides an **AndroidKeyStore** keychain (AES-256-GCM, hardware-backed, fail-closed — never plaintext or localStorage), **BiometricPrompt** biometrics, `FLAG_SECURE` screenshot blocking, **SQLite WAL** note storage with real batch queries, JSON backup import/export and text sharing via FileProvider/MediaStore. The JS bridge (`mobile-bridge.js`) preserves the `window.reactNativeDevice` / `window.ReactNativeWebView` contract, so the web client needs no Android-specific changes. It has no billing, store-review prompt or attachment/file-viewer flow. The app supports Android 9 (API 28) and newer and relies on the system WebView, so it needs Android System WebView (or Chrome) 111 or newer. A device stuck on an older WebView may not apply the Tailwind CSS 4 styles correctly. Check a device with `adb shell dumpsys package com.google.android.webview | grep versionName`. Release builds can be signed with a project keystore through GitHub Actions secrets; without secrets, CI falls back to a debug-signed APK. See `android/README.md` for build, test, signing and architecture details.

**Release 0.8 measurements** (emulator, 5 rounds per side; full data in `scripts/perf/android-0.8-results.md` and `scripts/perf/android-0.8-baseline.json`): the universal release APK went from **68.24 MiB** (React Native) to **2.57 MiB** (Kotlin + WebView, –96.2%, 26.5× smaller), the debug APK from 152.53 MiB to 10.71 MiB, and idle memory (TOTAL PSS median) dropped **–27.4%** (~35 MB less, from 122.59 MiB to 88.95 MiB) by removing the Hermes + React Native runtime. The release APK contains zero `.map` files and zero native libraries, enforced by the `verifyProdReleaseApk` Gradle gate. Together with the Electron desktop AppImage at **96.0 MiB** (down from 238.8 MiB), these are the measured 0.8 client numbers.

### iOS

There is no supported or released native iOS client yet. Use the web app as a PWA in Safari. A native App Store app depends on the project growing enough or receiving donations to cover Apple's US$ 99/year developer fee; see the note above.

## Performance

- Desktop `app/dist` after removing source maps: about **8.3 MB**.
- Electron cold start to `did-finish-load` (`SUBSTANDARD_NOTES_MEASURE=1`): **240 to 246 ms** on the test host.
- Electron idle RSS across processes: about **861 MB**.
- Linux release artifacts (0.8 measured): AppImage **96.0 MiB**, deb **96.6 MiB** (down from 238.8 / 209.2 MiB).
- Android release APK (Kotlin + WebView, R8): **2.57 MiB** universal (was 68.24 MiB with React Native); debug APK **10.71 MiB**. Zero native `.so` libraries and zero source maps, enforced by `verifyProdReleaseApk`.
- Home-server sync (`scripts/perf/sync-benchmark.mjs`, 8 clients with 25 writes and 10 reads each on Node 24.24.0): **234.91 write requests per second** (p50 33.04 ms) and **333.98 read requests per second** (p50 17.95 ms). All 200 items were stored with zero mismatches and `PRAGMA integrity_check` returned `ok`. The server keeps the HTTP mutation lock, WAL mode, `BEGIN IMMEDIATE` transactions and `PRAGMA synchronous=FULL`.

The web server serves compressed assets, per-representation ETags, `304` responses and `no-cache` on fixed asset names. The harness in `scripts/perf/` records the baseline and the checks. Start with `scripts/perf/README.md`.

## Development and tests

Web and shared packages:

```bash
cd app
node .yarn/releases/yarn-4.19.0.cjs install
node .yarn/releases/yarn-4.19.0.cjs build:web
node .yarn/releases/yarn-4.19.0.cjs lint
node .yarn/releases/yarn-4.19.0.cjs test
```

Desktop:

```bash
cd app
node .yarn/releases/yarn-4.19.0.cjs workspace @standardnotes/desktop build
node .yarn/releases/yarn-4.19.0.cjs workspace @standardnotes/desktop tsc
node .yarn/releases/yarn-4.19.0.cjs workspace @standardnotes/desktop lint
node .yarn/releases/yarn-4.19.0.cjs workspace @standardnotes/desktop ava
```

Android (Kotlin + WebView shell in `android/`):

```bash
cd app
node .yarn/releases/yarn-4.19.0.cjs build:web
cd ../android
./gradlew testProdDebugUnitTest assembleProdDebug
```

The `syncWebAssets` Gradle task copies `app/packages/web/dist` into the APK automatically (excluding `*.map`), so `build:web` must run first. For a signed release APK, provide `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEYSTORE_ALIAS` and `ANDROID_KEYSTORE_PRIVATE_KEY_PASSWORD`, place the keystore at `android/app/keystore.keystore`, then run `./gradlew assembleProdRelease verifyProdReleaseApk`. CI decodes `ANDROID_KEYSTORE_BASE64` into that path; without secrets, the release build falls back to the public debug key. See `android/README.md` for the full guide.

Server:

```bash
cd server
node .yarn/releases/yarn-4.19.0.cjs install
node .yarn/releases/yarn-4.19.0.cjs build
node .yarn/releases/yarn-4.19.0.cjs lint
node .yarn/releases/yarn-4.19.0.cjs test
```

Browser and sync checks (after building the app workspaces and server):

```bash
npm ci --prefix scripts/e2e
cd app
node .yarn/releases/yarn-4.19.0.cjs golden:crypto
node .yarn/releases/yarn-4.19.0.cjs golden:sync
node .yarn/releases/yarn-4.19.0.cjs e2e:mocha
```

All three use the local snjs and sncrypto-web builds and need a system Chrome or Chromium (override with `CHROME_PATH`). `golden:sync` and `e2e:mocha` start a disposable home-server on port 3123 with a fresh SQLite database and remove it at the end. `e2e:mocha` blocks non-local browser requests and runs the full snjs Mocha suite headlessly.

Docker checks:

```bash
node --test docker/web/server.test.mjs
node scripts/e2e/substandard-notes-flow.mjs
```

The first command tests compression, cache validation, the `/api` proxy and malformed URLs. The second needs a running stack and drives a browser through register, note, tag, UI scan and a server restart.

For a manual server without Docker, see `server/README.md`.

## Security and limitations

- Encryption happens in the client. The server cannot read notes and cannot reset a lost password.
- Registration is open by default. Set `DISABLE_USER_REGISTRATION=true` on a public instance.
- Plain HTTP is for localhost only. Use HTTPS for remote access so Web Crypto and cookies work.
- The home-server uses one SQLite database through `better-sqlite3` and an in-memory cache. Run one instance per data volume.
- Android uses an AndroidKeyStore-backed keychain (AES-256-GCM, fail-closed — never plaintext or localStorage), BiometricPrompt biometrics, `FLAG_SECURE` and JSON backups. It does not upload attachments.
- Android uses the system WebView and needs version 111 or newer (Android System WebView or Chrome). `minSdk` stays at 28 (Android 9), so an Android 9 device whose WebView was never updated may not render the client correctly.
- The desktop client encrypts session data with Electron safeStorage and stores the ciphertext in `keychain.safe.json` with `0600` permissions. macOS and Linux use an OS keyring key; Windows uses DPAPI. On Linux it refuses safeStorage's hardcoded-password fallback and never falls back to plaintext or localStorage. The renderer has no Node or remote module access. Users upgrading from the keytar build must sign in once because old keytar entries are not migrated.
- Transactional email, email backups, billing, analytics and attachment storage are not part of the default path.
- iOS is PWA-only for now. There is no App Store build, signing identity or TestFlight pipeline.

## Upstream and license

Substandard Notes is based on Standard Notes. The client is AGPL-3.0. The server is GPL-3.0, with some packages under AGPL-3.0-or-later. Original license files and notices remain in the tree.

Upstream commits, the Electron version change and desktop build notes are in `UPSTREAM.md`. The split license note is in `LICENSE`.
