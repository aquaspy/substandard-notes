# Performance plan

## Goal

Improve load time, memory use and perceived response in Substandard Notes, starting with the web client. The same `dist` serves the browser, Docker, the Android WebView and any desktop shell.

Do not change encryption, `sncrypto-*`, `snjs` protocol logic, SyncService, SQLite or the authentication flow. Work in the repository root. Do not commit without a request.

## Status

Measured on 2026-12-28 from the fork base, with Podman in place of Docker Engine.

| Unit | State | Evidence |
| --- | --- | --- |
| PR0 | done | `scripts/perf/environment.md`. Podman socket, Chromium, Android SDK and Tauri CLI verified. |
| PR1 | done, with a caveat | `scripts/perf/baseline.json`. Startup 348 ms (345 to 354), heap 19.7 MB, RSS 1.13 GB, sync 9.7 ms, three runs. The E2E covers register, note, tag, UI scan and restart. 2FA, export and themes were not rerun. |
| PR2 | done | `app.js` 3,174,186 → 756,635 bytes brotli (23.8%) and 855,350 gzip. `304` confirmed. E2E passes. Startup 348 → 354 ms, inside the 5% cap. |
| PR3 | study | `scripts/perf/bundle-findings.md`. The bundle is 36% app code, 35% node_modules (libsodium alone is 553 KiB), 10% snjs and 6% services. No safe batch reaches 5%. |
| PR4 | not started | Depends on PR3. The 15% eager-JS target is unreachable with this bundle. Recorded in the PR3 study. |
| PR5 | smoke test | Universal debug APK 142,797,356 bytes. Startup 458 ms (417 to 499), PSS 162.8 MB, three runs. Register, note and reload pass in the WebView. No PR3/PR4 treatment exists to compare. |
| PR6 | prototype: performance passes, security fails | Tauri 12.5 MB binary, 540 MB RSS and 235 ms startup. Electron 916 MB and 259 ms. Tauri uses 41% less RAM. Its WebView has no sandbox, `csp` is null and it loads a remote URL. |
| PR7 | done in the working tree | Electron 35.2.0 → 45.8.2. Startup 981 → 708 ms (-28%), CPU to ready 1370 → 1060 ms (-23%), idle CPU 1.28% → 0.97% (-24%). RSS and disk stay flat. Sandbox, isolation and CSP preserved. |

The 5% (PR3), 15% (PR4), 50% (PR2) and 25% (PR6) targets were estimates. PR2 and PR6 met their targets. PR3 and PR4 did not hold with the current bundle.

## Sequence

```text
PR0 → PR1 → PR2
       └──→ PR3 → PR4 → PR5
PR0 ────────────────────→ PR6
PR7 (Electron upgrade) after PR6
```

## Web baseline

Harness: `scripts/perf/measure-web.mjs`. It registers an account, seeds a note, then opens a fresh browser for each sample so every startup downloads and decrypts from the server.

| Metric | Baseline | After PR2 |
| --- | ---: | ---: |
| `app.js` raw | 3,174,186 B | 3,174,186 B |
| `app.js` gzip | 3,174,186 B | 855,350 B |
| `app.js` brotli | 3,174,186 B | 756,635 B |
| `dist` transfer, brotli | 6,043,824 B | 1,474,079 B |
| Conditional request | no ETag | `304`, 0 bytes |
| Startup | 348 ms | 354 ms |
| JS heap | 19.7 MB | 19.7 MB |
| RSS | 1.13 GB | 1.13 GB |

Startup on loopback does not improve because the network is not the limit. The gain is transfer size, which matters on a remote client and in the Android WebView.

## Web delivery

`docker/web/server.mjs` serves the built client.

- Brotli and gzip, negotiated from `Accept-Encoding`, with identity as fallback.
- Per-representation ETag, `Vary: Accept-Encoding` and `304` responses.
- `Cache-Control: no-cache` for fixed asset names and `no-store` for `config.js`.
- Identity responses stream from disk. Compressed buffers are cached with a 32 MB cap.
- The proxy keeps the `/api` prefix, cookie path rewrite, body limit and forwarding headers.

Verification: `node --test docker/web/server.test.mjs` covers 14 cases, including compression, ETag invalidation, `304`, `HEAD`, `no-store`, SPA fallback, traversal, proxy forwarding and malformed URLs.

## Bundle study

`scripts/perf/bundle-report.mjs` attributes minified bytes from the source map.

