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
