# AGENTS.md

Rules for any agent (human or AI) working in this repository. Read this before changing code.

## Compatibility with official Standard Notes

This project is a narrowed fork of Standard Notes. Some things must stay compatible with the official client and server; others are intentionally removed and must not be reintroduced.

### Mandatory to preserve

These are load-bearing for data portability and must never change format or behavior:

- **E2EE protocol `004`**: Argon2id key derivation + XChaCha20-Poly1305 authenticated encryption.
- **Key derivation and `key_params`**: the shape and semantics of `key_params` returned by auth and consumed by clients.
- **Payload and encrypted item formats**: the structure of items, payloads, and encrypted strings stored and synced.
- **Auth/sync API contract** (`home-server`): request/response shapes for sign-in, sign-up, session refresh, and sync.
- **Backup/export JSON format**: a backup exported here must be importable by the official Standard Notes client, and a backup exported by the official client must be importable here.

When in doubt, run `golden:crypto` and `golden:sync` (see Verification below); they guard these contracts.

### Explicitly out of scope — do not reintroduce

- An account on the hosted `standardnotes.com` service.
- Billing, plans, subscriptions, or purchase/upgrade prompts.
- Super Editor, editor extensions, iframes, components, or plugins.
- Binary attachments / Files.
- Folders, vaults, or nested note organization.
- Smart views.
- Cluster-oriented infrastructure (MySQL, Redis, S3, SQS, SNS, gRPC, separate files service) in the default `home-server` path. That code remains in the tree for upstream compatibility but is not part of the default deployment.

## Operational rules for agents

- **Never create a keychain fallback to plaintext or `localStorage`.** Session secrets must live in the OS keyring (or an OS-backed store such as Electron safeStorage / a Rust keyring envelope). If the OS keyring is unavailable, fail closed with a clear error — do not silently downgrade to an insecure store.
- **Never loosen the sandbox, CSP, or capabilities to work around a packaging or runtime error.** This means: do not disable `bwrap`/WebKit sandboxing, do not widen the Content-Security-Policy (no `unsafe-eval` beyond `'wasm-unsafe-eval'` for libsodium, no blanket `frame-src`), and do not disable context isolation to make an error go away. Fix the root cause instead.
- **Keep changes scoped.** Do not refactor unrelated modules while implementing a feature.

## Verification (required per changed tree)

Run the checks that cover the tree you touched before considering the work done:

| Tree changed | Required checks |
| --- | --- |
| `app/` (web, snjs, sncrypto, shared) | `golden:crypto`, `golden:sync`, `e2e:mocha`, plus the package's own `lint`/`test` |
| `server/` | `lint`, `build`, `test` for the affected packages |
| `docker/` | `node --test docker/web/server.test.mjs` |
| `android/` | `./gradlew testProdDebugUnitTest assembleProdDebug` (from `android/`, after `build:web`) |

Commands (from the repo root unless noted):

```bash
# app tree
cd app
node .yarn/releases/yarn-4.19.0.cjs golden:crypto
node .yarn/releases/yarn-4.19.0.cjs golden:sync
node .yarn/releases/yarn-4.19.0.cjs e2e:mocha

# server tree
cd server
node .yarn/releases/yarn-4.19.0.cjs lint
node .yarn/releases/yarn-4.19.0.cjs build
node .yarn/releases/yarn-4.19.0.cjs test

# docker tree
node --test docker/web/server.test.mjs

# android tree (Kotlin + WebView shell; run `build:web` in app/ first so
# the syncWebAssets Gradle task can package app/packages/web/dist)
cd android
./gradlew testProdDebugUnitTest assembleProdDebug
```

`golden:sync` and `e2e:mocha` start a disposable home-server on port 3123 with a fresh SQLite database and need a system Chrome/Chromium (override with `CHROME_PATH`).

## Invariants

- Do not change encryption, `sncrypto-*`, protocol `004` logic in `snjs`, payload/backup formats, or `SyncService` semantics.
- The Electron desktop client (`app/packages/desktop`) is the definitive official desktop release target (release 0.8 decision: the Tauri comparison concluded in favor of Electron; the Tauri client was removed and archived on the `archive/tauri-client` branch). Do not remove or deprecate it.
