# Performance harness

Reproducible measurements for the Substandard Notes web client. The web bundle is the
one artifact every client shares: browser, Docker, Android WebView and any
desktop shell.

Everything here drives the real stack and a real account. No mocked server, no
proxy for startup time.

## Setup

```bash
npm ci --prefix scripts/perf
npm ci --prefix scripts/e2e
```

`playwright-core` is pinned in `package.json` and `package-lock.json`. The
harness uses the system Chromium at `/usr/bin/chromium` by default. Override
with `--chrome <path>` or `CHROME_PATH`.

## Baseline run

Start the stack first, then:

```bash
node scripts/perf/measure-web.mjs --label baseline
```

Options:

| Flag | Default | Meaning |
| --- | --- | --- |
| `--base` | `http://localhost:8080` | URL of the running stack |
| `--dist` | `app/packages/web/dist` | local build used to cross-check served bytes |
| `--out` | `scripts/perf/baseline.json` | report file |
| `--label` | `unlabeled` | free-form label stored in the report |
| `--runs` | `3` | browser samples |
| `--idle-ms` | `60000` | idle wait before RSS |
| `--assets-only` | off | skip registration and browser sampling |
| `--email` | none | reuse an existing test account |
| `--compact` | off | drop per-file detail, sample logs and the account email |

The script registers a throwaway account, creates one note, saves cookies and
local storage, then opens a fresh browser per sample so every startup is a cold
start that re-downloads and decrypts from the server.

The test account is not deleted: the server has no account deletion endpoint in
this flow. Pass `--email` to reuse an existing account and keep the database
clean, or discard the `substandard-notes-data` volume after a measurement session.

## What it records

- **Assets**: per file, bytes served for `identity`, `gzip` and `br`, plus ETag,
  `Cache-Control`, `Vary`, and whether the decoded bytes match the local `dist`.
- **Conditional request**: `GET /app.js` with `If-None-Match`, expecting `304`.
- **Startup**: wall clock from `page.goto` to the seeded note visible in
  `#note-text-editor`, plus in-page `performance.now()` and navigation timings.
- **JS heap**: `Performance.getMetrics` through CDP after startup.
- **Sync**: time from the `POST /api/v1/items` request to its `loadingFinished`.
- **RSS**: sum of `VmRSS` over the Chromium process tree after 60 seconds idle.
- **Environment**: commit, Node, Chromium, OS, CPU, RAM, load average.
- **UI leaks**: visible lines matching removed product surfaces.

## Reading the numbers

- Run at least three samples and compare medians. A gap smaller than the spread
  is not a result.
- `startupMs` is dominated by download plus decryption on a loopback network,
  so it understates the transfer win a remote client gets. Report asset bytes
  separately.
- RSS includes the browser shell and all renderer children. Compare it between
  builds on the same machine, never across machines.
- `syncMs` is a single request and includes server work and local debounce. It is
  a smoke signal, not a sync benchmark.

## Bundle attribution

```bash
node scripts/perf/bundle-report.mjs --top 25
```

Reads the production source map and attributes minified bytes to source
modules and package buckets. Use it before and after a removal to prove the
bundle actually shrank, instead of trusting a source-level import count.

## Android cold start

```bash
scripts/perf/measure-android.sh --apk <path to app-prod-debug.apk> --runs 5 --out /tmp/opencode/perf/android.json
```

Requires a booted emulator or device visible to `adb`. The script installs the
APK, force-stops the package, records `am start -W` TotalTime, and samples
`dumpsys meminfo` TOTAL PSS after ten seconds. Output includes APK size, device
model and SDK.

## Desktop shells

### Tauri vs Electron 0.8

The authoritative Fase 4 protocol is [`tauri-vs-electron-0.8.md`](tauri-vs-electron-0.8.md).
It covers the shared web build and SHA-256 manifests, an isolated Docker volume,
the real SNJS 300-note seed, signed-in profile templates, mandatory smoke rounds,
five online plus five offline rounds per client, raw JSON preservation, manual
functional/security gates, package sizes and the pre-registered Go/No-Go rule.

`measure-desktop-0.8.mjs` runs one round; `seed-desktop-benchmark.mjs` creates the
real dataset; `summarize-desktop-0.8.mjs` replaces only the runbook's results
markers. The Electron transport retains events in a page queue until CDP consumes
them. Run validation rejects late installation, missing input samples, incomplete
whole-tree RSS/PSS, missing formal idle CPU and explicitly unsandboxed runs.

