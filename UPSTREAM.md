# Substandard Notes upstream pins

Substandard Notes is based on pinned commits from the public Standard Notes repositories.

| Repository | Working tree | Pinned commit | Version | Date |
| --- | --- | --- | --- | --- |
| `standardnotes/app` | `app/` | `9cd8ddcf6aca08cca504310ad3b3aa144dc93079` | web 3.203.7, snjs 2.212.12 | 2026-12-05 |
| `standardnotes/server` | `server/` | `b6029d5fd8c7835cfb41edb1d17392b12c500cf0` | home-server 1.23.9 | 2026-12-02 |
| `standardnotes/app` (visual reference only) | not copied | `73e81ab99e3d97dd3f8bbcdf7124bfa1ee251e73` (3.9.7) | web 3.9.7 | none |

The fork combines both trees under `app/` and `server/` on the `main` branch of the new repository.

## Licenses (keep original files)

- `app/`: AGPL-3.0 (`app/LICENSE`). Notices and attribution are preserved.
- `server/`: GPL-3.0 (`server/LICENSE`); some packages declare AGPL-3.0-or-later. Original license files are preserved.

## Toolchain per tree

| Tree | Node | Yarn (Corepack) |
| --- | --- | --- |
| `app` | 24.24.0 | 4.19.0 (`packageManager`) |
| `server` | 24.24.0 (`engines >=24.3 <25`) | 4.19.0 (`yarnPath` and `packageManager`) |

## Docker

The root `docker/` directory adds Substandard Notes deployment files. It does not modify the upstream licenses or copyright notices.

## Desktop build notes

Substandard Notes carries the desktop shell with Electron 45.8.2 instead of the
upstream 35.2.0. The security flags are unchanged (`sandbox`,
`contextIsolation`, no `nodeIntegration`, local assets, CSP). Electron 45 removed
the renderer `Buffer` global, so a bundled `buffer/` polyfill is loaded before
`app.js` and in the preload. See `scripts/perf/desktop-findings.md`.

Building the desktop on a current Arch host needs three workarounds:

- The `decrypt` git dependency pins `engines: node >=14 <17` and is packed during
  install. Run the install with Node 24.
- `node-gyp` under Python 3.12+ needs `setuptools` for `distutils`. A virtualenv
  with `setuptools` and `PYTHON=<venv>/bin/python` is enough.

`node-abi` is pinned to 4.45.0 so `@electron/rebuild` can resolve Electron 45.

## Tauri Hunspell dictionaries

| Repository | Working tree | Pinned commit | Contents |
| --- | --- | --- | --- |
| `LibreOffice/dictionaries` | `clients/tauri/dictionaries/` | `79195b017e6d70151337856c59e7d13d311d6630` | Hunspell `.aff`/`.dic` pairs for `en_US`, `pt_BR`, `es_ES`, `fr_FR`, `de_DE`, and `tr_TR`, plus upstream notices and licenses |

The exact upstream paths, filename normalizations, Spanish alias policy, and license-file mapping are recorded in `clients/tauri/dictionaries/UPSTREAM.md`. The same pin is compiled into `clients/tauri/src/spellcheck.rs` so a dictionary update cannot be mistaken for an app-version-only update. These resources are bundled for Linux only; macOS and Windows use their native spellcheckers.
