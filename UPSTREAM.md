# Retro Notes upstream pins

Retro Notes is based on pinned commits from the public Standard Notes repositories.

| Repository | Working tree | Pinned commit | Version | Date |
| --- | --- | --- | --- | --- |
| `standardnotes/app` | `app/` | `9cd8ddcf6aca08cca504310ad3b3aa144dc93079` | web 3.203.7, snjs 2.212.12 | 2026-12-05 |
| `standardnotes/server` | `server/` | `b6029d5fd8c7835cfb41edb1d17392b12c500cf0` | home-server 1.23.9 | 2026-12-02 |
| `standardnotes/app` (visual reference only) | not copied | `73e81ab99e3d97dd3f8bbcdf7124bfa1ee251e73` (3.9.7) | web 3.9.7 | — |

The forks were originally maintained in two working repositories on a branch named `retro-notes`, created from the pinned commits above. The published `retro-notes` repository combines both trees under `app/` and `server/` on the `main` branch.

## Licenses (keep original files)

- `app/`: AGPL-3.0 (`app/LICENSE`). Notices and attribution are preserved.
- `server/`: GPL-3.0 (`server/LICENSE`); some packages declare AGPL-3.0-or-later. Original license files are preserved.

## Toolchain per tree

| Tree | Node | Yarn (Corepack) |
| --- | --- | --- |
| `app` | 22.14.0 | 3.2.1 (`packageManager`) |
| `server` | 20.10.0 (`engines >=18 <21`) | 4.0.2 (`yarnPath`; `packageManager` declares 4.1.0) |

## Docker

The root `docker/` directory adds Retro Notes deployment files. It does not modify the upstream licenses or copyright notices.

## Desktop build notes

Retro Notes carries the desktop shell with Electron 45.8.2 instead of the
upstream 35.2.0. The security flags are unchanged (`sandbox`,
`contextIsolation`, no `nodeIntegration`, local assets, CSP). Electron 45 removed
the renderer `Buffer` global, so a bundled `buffer/` polyfill is loaded before
`app.js` and in the preload. See `scripts/perf/desktop-findings.md`.

Building the desktop on a current Arch host needs three workarounds:

- Yarn 3.2.1 passes `-c core.autocrlf=false` as a single argv to `git`. Git 2.56
  rejects that key. A small `git` wrapper that splits it into `-c` and
  `core.autocrlf=false` fixes the clone.
- The `decrypt` git dependency pins `engines: node >=14 <17` and is packed during
  install. Run the install with Node 16, then build with Node 22.
- `node-gyp` under Python 3.12+ needs `setuptools` for `distutils`. A virtualenv
  with `setuptools` and `PYTHON=<venv>/bin/python` is enough.

`node-abi` is pinned to 4.45.0 so `@electron/rebuild` can resolve Electron 45.
