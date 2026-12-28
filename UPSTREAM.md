# Retro Notes — upstream pins

Forks pinados, a partir dos repositórios públicos do Standard Notes.

| Repo | Pasta de trabalho | Commit pinado | Versão | Data |
|------|-------------------|---------------|--------|------|
| `standardnotes/app` | `app/` | `9cd8ddcf6aca08cca504310ad3b3aa144dc93079` | web 3.203.7, snjs 2.212.12 | 2026-12-05 |
| `standardnotes/server` | `server/` | `b6029d5fd8c7835cfb41edb1d17392b12c500cf0` | home-server 1.23.9 | 2026-12-02 |
| `standardnotes/app` (referência visual apenas) | — (não copiado) | `73e81ab99e3d97dd3f8bbcdf7124bfa1ee251e73` (3.9.7) | web 3.9.7 | — |

Os forks foram mantidos em dois repositórios de trabalho na branch
`retro-notes`, criada a partir dos commits pinados acima. O repositório
publicado `retro-notes` reúne as duas árvores em `app/` e `server/` na branch
`main`.

## Licenças (manter arquivos originais)

- `app`: AGPL-3.0 (`app/LICENSE`). Avisos e atribuição preservados.
- `server`: GPL-3.0 (`server/LICENSE`); alguns pacotes declaram
  AGPL-3.0-or-later. Arquivos de licença originais preservados.

## Toolchain por repo

| Repo | Node | Yarn (Corepack) |
|------|------|-----------------|
| `app` | 22.14.0 | 3.2.1 (`packageManager`) |
| `server` | 20.10.0 (`engines >=18 <21`) | 4.1.0 (`packageManager`) |
