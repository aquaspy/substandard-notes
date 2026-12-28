# Substandard Notes server

Substandard Notes server fork pinned at `b6029d5fd8c7835cfb41edb1d17392b12c500cf0` (home-server 1.23.9). The default self-host path is the SQLite home-server without MySQL, Redis, or Docker side services. See [`../README.md`](../README.md) for the recommended Docker Compose setup and [`packages/home-server/README.md`](packages/home-server/README.md) for home-server details.

## Docker

The root `docker-compose.yml` builds the home-server image from `docker/server.Dockerfile` and stores SQLite data and generated secrets in the `substandard-notes-data` volume.

## Local development

Requirements: Node.js 22.14.0 and Yarn 4.x.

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

## License

This repository derives from [standardnotes/server](https://github.com/standardnotes/server), licensed under GPL-3.0 with some packages under AGPL-3.0-or-later. See `LICENSE` and [`../UPSTREAM.md`](../UPSTREAM.md).