| Bucket | Minified | Share |
| --- | ---: | ---: |
| App code | 1,151,427 | 36.3% |
| node_modules | 1,120,095 | 35.3% |
| snjs | 323,283 | 10.2% |
| services | 193,005 | 6.1% |
| models | 137,665 | 4.3% |

libsodium and its wrapper take 553 KiB. React DOM, mobx and the icon set are required. The only clean cuts found were per-method lodash imports and an unused sanitizer, about 2% together. Neither justifies touching shared packages for the 5% target.

## Desktop

PR6 built a minimal Tauri window and a minimal Electron window that load the same server URL. Three runs per side, 60 seconds idle, same machine.

| Metric | Tauri | Electron 35 | Change |
| --- | ---: | ---: | ---: |
| Startup | 235 ms | 259 ms | inside the spread |
| RSS | 540 MB | 916 MB | 41% lower |
| Binary | 12.5 MB | 273 MB installed tree | |

The Tauri prototype fails the security gate. Its `WebKitWebProcess` has `Seccomp: 0` and `NoNewPrivs: 0`, `csp` is null, and the window loads a remote URL over HTTP. The Electron renderer has `Seccomp: 2`, `NoNewPrivs: 1` and separate namespaces.

PR7 updated the desktop client to Electron 45.8.2, electron-builder 26.18.0, electron-updater 6.8.11 and @electron/rebuild 4.2.1.

| Metric | Electron 35.2.0 | Electron 45.8.2 | Change |
| --- | ---: | ---: | ---: |
| Startup | 981 ms | 708 ms | -28% |
| CPU to ready | 1370 ms | 1060 ms | -23% |
| Idle CPU | 1.28% | 0.97% | -24% |
| RSS | 1000 MB | 1009 MB | flat |
| Electron distribution | 273 MB | 275 MB | flat |

Electron 45 removed the renderer `Buffer` global. A bundled `buffer/` polyfill loads before `app.js` and inside the preload. `nodeIntegration` stays false.

Tried and rejected: `SpareRendererForSitePerProcess` off (1007.8 MB against 1009.4 MB) and `spellcheck: false` (700 ms and 1039 MB against 708 ms and 1009 MB). Both reverted.

The desktop app still cannot keep a session against a plain-HTTP self-host. Chromium does not store the session cookie from `file://`. `SameSite=Lax` is not sent cross-site, and `SameSite=None` requires `Secure`. The official client targets HTTPS. A desktop self-host client needs HTTPS with `SameSite=None; Secure`, or a same-origin architecture.

## Android

PR5 built the debug APK and ran it on an API 36 emulator.

- APK 142,797,356 bytes, universal debug build.
- Startup 458 ms (417 to 499), PSS 162.8 MB, three samples.
- Register, note and reload pass in the WebView against the local stack.
- Test patch pointed sync and files to `http://10.0.2.2:8080/api`. The patch is saved in the verification folder and reverted in the tree.

The APK has no treatment to compare because PR3 and PR4 did not land. The test proves the shell and the server path, not a performance change.

## Verification

Web:

```bash
node scripts/perf/measure-web.mjs --label baseline
node --test docker/web/server.test.mjs
node scripts/e2e/substandard-notes-flow.mjs
```

Android:

```bash
scripts/perf/measure-android.sh --apk path/to/app-prod-debug.apk --runs 3
node scripts/e2e/android-webview.mjs
```

Desktop:

```bash
node scripts/perf/measure-desktop.mjs --runs 3 --label desktop -- \
  app/packages/desktop/node_modules/electron/dist/electron app/packages/desktop/app \
  --ozone-platform=x11 --experimental-user-data-path /tmp/substandard-notes-profile
```

The desktop command needs `ELECTRON_OZONE_PLATFORM_HINT=x11 GDK_BACKEND=x11 SUBSTANDARD_NOTES_MEASURE=1` in the environment and a built app at `app/packages/desktop/app/dist`.

## Out of scope

- Changes to encryption, `sncrypto-*`, `snjs` protocol logic, SyncService or SQLite.
- Rewriting the app or replacing React and webpack without evidence.
- Restoring removed editors, Files, vaults or smart views.
- Store publishing, macOS notarization and Windows signing.
- Tuning the user's HTTPS reverse proxy.

## Done criteria

- The baseline is reproducible and stored with its environment.
- Compression and revalidation pass unit, live and byte checks.
- Bundle and lazy-loading work either reduces initial JavaScript or ends as a recorded study.
- Desktop and Android decisions carry numbers and a security verdict.
- `scripts/perf/desktop-findings.md` records the Electron 45 result and the cookie limitation.
