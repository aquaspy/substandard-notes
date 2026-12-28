# Retro Notes

Retro Notes is an end-to-end encrypted plain-text notes app that you run on your own server. It is a focused fork of Standard Notes with plain-text notes, flat tags, themes, 2FA TOTP, note history, and sync. There are no paid plans, third-party accounts, or vendor lock-in.

## Goals

- Own your notes. The server stores encrypted payloads and SQLite data you control.
- Keep the client quiet. Retro Notes ships only what a plain-text notes workflow needs.
- Make self-hosting simple. One Docker command starts the web app and the SQLite home-server.
- Preserve upstream encryption. The Standard Notes protocol 004, Argon2id, XChaCha20-Poly1305, and key handling stay intact.
- Keep data portable. Notes export as plain text and the SQLite database is a normal file in a Docker volume.

## Features

- Web client with account registration, login, and sync against your own server.
- End-to-end encryption. Your password never leaves the browser and the server stores ciphertext.
- Plain-text editor only.
- Flat tags and system views for notes, starred notes, archive, trash, untagged notes, and conflicts.
- Note history with session revision restore.
- Two-factor authentication with TOTP for every account.
- All themes available to every account.
- Plain-text note export.
- Single-instance home-server with SQLite and an in-memory cache. No MySQL, Redis, or other Compose services are required.
- Responsive web UI for desktop and mobile browsers.

## Non-goals

Retro Notes intentionally does not include:

- Rich-text, Markdown, iframe, spreadsheet, or Authenticator editors.
- Files, uploads, Moments, Clipper, Listed, vaults, or smart views.
- Nested tag folders.
- Paid plans, subscriptions, upgrade prompts, or in-app purchases.
- Desktop or native mobile apps in this fork.
- Compatibility with the hosted `api.standardnotes.com` service.

## Self-host with Docker

This is the recommended path. You need Docker Engine with the Compose plugin.

```bash
git clone https://github.com/aquaspy/retro-notes.git
cd retro-notes
docker compose up -d --build
```

Open `http://localhost:8080` and create your account. The first build takes a few minutes. Use `localhost` for local HTTP access because the default cookie domain is `localhost`.

Plain HTTP access from another device is not supported. Browsers require a secure context for Web Crypto, and the default cookie domain is `localhost`. For access from other machines, put an HTTPS reverse proxy in front of the stack as shown below.

The stack has two services and no reverse proxy container:

- `web` serves the built web client through a small Node HTTP server and proxies `/api/*` to the server.
- `server` runs the home-server with SQLite in the named volume `retro-notes-data`.

No `.env` file is required for local HTTP use. On first start the server generates its secrets and stores them in `secrets.env` inside the data volume. The same volume holds `database/home_server.sqlite` and `uploads/`.

Useful commands:

```bash
docker compose ps
docker compose logs -f
docker compose down
```

`docker compose down` keeps the data volume. `docker compose down -v` deletes accounts, notes, secrets, and uploads.

To change the host port, create a `.env` from `.env.example` or pass the variable directly:

```bash
RETRO_NOTES_PORT=9090 docker compose up -d
```

### HTTPS behind a reverse proxy

Retro Notes does not bundle a reverse proxy container. Use the Caddy, Nginx, or Traefik you already run on the server and point it at `127.0.0.1:8080`. The web container uses same-origin `/api`, so cookies are simple, no CORS configuration is needed, and your existing proxy does not need path rules for the API.

Example Caddyfile:

```caddy
notes.example.com {
    reverse_proxy 127.0.0.1:8080
}
```

Set these values in `.env`:

```dotenv
COOKIE_DOMAIN=notes.example.com
COOKIE_SECURE=true
COOKIE_SAME_SITE=Lax
COOKIE_PARTITIONED=false
```

Then apply the change:

```bash
docker compose up -d
```

The web app and API share the same origin through the `/api` proxy, so `SameSite=Lax` and first-party cookies work over HTTPS. For other reverse proxies, forward the original `Host` and `X-Forwarded-Proto` headers and proxy to `127.0.0.1:8080`. The default host binding is `127.0.0.1`, so the plain HTTP port is not exposed to the network.

After creating your account on a public instance, set `DISABLE_USER_REGISTRATION=true` in `.env` and run `docker compose up -d` to stop new sign-ups.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `RETRO_NOTES_BIND` | `127.0.0.1` | Host interface for the web port. Keep `127.0.0.1` behind a reverse proxy. |
| `RETRO_NOTES_PORT` | `8080` | Host port for the web container. |
| `COOKIE_DOMAIN` | `localhost` | Domain for session cookies. Set it to your public domain in production. |
| `COOKIE_SECURE` | `false` | Set to `true` behind HTTPS. |
| `COOKIE_SAME_SITE` | `Lax` | Keep `Lax` for the same-origin reverse proxy setup. |
| `COOKIE_PARTITIONED` | `false` | Keep `false` for the same-origin reverse proxy setup. |
| `DISABLE_USER_REGISTRATION` | `false` | Set to `true` after creating your account to block new sign-ups. |
| `FREE_REVISIONS_FREQUENCY` | `300` | Seconds between remote revision snapshots. |
| `LOG_LEVEL` | `info` | Server log level. |
| `CORS_ALLOWED_ORIGINS` | empty | Additional origins when the web app is served from another origin. |

