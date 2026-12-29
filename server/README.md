# Substandard Notes server

Substandard Notes server fork pinned at `b6029d5fd8c7835cfb41edb1d17392b12c500cf0` (home-server 1.23.9). The default self-host path is the SQLite home-server without MySQL, Redis, or Docker side services. See [`../README.md`](../README.md) for the recommended Docker Compose setup and [`packages/home-server/README.md`](packages/home-server/README.md) for home-server details.

## Docker

The root `docker-compose.yml` builds the home-server image from `docker/server.Dockerfile` and stores SQLite data and generated secrets in the `substandard-notes-data` volume.

## Local development

Requirements: Node.js 24.24.0 and Yarn 4.19.0.

```bash
cd server
yarn install
cp packages/home-server/.env.example packages/home-server/.env
for v in JWT_SECRET AUTH_JWT_SECRET ENCRYPTION_SERVER_KEY PSEUDO_KEY_PARAMS_KEY VALET_TOKEN_SECRET; do
  sed -i "s/^${v}=.*/${v}=$(openssl rand -hex 32)/" packages/home-server/.env
done
PORT=3000 yarn start
```

Check `http://localhost:3000/healthcheck`. The expected response is `OK`.

## Dependency rule: minimum age of 7 days

This tree sets `npmMinimalAgeGate: 10080` (7 days) and `checksumBehavior: throw` in `.yarnrc.yml`. A version published less than 7 days ago is rejected even if it is the latest. Choose the latest stable release that is at least 7 days old:

```bash
npm view <package> time --json | tail -20
```

An exception is allowed only for a critical security patch, and must be justified in the pull request description with the advisory and the reason waiting is not possible. Never change `checksumBehavior` back to `update` to make an install pass; regenerate the lockfile in a dedicated pull request if a checksum is corrupted.

## License

This repository derives from [standardnotes/server](https://github.com/standardnotes/server), licensed under GPL-3.0 with some packages under AGPL-3.0-or-later. See `LICENSE` and [`../UPSTREAM.md`](../UPSTREAM.md).