**Status:** static checks and seven lightweight tests pass. **Benchmarking is
deferred by the user while Tauri security and functionality are completed first.**
Builds and a seed attempt were started, but the seed was interrupted; no smoke or
formal benchmark completed and there is no performance evidence. Do not resume
this protocol without explicit user authorization. The seed now explicitly uses
`chromiumSandbox: true` because Playwright otherwise adds `--no-sandbox`.
Run the lightweight checks with:

```bash
node --test scripts/perf/desktop-benchmark-utils.test.mjs
```

The Tauri prototype, the minimal Electron wrapper and the desktop client all
print `READY <ms>` when their page finishes loading. The desktop client does it
when `SUBSTANDARD_NOTES_MEASURE` is set.

```bash
node scripts/perf/measure-desktop.mjs --runs 5 --label tauri --out /tmp/opencode/perf/tauri.json \
  -- clients/tauri/target/release/substandard-notes-desktop --server http://localhost:8080/api

node scripts/perf/measure-desktop.mjs --runs 5 --label electron --out /tmp/opencode/perf/electron.json \
  -- clients/electron-min/node_modules/.bin/electron clients/electron-min --server http://localhost:8080

node scripts/perf/measure-desktop.mjs --runs 3 --label desktop --out /tmp/opencode/perf/desktop.json \
  -- app/packages/desktop/node_modules/electron/dist/electron app/packages/desktop/app \
  --ozone-platform=x11 --experimental-user-data-path /tmp/opencode/desktop-profile
```

The legacy desktop command expects a built app at `app/packages/desktop/app/dist`,
a prepared profile and `ELECTRON_OZONE_PLATFORM_HINT=x11 GDK_BACKEND=x11
SUBSTANDARD_NOTES_MEASURE=1` in the environment. New 0.8 comparisons must follow
the runbook above and keep the native keychain enabled; do not use the legacy
`useNativeKeychain: false` setting.

The harness waits for `READY`, idles for 60 seconds, then sums RSS over the
process tree. It kills the process group afterwards. A desktop session is
required. For quieter numbers, run it under Xvfb.

## Android WebView end-to-end

Debug builds expose the WebView over Chrome DevTools. Playwright refuses Android
WebView's limited CDP, so this check uses `puppeteer-core`.

```bash
adb forward tcp:9222 localabstract:webview_devtools_remote_$(adb shell pidof com.substandardnotes)
node scripts/e2e/android-webview.mjs
```

It registers an account, creates a note, reloads and asserts the note survives.
The WebView must point at a reachable server. For an emulator, the tested patch
was `window.defaultSyncServer = "http://10.0.2.2:8080/api"` in
`app/packages/mobile/html/Web.bundle/src/index.html`, then
`yarn workspace @standardnotes/mobile bundle:web` and a Gradle rebuild.

## End-to-end check

```bash
node scripts/e2e/substandard-notes-flow.mjs
```

It registers an account, persists a note across reload, creates and applies a
tag, scans visible UI text for removed surfaces, restarts the server container,
then signs in from a fresh context. Requires a running stack and a working
`docker compose` (or `COMPOSE="podman compose"`).

Environment:

| Variable | Default |
| --- | --- |
| `BASE_URL` | `http://localhost:8080` |
| `COMPOSE` | `docker compose` |
| `SHOTS_DIR` | `/tmp/opencode/substandard-notes-shots` |
| `E2E_LOG` | `/tmp/opencode/substandard-notes-e2e.log` |
| `CHROME_PATH` | `/usr/bin/chromium` |

## Server unit tests

```bash
node --test docker/web/server.test.mjs
```

Covers brotli/gzip/identity negotiation, ETag per representation, `304`, `HEAD`,
`no-store` for `config.js`, SPA fallback, traversal rejection, proxy forwarding,
cookie path rewrite, body limit, malformed URLs and ETag invalidation after a
rebuild.

## Concurrent sync benchmark

`scripts/perf/sync-benchmark.mjs` starts a disposable home-server with a fresh SQLite database,
registers a synthetic account over HTTP, and drives concurrent clients through `POST /v1/items`.
It reports write/read throughput, p50/p95/p99 latency, and verifies every uploaded ciphertext in
SQLite with `PRAGMA integrity_check` and WAL mode. The server DataSources set
`PRAGMA synchronous=FULL` on every connection.

```bash
node scripts/perf/sync-benchmark.mjs --label baseline
node scripts/perf/sync-benchmark.mjs --server-root /path/to/isolated/server --label variant
```

Defaults: 8 clients, 25 writes per client, 10 read-only syncs per client, 768-byte payloads.
Use `--clients`, `--requests-per-client`, `--reads-per-client`, `--port` and `--out` to adjust or
save the JSON report. It exits non-zero on any HTTP failure, missing item, mismatched content or
failed integrity check.
