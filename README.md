<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg">
  <img src="assets/logo-light.svg" alt="Substandard Notes" width="520">
</picture>

# Substandard Notes

Substandard Notes is a self-hosted notes app for plain text. It is a fork of Standard Notes, narrowed to notes, flat tags and sync with your own server. The client encrypts every note before it leaves the device. The server stores ciphertext.

## Goals

- Keep the client small in scope: plain-text notes and flat tags.
- Keep encryption and sync compatible with the Standard Notes protocol used by this fork.
- Make self-hosting a two-container Docker Compose stack with SQLite and no external services.
- Keep every feature free. There are no plans, upgrades or purchase prompts.

## Features

- Plain-text notes with starred, archived, trash and untagged views.
- Flat tags with note counts.
- End-to-end encryption using protocol 004, Argon2id and XChaCha20-Poly1305.
- Sync with your own home-server over the `/api` prefix.
- TOTP two-factor authentication and session revision history.
- Export to plain text and ZIP.
- Light, dark and system themes.
- Runtime configuration through `config.js`, with no rebuild needed for a server URL change.

## Non-goals

- Rich text, Markdown, spreadsheets, files, folders, vaults, listed publishing, smart views, plugins or components.
- Accounts on a hosted service. You run the server.
- Compatibility with the official Standard Notes hosting service.
- Desktop and mobile apps as finished products. See [Desktop and mobile](#desktop-and-mobile).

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

## Data, backup and restore

The stack writes to the `substandard-notes-data` named volume:

```text
substandard-notes-data
|-- database/home_server.sqlite
|-- uploads/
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
Browser
  |
  v
http://localhost:8080  (web container, Node static server)
  |-- /            static client
  |-- /api/*       proxy to server:3000/*
  v
home-server (Node 22, SQLite, memory cache)
  |
  v
substandard-notes-data volume
  |-- database/home_server.sqlite
  |-- uploads/
  |-- secrets.env
```

Repository layout:

```text
app/                    web client, shared packages and desktop/mobile shells
server/                 home-server and shared server packages
docker/                 Dockerfiles, web static server and server entrypoint
clients/                Tauri shell prototype (desktop releases use app/packages/desktop)
scripts/perf/           performance harness
scripts/e2e/            browser, Android and desktop checks
docker-compose.yml      two-service production stack
.env.example            deployment overrides
UPSTREAM.md             upstream pins, licenses and build notes
```

## Desktop and mobile

The web client is the tested target. The desktop and mobile shells are prototypes and are not published.

The Electron desktop shell runs Electron 45 with `sandbox`, `contextIsolation`, no `nodeIntegration`, local `file://` assets and a content security policy. It loads the web client from the app package. Against a plain-HTTP self-host, Chromium does not store the session cookie, because `file://` is a cross-site origin. Use HTTPS with `COOKIE_SAME_SITE=None` and `COOKIE_SECURE=true`, or load the client from the same origin as the server.

The official desktop client is the Electron app in `app/packages/desktop`; releases build AppImage, deb and rpm. The Tauri shell in `clients/tauri` is a prototype only, with no engine sandbox and no product features. See `clients/tauri/README.md`.

The Android shell builds with React Native and bundles the web client. The debug APK passed a register, note and reload test against the local stack. It remains a prototype.

## Performance

The web server serves compressed assets. `app.js` fell from 3,174,186 bytes to 756,635 bytes with brotli. The Node server sends per-representation ETags, `304` responses and `no-cache` on fixed asset names.

Electron 45 replaced Electron 35 in the desktop shell. Startup fell from 981 ms to 708 ms and CPU time to ready fell by 23 percent. RSS stayed near 1000 MB.

The harness in `scripts/perf/` records the baseline and the checks. Start with `scripts/perf/README.md`.

## Development and tests

Web client:

```bash
cd app
yarn install
yarn build:web
yarn workspace @standardnotes/web test
```

Server:

```bash
cd server
yarn install
yarn build
```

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
- The home-server uses one SQLite database and an in-memory cache. Run one instance per data volume.
- Transactional email and email backups are not part of the default path.
- The desktop shell needs HTTPS or a same-origin architecture for session cookies. A plain-HTTP self-host is web-only.
- The Tauri prototype does not enable the WebKit sandbox. Do not ship it as is; use the Electron client for releases.

## Upstream and license

Substandard Notes is based on Standard Notes. The client is AGPL-3.0. The server is GPL-3.0, with some packages under AGPL-3.0-or-later. Original license files and notices remain in the tree.

Upstream commits, the Electron version change and desktop build notes are in `UPSTREAM.md`. The split license note is in `LICENSE`.
