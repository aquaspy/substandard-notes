# Substandard Notes home-server

Self-host server for Substandard Notes, forked from `standardnotes/server` at commit `b6029d5fd8c7835cfb41edb1d17392b12c500cf0` (home-server 1.23.9). See [`../../../UPSTREAM.md`](../../../UPSTREAM.md) for pins and licenses. This package is GPL-3.0 with some dependencies under AGPL-3.0-or-later.

## Default path: SQLite without MySQL or Redis

The home-server forces `DB_TYPE=sqlite` and `CACHE_TYPE=memory` in `src/Server/HomeServer.ts`. No MySQL, Redis, or LocalStack is required. The upstream `docker-compose.example.yml` remains only for upstream reference and is not the Substandard Notes deployment path.

## Docker

Use the root [`docker-compose.yml`](../../../docker-compose.yml). The server container generates missing secrets on first start, persists them in `/opt/substandard-notes/server/packages/home-server/data/secrets.env`, and mounts that directory on the `substandard-notes-data` volume.

## Manual run

Requirements: Node.js 20.10.0, Yarn 4.x, and native build dependencies for `sqlite3`: `python3-dev`, `libsqlite3-dev`, `sqlite3`, `pkg-config`, `make`, and `g++`.

```bash
cd server
yarn install
cp packages/home-server/.env.example packages/home-server/.env
for v in JWT_SECRET AUTH_JWT_SECRET ENCRYPTION_SERVER_KEY PSEUDO_KEY_PARAMS_KEY VALET_TOKEN_SECRET; do
  sed -i "s/^${v}=.*/${v}=$(openssl rand -hex 32)/" packages/home-server/.env
done
PORT=3000 yarn start
curl http://localhost:3000/healthcheck
```

The expected healthcheck response is `OK`. Data is stored in `packages/home-server/data/`:

- `database/home_server.sqlite` holds accounts, items, revisions, and settings.
- `uploads/` holds uploaded files. The Substandard Notes UI does not expose Files, so this directory stays empty in normal use.
- `secrets.env` is created by the Docker entrypoint and is not used by manual runs.

## Fork notes

- `REDIS_URL` is not required in memory cache mode. The files package uses in-memory repositories for uploads and valet tokens when `CACHE_TYPE=memory`.
- The SQLite migrations give the `CORE_USER` role `server:two-factor-auth`, so TOTP is available to self-hosted accounts.
- CORS accepts `http://localhost:<port>` origins by default. Set `CORS_ALLOWED_ORIGINS` when serving the web client from another origin.
- The Docker web container proxies `/api/*` on the same origin, so CORS and third-party cookies are not needed for the default stack.
