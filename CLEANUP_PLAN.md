# Plano — Limpeza de Legado e Atualização de Dependências (Substandard Notes)

> **Objetivo:** Remover pacotes, scripts e infra legada do Standard Notes original que não pertencem ao Substandard Notes, e modernizar as dependências mantendo tudo estável e verificado a cada fase.

---

## Fase 1 — Remoção segura de legado morto (0 referências)

### Pacotes inteiros sem nenhuma referência em outros workspaces
- [ ] `app/packages/clipper` — extensão Web Clipper do Standard Notes
- [ ] `app/packages/releases` — metadados de releases do Standard Notes oficial
- [ ] `server/packages/analytics` — serviço de analytics/telemetria
- [ ] `server/packages/scheduler` — agendador de jobs distribuídos
- [ ] `server/packages/websockets` — servidor separado de websockets (não instanciado no `home-server`)

### Infra, CI e scripts herdados do upstream
- [ ] `app/.github/`, `app/actions/` e `server/.github/` (o GitHub só executa o `.github/` da raiz)
- [ ] `server/docker-compose.example.yml`, `server/docker-compose.ci.yml`, `server/docker/localstack_bootstrap.sh`, `server/Dockerfile`, `server/bundle.sh` (setup antigo de MySQL + Redis + LocalStack)
- [ ] `app/lerna.json`, `server/lerna.json`, dependências `@lerna-lite/*` e scripts de publicação npm (`release:prod`, `publish:prod`, `postversion`, `scripts/push-tags-one-by-one.sh`)
- [ ] `app/CHANGELOG.md` (206 KB do histórico antigo do Standard Notes)
- [ ] Limpar `author`/`repository` em `app/package.json` e `server/package.json` apontando para `aquaspy/substandard-notes`
- [ ] **Verificação:** `yarn build:web` no `app/` e `yarn build` + `yarn test` no `server/` passando após a remoção

---

## Fase 2 — Remoção de legado com acoplamento leve

- [ ] **`server/packages/files`** (1 referência: `HomeServer.ts`): desconectar `FilesService` do `HomeServer.ts` (se não for usar upload binário de arquivos) e remover o pacote `server/packages/files`
- [ ] **`server/packages/grpc`** (3 referências): remover transporte gRPC usado apenas entre microserviços em cluster + remover `grpc-tools` / `grpc_tools_node_protoc_ts` do `server/package.json`
- [ ] **Drivers de cluster não usados no `home-server`:** remover gradualmente `mysql2`, `ioredis`, `@aws-sdk/client-sns`, `@aws-sdk/client-sqs`, `@aws-sdk/client-s3` das dependências onde só serviam ao modo cluster
- [ ] **`app/packages/filepicker` (2 refs) e `app/packages/files` (6 refs):** desacoplar do `web`/`snjs` e remover se não houver uso de anexos
- [ ] **`app/packages/desktop`:** limpeza completa descrita em `ELECTRON_PLAN.md` (`ExtensionsServer`, `Main/Packages`, `Main/HomeServer`, `@electron/remote`, `jsign/`)
- [ ] **Documentação de servidor público:** adicionar seção no `README.md` com recomendações de `.env` (`HTTP_REQUEST_PAYLOAD_LIMIT_MEGABYTES=10`, `DISABLE_USER_REGISTRATION`) e rate limit no proxy reverso (Caddy/Nginx/Cloudflare)

---

## Fase 3 — Alinhamento de Node, Yarn e TypeScript

- [ ] **Node.js:** alinhar `engines` e `.nvmrc` de `app/` (hoje `>=12.19.0 <17.0.0`) e `server/` (hoje `>=18.0.0 <21.0.0`) para **Node 22 LTS** (ou a versão LTS atual usada no CI e no `docker/server.Dockerfile`)
- [ ] **Package manager:** alinhar `app/` (hoje `yarn@3.2.1`) para **Yarn 4** (igual ao `server/`, `yarn@4.x`)
- [ ] **TypeScript:** atualizar `server/` de `5.0.4` para **`5.8.x`** (igual ao `app/`)
- [ ] **ESLint:** atualizar `app/` de `eslint@8.57.0` (EOL) para **`eslint@9.x`** (igual ao `server/`)

---

## Fase 4 — Atualização de dependências (sem quebra de major primeiro)

### `server/`
- [ ] `express`: `4.18.2` → última `4.x` (avaliar `5.x` apenas quando `inversify-express-utils` suportar)
- [ ] `helmet`: `7.0.0` → `8.x`
- [ ] `winston`: `3.8.1` → última `3.x`
- [ ] `axios`: `1.6.7` → última `1.x` (patches de segurança)
- [ ] `typeorm`: manter atualizado na última `0.3.x` (hoje `0.3.26`)
- [ ] `sqlite3`: avaliar manter atualizado ou migrar futuramente para `better-sqlite3` (após benchmark)

### `app/`
- [ ] `react` e `react-dom`: `18.2.0` → **`18.3.1`** (React 19 apenas depois de validar compatibilidade com `@ariakit/react` e `react-native`)
- [ ] Limpar `resolutions` antigas de `@types/react: 17.0.2` em `app/package.json`
- [ ] `webpack` (`5.88.2`), `webpack-cli` (`5.1.4`), `webpack-dev-server` (`4.15.1` → `5.x`)
- [ ] `@babel/*` (`7.22.9` → últimas `7.x`), `prettier` (`3.0.0` → última `3.x`), `tailwindcss` (`3.4.0` → última `3.4.x`)
- [ ] `@simplewebauthn/browser` (`8.0.2` → versão atual, se WebAuthn for mantido)
- [ ] Checar `yarn npm audit` / vulnerabilidades conhecidas em `app/` e `server/`

---

## Fase 5 — Modernizações opcionais (futuro)

- [ ] Migrar bundler do `app/packages/web` de **Webpack 5** para **Vite** (dev server e builds muito mais rápidos)
- [ ] Avaliar remoção de `@react-pdf/renderer` se exportação em PDF não for necessária
- [ ] Consolidar `app/` e `server/` ou manter dois workspaces enxutos com CI rodando `lint`, `tsc`, `test` e `build` em todo PR

---

## Critérios de verificação a cada fase ("Prove It Works")

- [ ] `cd app && yarn build:web && yarn lint` passa sem erros
- [ ] `cd server && yarn build && yarn test` passa sem erros
- [ ] Build do cliente desktop Electron e do APK Android continua funcionando
- [ ] Login, registro, sync (default + servidor customizado cross-site) e import/export JSON testados de ponta a ponta
