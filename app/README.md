# Substandard Notes web

Web client for Substandard Notes, a fork of Standard Notes pinned at `9cd8ddcf6aca08cca504310ad3b3aa144dc93079` (web 3.203.7, snjs 2.212.12). The client has plain-text notes, flat tags, themes, 2FA TOTP, note history and sync with your own server. See [`../UPSTREAM.md`](../UPSTREAM.md) for upstream pins and attribution.

## Run locally

Requirements: Node.js 22.14.0 and Yarn 3.2.1.

```bash
cd app
yarn install
yarn start:web
```

Open `http://localhost:3001`. The client reads runtime settings from `packages/web/src/config.js` and defaults to the local home-server at `http://localhost:3000`.

For the complete self-host stack, use the Docker Compose setup in [`../README.md`](../README.md). The web container serves the built static files and proxies `/api/*` to the home-server container.

## Tests and build

```bash
yarn workspace @standardnotes/web test
yarn build:web
```

The production build is written to `packages/web/dist`.

## License and origin

This code derives from [standardnotes/app](https://github.com/standardnotes/app) and keeps the AGPL-3.0 license in `LICENSE`. Internal package names (`@standardnotes/*`) are preserved to reduce divergence from upstream. If you distribute Substandard Notes, the AGPL-3.0 obligations apply to the distributed code.
