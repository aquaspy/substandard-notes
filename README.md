# Retro Notes

Notas em texto puro, criptografadas de ponta a ponta, sincronizadas com **o seu próprio servidor** — sem conta em serviço de terceiro, sem planos pagos, sem recursos que você nunca vai usar.

O Retro Notes é um fork direto do [Standard Notes](https://standardnotes.com) (web + servidor), enxutado de propósito para o essencial: **escrever, organizar com tags planas e sincronizar**. Todo o resto foi removido da interface: nada de editor rico, editores em iframe, Files, Moments, Clipper, Listed, vaults, smart views nem telas de assinatura/upgrade.

## Funcionalidades

- App web React completa: registro/login na sua instância, notas em texto puro (Plain Editor), tags planas, busca, arquivar/lixo, favoritos.
- Criptografia de ponta a ponta (protocolo do Standard Notes, intocado): senha nunca sai do dispositivo; o servidor guarda só ciphertext.
- Sincronização completa entre dispositivos que usam este cliente.
- Histórico de notas com restauração de revisões (remotas e de sessão).
- Autenticação em dois fatores (TOTP) liberada para qualquer conta.
- Temas liberados para qualquer conta (incluindo os antes pagos: Midnight, Futura, Solarized Dark, Autobiography, Titanium, Dynamic Panels).
- Exportação de notas em texto puro.
- Servidor de instância única com **SQLite e cache em memória**: roda num laptop modesto, sem MySQL, sem Redis e sem Docker.

## O que não tem (de propósito)

- Sem Super Editor, editores Markdown/ricos em iframe, planilhas ou cofre de senhas embutido.
- Sem Files/uploads na interface, sem Moments, Clipper, Listed, compras in-app ou qualquer paywall — não existem planos pagos.
- Sem aninhamento de tags ("pastas") e sem smart views: só tags planas + as visões de sistema (Notas, Favoritos, Arquivadas, Lixo, Sem tag, Conflitos).
- Sem vaults na UI (o motor de chaves continua no código, apenas invisível).
- Sem telemetria nova e sem dependência dos servidores oficiais: o cliente aponta por padrão para o seu servidor local.

Este é um fork **sem compatibilidade** com o serviço oficial: contas e dados são locais à sua instância.

## Arquitetura

```
Navegador ──> app/ (web, React, porta 3001 em dev)
                  │  HTTPS/HTTP + cookies de sessão
                  ▼
             server/ (home-server, porta 3000)
                  ├── SQLite: data/database/home_server.sqlite
                  ├── uploads locais (serviço files desligado na prática)
                  └── cache em memória (sessões, rate-limit, etc.)
```

- `app/` — fork de `standardnotes/app` pinado (web 3.203.7). Ver `UPSTREAM.md`.
- `server/` — fork de `standardnotes/server` pinado (home-server 1.23.9). Ver `UPSTREAM.md`.
- O home-server força `DB_TYPE=sqlite` e `CACHE_TYPE=memory`. Os dados ficam em `server/packages/home-server/data/` (não commitar essa pasta).

## Self-host rápido

### Pré-requisitos

| Peça | Versão |
|---|---|
| Node.js do servidor | **20.10.0** (`engines >=18 <21`; Node 24 quebra o servidor) |
| Node.js do web | **22.14.0** |
| Yarn | via Corepack (app: 3.2.1, server: 4.1.0, conforme `packageManager`) |
| Compilação nativa do `sqlite3` | `python3-dev`, `libsqlite3-dev`, `sqlite3`, `pkg-config`, `make`, `g++` (Debian/Ubuntu) |

### 1. Instale as dependências

```bash
git clone https://github.com/aquaspy/retro-notes.git
cd retro-notes/server
nvm use 20.10.0   # ou o seu gerenciador de Node equivalente
corepack prepare yarn@4.1.0 --activate
yarn install

cd ../app
nvm use 22.14.0
corepack prepare yarn@3.2.1 --activate
yarn install
```

### 2. Configure o servidor (`.env`)

```bash
cd server
cp packages/home-server/.env.example packages/home-server/.env
for v in JWT_SECRET AUTH_JWT_SECRET ENCRYPTION_SERVER_KEY PSEUDO_KEY_PARAMS_KEY VALET_TOKEN_SECRET; do
  sed -i "s/^${v}=.*/${v}=$(openssl rand -hex 32)/" packages/home-server/.env
done
```

> ⚠️ **Não commite o `.env`** (ele já está no `.gitignore`) e não reutilize secrets entre ambientes.

### 3. Suba o servidor

```bash
cd server
PORT=3000 yarn start
curl http://localhost:3000/healthcheck   # esperado: OK
```

### 4. Suba o web e crie sua conta

```bash
cd app
yarn start:web
```

Abra **http://localhost:3001** no navegador e clique em **Create free account**. O cliente já nasce apontando para `http://localhost:3000` (o seu servidor) — não é preciso digitar endereço nenhum. Pronto: crie notas, ative o 2FA em Preferências → Segurança, troque o tema em Preferências → Aparência.

Para testar o tema escuro rápido: ícone de paleta no rodapé → Appearance → Midnight.

## ⚠️ Variáveis essenciais do `.env`

O sample upstream (`packages/home-server/.env.sample`) é minimalista e **não basta** para o navegador aceitar a sessão. Se o login entrar em loop ou o sync falhar com "Invalid login credentials", confira estas variáveis primeiro:

| Variável | Valor para `http://localhost` | Por quê |
|---|---|---|
| `COOKIE_DOMAIN` | `localhost` | **Essencial e fácil de esquecer.** Sem ela, o código usa o default `standardnotes.com` e o navegador rejeita os cookies de sessão no seu host. |
| `COOKIE_SECURE` | `false` | Só para HTTP local. Em produção HTTPS, use `true`. |
| `COOKIE_SAME_SITE` | `Lax` | O default do código é `None`, que **exige** `Secure`. `SameSite=None` sem `Secure` é rejeitado pelo Chromium — a sessão simplesmente não persiste. Web (`:3001`) e API (`:3000`) no mesmo host são same-site, então `Lax` funciona. |
| `COOKIE_PARTITIONED` | `false` | Cookies `Partitioned` (CHIPS) também exigem `Secure`; com HTTP local precisam estar desligados. |
| `JWT_SECRET`, `AUTH_JWT_SECRET`, `ENCRYPTION_SERVER_KEY`, `PSEUDO_KEY_PARAMS_KEY`, `VALET_TOKEN_SECRET` | segredos longos gerados com `openssl rand -hex 32` | Obrigatórios para assinar tokens e criptografar parâmetros no servidor. Vazios = servidor sobe, login quebra. |
| `FREE_REVISIONS_FREQUENCY` | `300` | Segundos entre revisões remotas. O default upstream trata usuário só-CORE como "free" e aplica 86400 (1/dia); como não há plano pago aqui, mantemos 300s para todo mundo ter histórico completo. |
| `PORT` | `3000` | Porta do home-server (pode ir no comando: `PORT=3000 yarn start`). |

Em **produção HTTPS** (domínio próprio com TLS), o par correto é `COOKIE_SECURE=true` + `COOKIE_SAME_SITE=None` + `COOKIE_PARTITIONED=true`, com `COOKIE_DOMAIN` igual ao seu domínio. O login cookie-based só funciona com o par coerente — `Secure`/`SameSite`/`Partitioned` inconsistentes são rejeitados silenciosamente pelo navegador.

Outras observações de configuração:

- **CORS**: por padrão o servidor aceita origens `http://localhost:<porta>` (desenvolvimento local). Para outro domínio do web, defina `CORS_ALLOWED_ORIGINS=https://seu-dominio` no `.env`.
- **Docker**: existe um `server/docker-compose.example.yml` upstream (MySQL + Redis) como caminho opcional. O caminho padrão do Retro Notes é o SQLite acima, sem Docker.
- **CSP**: o `index.html` do web tem um script inline com hash SHA-256 fixo (também no `web.webpack.dev.js`). Se você alterar esse script, recalcule o hash — senão o navegador bloqueia o script e o app abre em branco.
- **Websockets**: este fork não usa o serviço de websockets; sync é HTTP puro.

## Desenvolvimento

```bash
# web (Node 22.14.0, na raiz de app/)
yarn build:web
yarn workspace @standardnotes/web test

# server (Node 20.10.0, na raiz de server/)
yarn build
yarn workspace @standardnotes/home-server build
yarn workspace @standardnotes/files-server test
```

Notas rápidas de implementação:

- A liberação de recursos sem plano pago mora em `GetFeatureStatusUseCase` (snjs): uma allowlist de temas nativos, 2FA TOTP e histórico retorna `Entitled`; Files, SharedVaults, U2F, Super Editor e outros recursos fora do produto retornam `NoUserSubscription`.
- O editor é sempre o Plain Editor: criação de notas força `com.standardnotes.plain-text` e o NoteView monta apenas o editor puro (notas antigas do Super Editor abrem como texto/fallback).
- O pacote `files` do servidor usa repositórios em memória quando `CACHE_TYPE=memory`, então **não** precisa de Redis nem de `REDIS_URL` no modo SQLite.
- Nunca edite `packages/encryption`, `packages/sncrypto-*` nem o caminho de sincronização/derivação de chaves — criptografia e sync são o upstream intacto.

## Upstream e licenças

Este projeto é um fork, não um fork "oficial" — veja [UPSTREAM.md](UPSTREAM.md) para os commits exatos, versões e datas dos pins.

- `app/` deriva de [standardnotes/app](https://github.com/standardnotes/app) — **AGPL-3.0** (`app/LICENSE`).
- `server/` deriva de [standardnotes/server](https://github.com/standardnotes/server) — **GPL-3.0** (`server/LICENSE`); alguns pacotes declaram AGPL-3.0-or-later nos seus `package.json`.
- Os arquivos de licença e avisos de copyright upstream são mantidos integralmente nas árvores. Nomes de pacotes internos (`@standardnotes/*`) foram preservados de propósito para minimizar divergência com o upstream.

Se você distribuir o Retro Notes, as obrigações do AGPL/GPL se aplicam ao código distribuído — leia as licenças.

## Limitações conhecidas

- App **web** é o alvo testado. Os apps desktop/mobile do upstream não foram portados nem testados neste fork.
- Sem serviço de e-mail transacional próprio: fluxos como backup diário por e-mail dependem de configuração externa e não fazem parte do caminho padrão.
- O downgrade visual é intencional: preferências com apenas Account, General, Security, Backups, Appearance e About.

## Status

MVP funcional e verificado em dezembro de 2026 em Chromium headless contra o home-server SQLite local: registro, nota em texto puro persistida após reload, tag plana aplicada e filtro pela tag, restauração de revisão da sessão, TOTP ativando e sendo exigido no login, segundo login com sync, exportação `.txt`, tema Midnight e persistência de conta, nota e tag após reiniciar o home-server. A varredura das preferências e menus não encontrou Super, Files, folders, Listed, Clipper, Moments, vaults, upgrade ou planos.