Server secrets are generated automatically on first start and saved in the data volume. They include `JWT_SECRET`, `AUTH_JWT_SECRET`, `ENCRYPTION_SERVER_KEY`, `PSEUDO_KEY_PARAMS_KEY`, `VALET_TOKEN_SECRET`, and `ADMIN_KEY`. Back them up with the database.

## Data, backup, and restore

The Docker volume `retro-notes-data` contains:

```text
database/home_server.sqlite
database/... migrations and SQLite files
uploads/
secrets.env
```

Backup:

```bash
docker compose down
docker run --rm \
  -v retro-notes-data:/data:ro \
  -v "$PWD":/backup \
  alpine tar czf /backup/retro-notes-backup.tgz -C /data .
docker compose up -d
```

Restore:

```bash
docker compose down
docker run --rm \
  -v retro-notes-data:/data \
  -v "$PWD":/backup \
  alpine sh -c "rm -rf /data/* && tar xzf /backup/retro-notes-backup.tgz -C /data"
docker compose up -d
```

The backup contains encrypted notes, the SQLite database, and server secrets. Store it as a private backup. Restoring replaces the current data.

Upgrade:

```bash
git pull
docker compose up -d --build
```

The data volume survives rebuilds and SQLite migrations run when the server starts.

## Architecture

```text
Browser
  |
  v
http://localhost:8080  (web container, Node static server)
  |-- /            -> static web client
  |-- /api/*       -> proxy to server:3000/*
  v
home-server (Node 20, SQLite, memory cache)
  |
  v
retro-notes-data volume
  |-- database/home_server.sqlite
  |-- uploads/
  |-- secrets.env
```

Repository layout:

```text
app/                    Standard Notes web fork and client source
server/                 Standard Notes server fork and home-server
docker/                 Dockerfiles, web static server, and server entrypoint
docker-compose.yml      Two-service production stack
.env.example            Optional deployment overrides
UPSTREAM.md             Upstream pins and licenses
```

## Manual self-host without Docker

Manual mode is useful for development. Use Node.js 20.10.0 for the server and Node.js 22.14.0 for the web client.

```bash
cd server
corepack enable
yarn install
cp packages/home-server/.env.example packages/home-server/.env
for v in JWT_SECRET AUTH_JWT_SECRET ENCRYPTION_SERVER_KEY PSEUDO_KEY_PARAMS_KEY VALET_TOKEN_SECRET; do
  sed -i "s/^${v}=.*/${v}=$(openssl rand -hex 32)/" packages/home-server/.env
done
PORT=3000 yarn start
```

In another terminal:

```bash
cd app
yarn install
yarn start:web
```

Open `http://localhost:3001`. The web client defaults to `http://localhost:3000` for API requests. For production without Docker, use the same cookie rules and keep a reverse proxy and backup plan in place.

## Development and tests

```bash
cd app
yarn build:web
yarn workspace @standardnotes/web test

cd ../server
yarn build
```

The web build writes to `app/packages/web/dist`. The Docker web image serves that directory with a small Node server, generates `config.js` at container startup, and proxies `/api` so the client uses the same origin and `/api` prefix.

The static server compresses text assets with brotli or gzip when the client supports it and sends an ETag per representation, so repeat visits revalidate with `304`. `config.js` is never stored. See [scripts/perf/README.md](scripts/perf/README.md) for the reproducible baseline and the end-to-end flow.

## Security and limitations

- Retro Notes uses the upstream Standard Notes end-to-end encryption. The server stores ciphertext and cannot recover your password.
- There is no password reset. If you lose your password, the encrypted notes cannot be recovered.
- The web app is the tested target. A Tauri desktop prototype loads a self-hosted server URL, and the upstream Android shell builds and was smoke-tested against the local stack. Neither desktop nor mobile is productized.
- The Electron desktop shell uses local `file://` assets. Against a plain-HTTP self-host, Chromium does not store the session cookie, so login does not persist. The desktop client needs HTTPS with `SameSite=None; Secure`, or an architecture that loads the app same-origin.
- Registration is open by default. Set `DISABLE_USER_REGISTRATION=true` after creating your account on a public server.
- Plain HTTP is for localhost only. Use an HTTPS reverse proxy for remote access so Web Crypto and cookies work in browsers.
- The home-server uses a single SQLite database and an in-memory cache. Run one instance per data volume.
- Transactional email and email backups are not part of the default self-host path.
- Remote revision snapshots are throttled by `FREE_REVISIONS_FREQUENCY`. The session history tab restores recent edits immediately.

## Upstream and license

Retro Notes is a fork, not an official Standard Notes distribution. See [`UPSTREAM.md`](UPSTREAM.md) for pinned commits, upstream versions, and license details.

- `app/` derives from [standardnotes/app](https://github.com/standardnotes/app), licensed under AGPL-3.0. See `app/LICENSE`.
- `server/` derives from [standardnotes/server](https://github.com/standardnotes/server), licensed under GPL-3.0 with some packages under AGPL-3.0-or-later. See `server/LICENSE`.
- Original license files, copyright notices, and upstream attribution are preserved in both trees.

If you distribute Retro Notes, the AGPL and GPL obligations apply to the distributed code. Read the licenses before redistributing.
