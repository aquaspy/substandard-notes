# Retro Notes — servidor de self-host (home-server)

Fork do `standardnotes/server` pinado em
`b6029d5fd8c7835cfb41edb1d17392b12c500cf0` (home-server 1.23.9).
Ver `../../UPSTREAM.md` na raiz do workspace Retro Notes para os pins e
licenças. Este repositório é GPL-3.0; alguns pacotes declaram
AGPL-3.0-or-later. Mantenha os arquivos de licença originais.

## Caminho padrão: SQLite, sem MySQL/Redis/Docker

O home-server força `DB_TYPE=sqlite` e `CACHE_TYPE=memory`
(`src/Server/HomeServer.ts`). Não é preciso subir MySQL, Redis ou
LocalStack para self-host. O `docker-compose.example.yml` na raiz do
repositório continua disponível como caminho opcional (MySQL + Redis),
mas não é o padrão do Retro Notes.

### Pré-requisitos

- Node.js 20.10.0 (`engines >=18 <21`; Node 24 quebra o server)
- Yarn 4.1.0 via Corepack
- Dependências nativas para compilar o `sqlite3`: `python3-dev`,
  `libsqlite3-dev`, `sqlite3`, `pkg-config`, `make`, `g++`

### Subir

```bash
cd server
nvm use 20.10.0
corepack prepare yarn@4.1.0 --activate
yarn install

# secrets locais (nunca commitar o .env)
cp packages/home-server/.env.example packages/home-server/.env
for v in JWT_SECRET AUTH_JWT_SECRET ENCRYPTION_SERVER_KEY PSEUDO_KEY_PARAMS_KEY VALET_TOKEN_SECRET; do
  sed -i "s/^${v}=.*/${v}=$(openssl rand -hex 32)/" packages/home-server/.env
done

PORT=3000 yarn start
```

Confira com `curl http://localhost:3000/healthcheck` (esperado: `OK`).

Os dados persistem em `packages/home-server/data/`:

- `database/home_server.sqlite` — banco de contas, itens e revisões
- `uploads/` — arquivos enviados (o cliente Retro Notes não oferece
  Files; o serviço sobe sem UI e sem exigir Redis)

### Notas do fork

- `REDIS_URL` não é necessário no modo memória do home-server. O
  pacote `files` usa repositórios em memória para uploads e valet
  tokens quando `CACHE_TYPE=memory`.
- A role `CORE_USER` das migrations SQLite já inclui
  `server:two-factor-auth` (2FA TOTP liberado para self-host).
- CORS aceita origens `http://localhost:<porta>` por padrão; para
  outro domínio, defina `CORS_ALLOWED_ORIGINS` no `.env`.
