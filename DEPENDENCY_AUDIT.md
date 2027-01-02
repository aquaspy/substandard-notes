# Auditoria de dependências — Substandard Notes

**Data:** 2026-12-28
**Commit base:** `4d31196`
**Escopo:** repositório inteiro —
`app/` (root + `packages/*`: `web`, `mobile`, `desktop`, `snjs`, `encryption`, `models`, `services`, `ui-services`, `api`, `files`, `filepicker`, `features`, `responses`, `settings`, `toast`, `icons`, `styles`, `i18n`, `utils`, `sncrypto-common`, `sncrypto-web`) **e** `server/` (root + `packages/*`: `home-server`, `api-gateway`, `auth`, `syncing-server`, `revisions`, `security`, `common`, `domain-core`, `domain-events*`, `predicates`, `settings`, `sncrypto-node`, `time`), mais CI (`.github/workflows/release.yml`), Docker (`docker/*.Dockerfile`) e Android/Gradle.
**Modo:** somente leitura. Nada foi instalado, atualizado, buildado, commitado ou enviado. `node_modules`, `yarn.lock`, Gradle e CI não foram tocados. Os únicos arquivos escritos são este relatório e `UPGRADE_PLAN.md` (ambos untracked).

Fontes: `package.json` de todos os workspaces, `yarn.lock` dos dois monorepos (parse local), `yarn npm audit --all --recursive` (read-only) em `app/` e em `server/`, registry npm via `npm view` e `registry.npmjs.org` (datas de publicação), unpkg (conteúdo de pacotes específicos), `endoflife.date` (Node/Electron), GitHub Advisory Database (texto das advisories críticas), código-fonte do repositório e árvore instalada em `app/node_modules`.

Ambiente observado: Node do host `v26.14.0`; `app/.nvmrc` = `22.14.0` (não existe `.nvmrc` na raiz nem em `server/`); CI fixa `22.14.0` nos 3 jobs de desktop e `22` (flutuante) no job Android; Docker fixa `node:22.14.0-bookworm-slim`; Yarn `4.19.0` nos dois monorepos.

---

## 0. Como ler os números (correção metodológica)

`yarn npm audit --json` emite **uma linha JSON por par (módulo, advisory)** e **também emite avisos de depreciação** (pacote descontinuado, "não mantenha mais isto") no mesmo formato, com `URL` vazia e severidade herdada. A auditoria anterior contou esses avisos como se fossem advisories de segurança e chegou a números que não fecham entre texto e tabela.

Números medidos hoje, com a distinção explícita:

| Métrica | `app/` | `server/` |
| --- | --- | --- |
| Linhas emitidas pelo `--json` | 321 | 204 |
| Avisos de depreciação (sem `URL`, **não são segurança**) | 34 | 25 |
| **Advisories reais (pares módulo × advisory)** | **287** | **179** |
| Advisories distintas (URL GHSA única) | 249 | 154 |
| critical | **10** | **6** |
| high | **154** | **85** |
| moderate | 92 | 61 |
| low | 31 | 27 |
| Filtro `--environment production` (linhas) | 231 (198 distintas) | 166 (149 distintas) |

Sobre o filtro `--environment production`: ele **não é confiável** nesses monorepos. Em `server/` ele classifica como "produção" nós de desenvolvimento (`@babel/traverse` via `jest-snapshot`, `cross-spawn` via `eslint`), e em `app/` inclui `node-forge`, `tar` e `npm-check-updates`. Portanto o número "166 em produção" que circulou é um artefato do filtro, não uma contagem de caminho de execução. Este relatório usa **classificação manual por caminho de execução** (bundle do usuário × build/dev × instalador), que é a única que responde "o usuário final está exposto?".

Lockfiles (parse de blocos `resolution`):

| | `app/yarn.lock` | `server/yarn.lock` |
| --- | --- | --- |
| Descritores (chaves) | 2.595 | — |
| Resoluções | 2.595 | — |
| Nomes distintos | 1.774 | — |
| Nomes com mais de uma versão | **491** | — |

Os maiores multiplicadores de versão em `app/`: `type-fest` (9 versões), `commander` (8), `semver` (8), `minimatch` (7), `@babel/*` (5 cada: `code-frame`, `helper-plugin-utils`, `helper-string-parser`, `helper-validator-identifier`, `parser`, `plugin-transform-parameters`).

---

## 1. Resumo executivo

1. **O que realmente importa em segurança cabe em duas frases.** No cliente, só **um** pacote embarcado tem explorabilidade real: `dompurify@2.4.7` sanitizando `preview_html` vindo do servidor via `dangerouslySetInnerHTML` (23 advisories, 3 high, mXSS/XSS). No servidor, o risco real não é o `critical` mais citado (`proxy-addr`), é o **`express@4.18.2` que o `inversify-express-utils` usa em runtime para montar o router** (`express.Router()`), arrastando `path-to-regexp@0.1.7` com 3 advisories high de ReDoS — alcançável por qualquer requisição.
2. **Dois "critical" famosos não são exploráveis aqui.** `jws@3.2.2` (via `jsonwebtoken`) não afeta quem usa `jwt.verify()` — a própria advisory exclui usuários de `node-jsonwebtoken`. `proxy-addr@2.0.7` só é explorável se a app configurar `trust proxy` com subnet IPv4 mapeada em IPv6; **não há nenhum `trust proxy` no repositório**. `crypto-js@4.1.1` (critical) é sobre PBKDF2, e o código só usa MD5/Base64 do importador Evernote.
3. **A auditoria anterior errou o caminho do React 19.** Não é necessário MobX 7. `mobx-react-lite@4.1.1` declara `peerDependencies: { mobx: "^6.9.0", react: "^16.8 || ^17 || ^18 || ^19" }`. Varrendo a árvore instalada, os **únicos** três bloqueios reais do React 19 no web são `mobx-react-lite@3.4.3`, `@radix-ui/react-slot@1.0.2` e `qrcode.react@3.1.0` (mais os transitivos `react-compose-refs@1.0.1` e `use-sync-external-store@1.2.0`, que sobem junto com o slot). `@ariakit/react@0.4.18` e `@react-pdf/renderer@4.5.1` **já aceitam React 19**; `@nanostores/react@0.7.1` também (`react >=18`).
4. **`server/` não tem CI nenhum.** O único workflow (`release.yml`) builda desktop e Android; não roda lint, testes, `tsc` nem audit de `server/` nem de `app/`. São 216 specs em `server/` e 154 em `app/` que nunca rodam no CI. Qualquer PR de dependência hoje é "confie em mim".
5. **A zona de criptografia está intacta e não tem advisory.** `libsodium-wrappers` fica em `0.7.10` exato em `snjs` e `sncrypto-web`, sem advisory; parâmetros 004 (Argon2id, 5 iterações, 64 MiB, 64 bytes) idênticos. O que muda de comportamento no meio do caminho não é cripto, é **armazenamento**: keychain do desktop (keytar), AsyncStorage/MMKV do Android e banco do servidor (TypeORM + sqlite3).
6. **O risco de durabilidade maior não é CVE, é o salto do React Native** (`0.78.1` → `0.89.1`): o template do RN 0.89.1 exige **Gradle 9.4.1, Kotlin 2.3.21, compileSdk/targetSdk 37, build-tools 37.0.0 e NDK 28.2.13676358**, enquanto o CI instala hoje `android-36`, `build-tools 36.0.0` e `ndk 27.1.12297006`. É uma migração com custo de ambiente, não um bump.
7. **`keytar` está declarado fora do workspace.** Não há `keytar` em `packages/desktop/package.json`; ele vive em `packages/desktop/app/package.json` (`@standardnotes/inner-desktop`), um pacote aninhado que **não** é workspace, e é instalado pelo `electron-builder` no empacotamento. O `yarn.lock` da raiz tem um descritor `keytar@^7.9.0` que não corresponde a nenhum workspace — resíduo. Qualquer migração futura precisa lidar com esse caminho de instalação, não com o `package.json` do desktop.

**Ordem de maior retorno por esforço:** (a) CI de audit/testes + gates do Yarn; (b) `dompurify` 3.5.2; (c) patches de runtime do app (`lodash`, `semver`, `@babel/runtime`, `nanoid`, `crypto-js`, `postcss`); (d) `express` dedupe + `jsonwebtoken`/`jws` + `mysql2` no server; (e) Node 22.24 nos 4 jobs + Docker; (f) limpeza mobile/desktop de baixo risco; (g) React 19 (web) e RN 0.89 (mobile) depois da v0.2.

---

## 2. Estado do toolchain

| Item | Declarado / resolvido | Última estável | Situação |
| --- | --- | --- | --- |
| Node (app) | `engines >=22 <23` (14 dos 20 manifests), `.nvmrc 22.14.0` | 22.24.0 (EOL **2027-04-30**); 24.24.0 (EOL 2028-04-30); 26.15.1 (EOL 2029-04-30) | Patch atrasado; teto `<23` bloqueia 24/26 |
| Node (server) | `engines >=22 <23` (root), sem `.nvmrc` | 22.24.0 | Idem |
| Node (Docker) | `node:22.14.0-bookworm-slim` (2 estágios em cada Dockerfile) | 22.24.0 / 24 | Patch atrasado |
| Node (CI) | `22.14.0` ×3 (desktop), `22` ×1 (android) | 22.24.0 | 4 jobs, pins divergentes |
| Yarn | `4.19.0` (ambos) | 4.19.0 | Atual |
| TypeScript | `5.8.3` (app root/web/mobile/desktop/shared/server); `5.1.6` em `sncrypto-web` | 7.1.2 (5.9.3 disponível) | Inconsistente |
| Webpack | `5.114.4` | 5.114.4 | Atual |
| webpack-cli | `5.1.4` | 8.0.0 (elegível ≥7 dias: **7.3.3**) | Major pendente |
| webpack-dev-server | `5.2.7` | 6.4.1 (11,7 d) | Major elegível |
| Babel | `@babel/core 7.29.21`, `preset-env 7.29.20` | 8.1.9 | Major pendente |
| ESLint | `9.39.5` | 10.17.0 | **Bloqueado** (ver §4.3) |
| Jest | `29.6.2` (web), `29.5.0` (server) | 30.5.2 | Major pendente |
| Prettier | `3.10.3` | 3.10.3 | Atual |
| React | web/icons/toast `18.3.1`; mobile `19.0.0` | 19.3.1 | Divergência entre clientes |
| React Native | `0.78.1` | 0.89.1 (13,4 d) | Muito defasado |
| Electron | `45.8.2` | 45.8.2 (EOL 2027-04-27) | Atual |
| electron-builder / updater | `26.18.1` / `6.8.12` (tag `v26`) | `latest` 26.18.0 / 6.8.11; tag `v26` 26.18.1 / 6.8.12 | OK na linha 26 |
| Gradle (Android) | `8.12` | 9.4.1 no template RN 0.89 | Preso ao RN 0.78 |
| AGP | via `@react-native/gradle-plugin` (RN 0.78) | vem do RN | Preso ao RN |
| Kotlin | `2.0.21` | 2.3.21 no template RN 0.89 | Preso ao RN |
| compileSdk/targetSdk | `36` | 37 no template RN 0.89 | Preso ao RN |
| build-tools / NDK | `36.0.0` / `27.1.12297006` | `37.0.0` / `28.2.13676358` | Preso ao RN |
| SDK local (máquina) | `platforms/android-36`, `build-tools 35/36`, `ndk 27.1`, JDK 17 | — | RN 0.89 exigirá componentes novos |
| TypeORM (server) | `0.3.31` | **1.1.4** (`latest`; `0.3.31` virou tag `legacy`) | Major à frente |
| sqlite3 (server) | `5.1.7` | **6.0.1** | Major à frente (manter a lib) |
| mysql2 (server) | `3.9.7` | `3.27.0` | Defasado, com advisories |
| Express (server) | `4.22.3` **e** `4.18.2` | 5.3.0 (linha 4: 4.22.3) | Duplicado |

---

## 3. Segurança — `app/`

### 3.1 Código que vai para o usuário (bundle web/desktop/mobile)

| Pacote | Resolvido | Onde roda | Advisories | Corrigido em | Explorável? |
| --- | --- | --- | --- | --- | --- |
| `dompurify` | 2.4.7 | `utils` → bundle web/desktop/mobile | **23** (3 high, 14 mod, 6 low) | **3.5.2** | **Sim.** `sanitizeHtmlString(item.preview_html)` em `dangerouslySetInnerHTML` (`ListItemNotePreviewText.tsx:26`); `preview_html` vem do sync, portanto não confiável. mXSS por aninhamento (`<2.5.0`), bypass de `SAFE_FOR_TEMPLATES` (`<3.5.0`). |
| `lodash` | 4.17.21 | `utils`, `models`, `api`, desktop main | 2 (1 high, 1 mod) | 4.18.1 | **Não.** As funções vulneráveis (`_.template`, `unset`, `omit`, `pullAt`) não são usadas: o código importa `isString`, `remove`, `escape`, `find`, `isArray`, `mergeWith`, `uniq`, `uniqWith`, `debounce`. Mesmo assim, subir (minor seguro). |
| `crypto-js` | 4.1.1 | `ui-services` (MD5/Base64 do import Evernote) | 1 critical | 4.2.0 | **Não.** `GHSA-xwcq-pm8m-c4vf` é PBKDF2; aqui só `crypto-js/md5` e `crypto-js/enc-base64`. Mas está empacotado e é dependência fantasma de `ui-services`. |
| `semver` | 6.3.1 / 7.5.2–7.7.4 | `snjs/lib/Version.ts` (`eq`, `gt`) | 3 (1 por major) | 7.8.6 / 6.3.2 / 5.7.3 | **Baixa.** ReDoS no parsing de range; aqui o range é fixo, não vem do usuário. |
| `uuid` | 8.3.2 / 9.0.0 | `sncrypto-web/src/utils.ts` (`v4`) | 1 mod | ≥11.1.1 | **Não.** A advisory cobre `v3/v5/v6` com `buf`; o código usa `v4` sem `buf`. |
| `nanoid` | 4.0.2 | `toast/src/toastStore.ts` | 4 (2 high, 2 mod) | 5.1.16 | **Não.** As advisories exigem `size` não inteiro/negativo/zero; a chamada é `nanoid()` sem argumentos. |
| `@babel/runtime` | **3 cópias vulneráveis**: 7.22.6, 7.23.8, 7.25.6 (+ 7.29.7 segura) | helpers em `icons`, `mobile`, `@react-pdf/renderer` | 1 mod (`<7.26.10`) | 7.29.20 | **Baixa** (complexidade de regex em código gerado). |
| `postcss` | 8.4.27 | build do web | 5 (2 high, 3 mod) | 8.5.35 | Só build. |
| `minimatch` | 5.1.6 | **dependência direta do `web` sem nenhum import** | 3 high | 5.1.8 | Só build; o certo é **remover** a dependência. |

Total de código embarcado: **33 pares módulo×advisory em 7 pacotes** — `dompurify` 23, `nanoid` 4 (toast), `lodash` 2, `crypto-js` 1, `semver` 1 (a linha 7.x, que inclui `snjs`), `uuid` 1, `@babel/runtime` 1 — com **1 critical** (`crypto-js`, não explorável) e **1 high explorável** (`dompurify`). `postcss` e `minimatch`, na tabela acima, são build.

### 3.2 Só build/dev (não vai para o usuário)

`node-forge` 33 (via `selfsigned`/electron-builder), `tar` 32 (33 com a linha do server; via `pacote`/`app-builder-lib`/`node-gyp`), `@xmldom/xmldom` 15 (via `plist`/electron-builder), `brace-expansion` 16 (via `minimatch`), `websocket-driver` 10 (2 critical, via `sockjs` do dev-server), `ws` 9 (4 versões, via `jsdom`/`metro`/`react-devtools-core`), `js-yaml` 10, `fast-xml-parser` 8 (RN CLI), `devalue` 8, `joi` 6 (`ttag-cli`), `nanoid` 3.3.6 (via `postcss`), `domutils`, `picomatch`, `svgo`, `serialize-javascript`, `cross-spawn` (1 critical), `@babel/traverse` (1 critical via `@babel/core` 7.22.9), `form-data` (critical via `jsdom`), `shell-quote` (critical via RN CLI), `express`/`proxy-addr` (dev-server), `eslint`, `npm-check-updates`, `rimraf@3`, `sigstore`, `pacote`, `glob`, `tmp`, `ip`, `http-cache-semantics`, `jws` (via `jsonwebtoken` transitivo de `@standardnotes/security@1.17.2` publicado).

Ação: sobe junto com majors de tooling (Babel 8, Jest 30, electron-builder v26, RN) ou `resolutions` pontuais — **nunca** `yarn upgrade` cego, e nunca no mesmo PR de segurança de runtime.

### 3.3 Configuração de supply chain (`.yarnrc.yml`)

| Chave | `app/` | `server/` | Correto |
| --- | --- | --- | --- |
| `npmMinimalAgeGate` | `0` | `0` | **10080** (minutos = 7 dias) nos dois. Já existe a chave; é subir, não adicionar. |
| `checksumBehavior` | `update` | ausente (= `throw`) | `throw` nos dois. **Não existe `strict`** — os valores válidos no Yarn 4.19 são `throw` (default), `update`, `ignore`, `reset` (verificado no bundle `.yarn/releases/yarn-4.19.0.cjs`). `update` aceita troca silenciosa de checksum. |
| `enableScripts` | `true` | `true` | Necessário (keytar/sqlite3). CI Android já usa `YARN_ENABLE_SCRIPTS: 'false'` no `workspaces focus`; padronizar onde não houver módulo nativo. |
| `nodeLinker` | `node-modules` | `node-modules` | OK (necessário para RN). |
| `enableGlobalCache` | `false` | `false` | OK (builds reprodutíveis no CI). |

### 3.4 Cobertura de CI

O único workflow é `.github/workflows/release.yml`, com 4 jobs de build (`desktop-linux`, `desktop-windows`, `desktop-macos`, `android`) e 1 job `release`. Ele **não** roda:

- `yarn test` / `yarn lint` / `tsc` de `app/` (exceto `mobile tsc/lint` e `desktop tsc/lint/ava`);
- nada de `server/`;
- `yarn npm audit` em nenhuma das árvores.

Esse é o maior buraco estrutural da auditoria: o inventário abaixo só será mantido se o CI impedir regressão.

---

## 4. Segurança — `server/`

### 4.1 Caminhos de execução reais

| Pacote | Resolvido | Cadeia | Advisories | Corrigido em | Explorável? |
| --- | --- | --- | --- | --- | --- |
| `express` | **4.18.2** | `inversify-express-utils@6.4.3` (`express@^4.17.1`) | 1 mod (open redirect) | 4.22.3 | **Sim (contexto).** `inversify-express-utils` chama `express.Router()` em runtime (`lib/server.js:59`), então essa cópia monta as rotas. |
| `path-to-regexp` | 0.1.7 | express 4.18.2 | 3 high (ReDoS) | 0.1.13 | **Sim.** Router em produção com padrões de rota do app; entradas de URL do atacante. |
| `body-parser` | 1.20.1 | express 4.18.2 | 2 high (DoS) | ≥1.20.3 | Sim, pelo mesmo router. |
| `qs` | 6.11.0 | express 4.18.2 | 3 (DoS) | ≥6.14 | Sim. |
| `cookie` | 0.4.1 / 0.5.0 | express 4.18.2 | 1 low | ≥0.7 | Não crítico. |
| `send` / `serve-static` | 0.18.0 / 1.15.0 | express 4.18.2 | 1 low cada (template injection → XSS) | ≥0.19 / ≥1.16 | Baixa (resposta estática). |
| `proxy-addr` | 2.0.7 | `express@4.22.3` | **1 critical** (CVE-2026-90711) | 2.0.8 | **Não hoje.** Exige `trust proxy` com subnet IPv4-mapeada em IPv6 (`::ffff:10.0.0.0/8`); `grep -rn "trust proxy"` no server não retorna nada e `app.set(...)` não configura. Continua sendo buraco latente de configuração. |
| `jws` | 3.2.2 | `jsonwebtoken@9.0.0` | 1 high | 3.2.3 | **Não.** A advisory (CVE-2025-65945) exclui explicitamente usuários de `jsonwebtoken` (`jws.verify()` vs `createVerify()`). Além disso, todo `verify` do repo fixa `algorithms: ['HS256']`. |
| `mysql2` | 3.9.7 | `auth` | 3 high, 1 mod (SQL injection com `NO_BACKSLASH_ESCAPES`, downgrade de auth plugin, prototype pollution) | 3.27.0 | **Condicional.** `home-server` força `DB_TYPE: 'sqlite'`; MySQL só em deploy dedicado. Ainda assim é caminho de dados. |
| `fast-xml-parser` | 4.2.5 | `@aws-sdk/client-sns@3.490.0` | **1 critical** + 2 high + 5 | **sai da árvore** com o AWS SDK atual (que usa `@aws-sdk/xml-builder`, não `fast-xml-parser`) | **Condicional** (SNS configurado). |
| `protobufjs` | 7.2.5 | `@opentelemetry/otlp-proto-exporter-base@0.46.0` (+ `otlp-transformer`) | **1 critical** + 5 high + 7 | **7.6.6** — está dentro do range `^7.2.3` do OTel; **não precisa de major nem de bump do OTel** | **Condicional** (exportador OTLP/proto habilitado). |
| `@protobufjs/utf8` | 1.1.0 | `protobufjs` | 1 mod | 1.1.2 | Condicional; sobe junto com o `protobufjs`. |
| `lodash` | 4.17.21 | transitivo de SDKs publicados | 1 high + 1 mod | 4.18.1 | Não (funções vulneráveis não usadas). |
| `dompurify` | 2.4.5 | `@standardnotes/utils@1.17.5` (publicado) | **17** (3 high) | 3.5.2 | **Não.** Nenhum `sanitizeHtmlString`/`dompurify` no código do server. |
| `tar` | 6.1.15 | `sqlite3@5.1.7` (via `prebuild-install`/`node-gyp`) | **1 critical** + 21 high | 7.x | **Install-time**, não runtime. |
| `@babel/traverse` | 7.22.4 | `jest-snapshot` | 1 critical | 7.29 | Dev. |
| `brace-expansion` | 1.1.11 / 2.0.1 | `minimatch` | 10 high | 1.x ≥1.1.21 / 2.x ≥2.1.7 | Build/dev. |
| `@grpc/grpc-js` | 1.9.5 | OTel gRPC | 3 high, 1 mod, 1 low | **≥1.13.6** (o OTel aceita `^1.7.1`, então 1.14.7 cabe) | Condicional (OTel gRPC). |

Resumo: 6 criticals no total, dos quais **nenhum é explorável incondicionalmente**. O trabalho de maior impacto imediato é **deduplicar o Express** — um `yarn up express` no `server/` resolve `express`, `body-parser`, `path-to-regexp`, `qs`, `send`, `serve-static`, `cookie` e `proxy-addr` de uma vez (~13 advisories, incluindo o critical e 5 high).

### 4.2 Banco e migrações (durabilidade)

- `TypeORM 0.3.31` com `migrationsRun` configurável (`packages/*/src/Bootstrap/DataSource.ts`); `home-server` força SQLite e roda migrações no start (`HomeServer.ts:44`, `DB_SQLITE_DATABASE_PATH` em volume Docker).
- `sqlite3@5.1.7` (manter por decisão de produto) — major 6.0.1 disponível, 291 dias, sem advisory.
- `mysql2@3.9.7` — **com advisories de SQL injection**; subir é seguro dentro da 3.x.
- Nenhum `synchronize: true`: o schema evolui por migração versionada. Isso é bom; significa que subir TypeORM/sqlite3 exige **ensaiar migração sobre um banco existente**, não só banco vazio.
- `sncrypto-node` usa `node:crypto` (AES-256-GCM/SHA-256), **não** libsodium — não compartilha a fronteira criptográfica 004 dos clientes.

### 4.3 Build/dev do server

`ts-node`, `jest 29.5.0`, `ts-jest 29.1.0`, `typescript 5.8.3`, `eslint 9.37.0`, `@types/node ^20` (Node 20 chegou ao EOL em **2026-04-30**), `webpack 5.85.0` em `sncrypto-node`, `micromatch`, `terser-webpack-plugin`, `serialize-javascript`, `browserslist`, `ajv`, `flatted`, `picomatch`, `glob`, `js-yaml`, `semver` 5/6/7 transitivos.

---

## 5. Web + pacotes compartilhados

### 5.1 Runtime de UI (bundle)

| Pacote | Atual | Alvo (≥7 dias) | Classe | Nota |
| --- | --- | --- | --- | --- |
| `dompurify` | 2.4.7 | **3.5.2** (8,5 d) | **A2** | Major. `3.5.2` **não exporta `sanitize` nomeado** (testado: `tsc` falha com `TS2614`); trocar para `import DOMPurify from 'dompurify'` + `DOMPurify.sanitize()`, remover `@types/dompurify` (stub) e ajustar o spec (que hoje faz `import * as DOMPurifyLib` e chama `DOMPurifyLib(window)`). Chamadas de produção afetadas: **7** (4 em `ui-services/src/Alert/Functions.ts`, 2 em `WebAlertService.ts`, 1 em `ListItemNotePreviewText.tsx`). |
| `lodash` | 4.17.21 | 4.18.1 | A | Minor; API usada inalterada. |
| `crypto-js` | 4.1.1 | 4.2.0 | A | Declarar em `ui-services` (hoje só em `snjs` devDeps). |
| `semver` | 7.5.x | 7.8.6 | A | ReDoS; `eq`/`gt` iguais. |
| `nanoid` | 4.0.2 | 5.1.16 | **A2** | Major/ESM-only; um único call site (`toastStore.ts`), bundle webpack resolve. |
| `@babel/runtime` | 7.22.6/7.23.8/7.25.6 | 7.29.20 | A | Via `resolutions` (4 descritores hoje). |
| `@ariakit/react` | 0.4.18 | 0.4.44 (36 d) — **0.4.46 tem 2,9 d** | A | Pré-1.0: minor pode quebrar. Peers já aceitam React 19. Testar 5 componentes (`AlertDialog`, `CommandPalette`, `Dropdown`, `ImportModal`, `ItemSelectionDropdown`). |
| `@react-pdf/renderer` | 4.5.1 | 4.9.2 (32 d) | A | Peer 16–19. |
| `dayjs` | 1.11.9 | 1.11.23 | A | Hoje em `devDependencies` e importado por `src/` (3 arquivos). |
| `comlink` | 4.4.1 | 4.4.2 | A | Workers do editor. |
| `unicode-script` | 1.2.0 | 1.3.0 | A | Diff/conflito. |
| `fast-diff` / `ttag` | 1.3.0 / 1.8.12 | iguais | — | Últimas; parados, estáveis. |
| `@simplewebauthn/browser` | 14.2.0 | 14.2.0 | — | Última; em `devDependencies` (3 imports). |
| `qrcode.react` | 3.1.0 | 4.2.0 (747 d) | **B** | v3 tem peer `react ^16||^17||^18` → **bloqueia React 19**. v4 muda props e remove o shim `Types/External/qrcode.react.d.ts`. |
| `@radix-ui/react-slot` | 1.0.2 | 1.5.4 (11 d) — **1.5.6 tem 1,8 d** | **B** | Peer antigo bloqueia React 19; sobe junto `react-compose-refs` e `use-sync-external-store`. |
| `mobx` | 6.10.2 (6.10.0 em outro ponto) | **6.16.1** (não 7) | B | 36 importadores. MobX 7 **não** é necessário para React 19. |
| `mobx-react-lite` | 3.4.3 | **4.1.1** (457 d) | **B** | Peer `react ^16.8||^17||^18` bloqueia 19; 4.1.1 aceita 19 **com MobX 6**. 173 importadores. |
| `react` / `react-dom` | 18.3.1 | 19.3.1 (75 d) | **B** | Código já usa `createRoot`; sem APIs removidas. `@types/react` 19.3.4 (14 d), `@types/react-dom` 19.3.0. |
| `@nanostores/react` / `nanostores` | 0.7.1 / 0.9.3 | 2.0.1 / 1.5.5 | C (opcional) | **Não** bloqueia React 19 (`react >=18`). Salto de duas majors sem necessidade. |
| `@zip.js/zip.js` | 2.7.20 | 2.28.0 (8,6 d) — **2.31.0 tem 0,4 d** | B | Usado por `ui-services` (dynamic import) e `web`; declarado só em devDeps do `web`. Testar export ZIP/backup. |
| `webextension-polyfill` | 0.10.0 | — | **C** | **Nenhum import no repositório** (nem `browser.runtime`, nem `browser.storage`). Remover em vez de subir. |
| `uuid` | 8.3.2 / 9.0.0 | 11.1.1 (243 d) ou 14.0.3 (80 d) | B | 11.1.1 corrige a advisory e mantém CJS; 14 é ESM-only. |
| `reflect-metadata` | 0.1.13 | — | **C** | Em `app/`: **12 manifests, 0 imports**. Remover. No `server/`: 11 manifests **com imports side-effect** — **não remover**. |

### 5.2 Pacotes `@standardnotes/*` publicados (app)

| Pacote | Atual | Última | Classe | Impacto |
| --- | --- | --- | --- | --- |
| `@standardnotes/common` | 1.50.0 | 1.52.4 | **B** | Importado por `encryption` (`KeyParams`, `ProtocolVersion`, `ContentType`); mudanças aqui tocam cripto. Exige teste cruzado web↔desktop↔Android. |
| `@standardnotes/domain-core` | 1.40.0 | 1.41.9 | **B** | Idem (`ContentType`, `Result` em `Operator004`). |
| `@standardnotes/domain-events` | 2.138.1 | 2.141.1 | A | Parado desde 2024. |
| `@standardnotes/settings` | 1.22.0 | 1.23.10 | A | — |
| `@standardnotes/config` | 2.4.3 | 2.4.3 | C | `engines >=14 <17`; só eslint config. Não subir (não há para onde). |
| `@standardnotes/react-native-utils` | 1.0.1 | 1.0.1 | D | Congelado. |
| `@standardnotes/electron-clear-data` | 1.1.1 | 1.1.1 | D | Congelado. |
| Temas (`focus`, `futura`, `midnight`, `solarized`, `titanium`, `autobiography`, `dynamic`) | 1.2.x/1.4.x | iguais | D | Só CSS. |

Observação transversal: quase todos os pacotes publicados declaram `engines: >=16 <17` (ou `>=18 <21`). É cosmético hoje (Yarn avisa, não falha), mas polui installs e denuncia que a linha publicada não acompanha Node 22/24.

### 5.3 Build web

| Pacote | Atual | Alvo (≥7 d) | Classe |
| --- | --- | --- | --- |
| `webpack` | 5.114.4 | 5.114.4 | — |
| `webpack-cli` | 5.1.4 | **7.3.3** (20,8 d) — 8.0.0 tem 3,7 d | B |
| `webpack-dev-server` | 5.2.7 | 6.4.1 | B |
| `ts-loader` | 9.4.4 | **9.6.2** | A (⚠ ver §12) |
| `babel-loader` | 9.1.3 | 9.2.1 (ou 10 só com Babel 8) | B/A |
| `css-loader` | 6.8.1 | 7.1.5 | B |
| `sass-loader` | 13.3.2 | 17.2.0 | B |
| `postcss-loader` | `^7.0.2` → **7.3.3** (não 7.0.2) | 8.2.2 | B |
| `copy-webpack-plugin` | 11.0.0 | 14.0.0 | B |
| `@svgr/webpack` | 6.5.1 | 8.1.0 | B |
| `terser-webpack-plugin` | `^5.3.6` → **5.3.9** (não 5.3.6) | 5.6.1 | A |
| `mini-css-extract-plugin` | 2.7.6 | 2.10.2 | A |
| `html-webpack-plugin` | 5.5.3 | 5.6.8 | A |
| `postcss` | 8.4.27 | 8.5.35 (17,3 d) | A |
| `autoprefixer` | 10.4.14 | 10.7.1 | A |
| `sass` | 1.77.6 | 2.2.0 (2.3.0 tem 7,0 d) | C |
| `tailwindcss` | 3.4.19 | 4.3.5 | **C** |
| `worker-loader` | 3.0.8 | — | C (substituir por `new Worker(new URL(...))`) |
| `file-loader` (desktop) | 6.2.0 | — | C (asset modules) |
| `circular-dependency-plugin` | 5.2.2 | 5.2.2 | C (última, funciona) |

**Piso de navegador:** o `browserslist` do `web` mira **`chrome 80`, `safari 11`, `safari 13`, Firefox/Edge/Safari "last 2"**. Esse é o piso que protege a WebView do Android (o bundle é o mesmo para web, desktop e mobile). **Tailwind 4 exige Safari 16.4+/Chrome 111+** — adotá-lo quebra WebViews antigas (minSdk 28). Qualquer mudança de `browserslist`/`preset-env` deve ser tratada como mudança de compatibilidade de dados, não de build.

### 5.4 Testes e lint

| Pacote | Atual | Alvo (≥7 d) | Classe | Nota |
| --- | --- | --- | --- | --- |
| `jest` / `jest-environment-jsdom` | 29.6.2 | 30.5.2 | B | 14 `jest.config.js` + `common.jest.json`. |
| `ts-jest` | 29.1.1 | 29.4.15 (74 d) | A | Peer `typescript >=4.3 <7` — **trava TS 7**. |
| `@types/jest` | 29.5.3 | 30.0.0 | B | Só com Jest 30. |
| `jsdom` | 20.0.3 | 31.3.0 | C | Exige Node novo; entra por `jest-environment-jsdom`. |
| `nock` | 13.3.2 | 15.0.7 | C | Node ≥22.20; só e2e do `snjs`. |
| `eslint` | 9.39.5 | 10.17.0 | **C** | v10 **remove o formato eslintrc** (confirmado na migration guide) e o repo tem **19 `.eslintrc.js` + `common.eslintrc.js` + `ESLINT_USE_FLAT_CONFIG=false`**. Além disso, `eslint-plugin-react@7.37.5` declara peer `eslint ^3..^9.7` → **bloqueia v10**. |
| `eslint-plugin-react` | 7.37.5 | 7.37.5 | — | Última; é o bloqueio do ESLint 10. |
| `eslint-plugin-react-hooks` | 5.2.0 | 7.1.1 | B | Regras do React Compiler. |
| `eslint-config-prettier` | 8.9.0 | 10.2.0 | B | — |
| `@typescript-eslint/*` | **8.32.1 pinado em `resolutions`** | **8.77.0** (7,3 d) — 8.79.0 tem 0,1 d | A | O pin tem peer `typescript <5.9.0`: **mudar o pin antes de subir TS para 5.9**. |
| `prettier` | 3.10.3 | 3.10.3 | — | Há um `2.8.8` residual na árvore. |
| `lint-staged` | 13.2.3 | 17.7.1 (8,4 d) | B | Engines `>=22.22.1`. |
| `npm-check-updates` | 16.10.17 | 23.1.1 | B | Engines `^22.22.2 || ^24.15 || >=26`. |

### 5.5 TypeScript

| Situação | Classe | Comentário |
| --- | --- | --- |
| `5.8.3` → `5.9.3` | A (após destravar o pin) | `@typescript-eslint` 8.32.1 recusa TS ≥5.9. Subir o pin primeiro. |
| `sncrypto-web` em `5.1.6` | A | Inconsistência pura; é o pacote do bundle criptográfico. |
| `5.9` → `6.x/7.x` | C | `ts-jest` declara `<7`; `ts-loader@10` exige `>=7.1.2` mas o ecossistema não está lá. |

---

## 6. Mobile — React Native e Android

Arquitetura: shell **WebView**. O bundle React do web é copiado para `html/Web.bundle/src/web-src` (`bundle:web`). O React 19 do mobile **não** renderiza a UI — só sustenta o shell. O risco está em RN/Gradle/armazenamento, não em React.

### 6.1 JavaScript

| Pacote | Atual | Alvo (≥7 d) | Classe | Breaking concreto |
| --- | --- | --- | --- | --- |
| `react-native` | 0.78.1 | 0.89.1 (13,4 d) | B | Peer `react ^19.3.0`; exige Gradle 9.4.1, Kotlin 2.3.21, compileSdk 37, NDK 28.2 (template oficial). |
| `react` | 19.0.0 | 19.3.1 | A (após RN) | RN 0.89 pede `^19.3.0`. |
| `@types/react` | 19.1.2 | 19.3.4 | A | — |
| `@react-native/*` (`babel-preset`, `metro-config`, `eslint-config`, `gradle-plugin`) | 0.78.1 | 0.89.1 | B | Sempre juntos. |
| `@react-native-community/cli*` | 15.0.1 | 21.1.2 | B | Autolinking e comandos. |
| `react-native-webview` | 13.13.5 | **17.1.0** (54,9 d) — 17.2.0 tem 5,6 d | B | Revisar `CustomAndroidWebView`, `setAllowFileAccess`, handshake de servidor customizado. |
| `@react-native-async-storage/async-storage` | 2.1.2 | 3.2.1 | B | `AsyncStorage_useNextStorage=true` e `AsyncStorage_kotlinVersion=2.0.21` no `gradle.properties`. Migração de storage = risco de dados. |
| `react-native-mmkv` | 3.2.0 | 4.3.2 | B | v4 exige `react-native-nitro-modules` + New Arch. |
| `react-native-keychain` | fork `standardnotes/...#618c3e1` (10.x) | 11.0.0 (52 d) | B | Fork = sessão armazenada; migrar exige teste de upgrade. |
| `react-native-fingerprint-scanner` | fork `#b55d1c0` | upstream morto (2020) | D | Substituir por `BiometricPrompt`, não atualizar. |
| `react-native-privacy-snapshot` | fork `#653e904` | 1.0.0 (2015) | D | Peer `react ^16`/RN ^0.62; funciona por sorte. |
| `react-native-flag-secure-android` | fork `#cb08e74` | 1.0.3 | C | Fork resolve; subir só se necessário. |
| `react-native-fs` | 2.20.0 | 2.20.0 | C | Última (2022); usado em backup JSON. |
| `react-native-version-info` | 1.1.1 | 1.1.1 | C | Última (2021), trivial. |
| `@types/react-native` | 0.72.3 | — | **C (remover)** | Stub do DefinitelyTyped (deprecado a partir de 0.73.0); hoje puxa `@react-native/virtualized-lists ^0.72.4` contra RN 0.78. |
| `@tsconfig/react-native` | 3.0.2 | 3.0.10 | A | — |
| `react-native-share` | 12.0.9 | 12.3.1 | A | — |
| `react-native-safe-area-context` | 5.5.1 | 5.11.1 | A | — |
| `pod-install` | 0.3.7 | 1.2.1 | C | Só iOS. |
| `babel-jest` | 29.7.0 | 30.x | B | Junto com Jest 30. |

### 6.2 Android nativo

| Item | Atual | RN 0.89.1 | Classe | Comentário |
| --- | --- | --- | --- | --- |
| Gradle wrapper | 8.12 | 9.4.1 | B | JDK 17+ (CI já usa 17). |
| AGP | via `@react-native/gradle-plugin` 0.78 | vem do RN 0.89 | B | AGP 9 remove o DSL legado `compileSdkVersion`/`buildToolsVersion`; **os dois** `android/build.gradle` (bloco `subprojects { afterEvaluate { android { compileSdkVersion ... } } }`) e `android/app/build.gradle` usam esse DSL. |
| Kotlin | 2.0.21 | 2.3.21 | B | `AsyncStorage_kotlinVersion` acompanha. |
| compileSdk/targetSdk | 36 | **37** | B | Exige `platforms;android-37` na máquina e no CI. |
| build-tools | 36.0.0 | **37.0.0** | B | — |
| NDK | 27.1.12297006 | **28.2.13676358** | B | — |
| minSdk | 28 | 24 (template) | D | RN 0.89 aceita 28; manter para alcance. |
| `androidx.appcompat:appcompat` | **1.1.0-rc01** (2019) | — | A | Só parent do tema (`Theme.AppCompat.DayNight.NoActionBar`). 1.8.0 é baixo risco. |
| `com.google.android.gms:play-services-fido` | 20.0.1 | — | B | `Fido2ApiClient` deprecado em favor de Credential Manager (`androidx.credentials`). Paliativo: 21.3.1. |
| `de.undercouch:gradle-download-task` | 5.0.2 como `implementation` | — | C (remover) | É plugin, não dependência de app, e não é usado. |
| `io.github.react-native-community:jsc-android` | `2026004.+` (range dinâmico) | — | C (remover) | `hermesEnabled=true`, branch nunca usado; o range `+` quebra reprodutibilidade. |
| ProGuard/R8 | `enableProguardInReleaseBuilds = true` | — | D | Revalidar regras New Arch após o RN. |

Detalhe de build: `android:bundle` usa `--assets-dest android/app/build/intermediates/res/merged/release/`, caminho de intermediário do AGP que muda entre versões. É ponto provável de quebra no RN 0.89.

---

## 7. Desktop — Electron

| Pacote | Atual | Alvo (≥7 d) | Classe | Comentário |
| --- | --- | --- | --- | --- |
| `electron` | 45.8.2 | 45.8.2 | D | Chromium M156 / Node 24; EOL 2027-04-27. Seguir cadência (44 sai em 2027-03, 43 em 2027-01). |
| `electron-builder` | 26.18.1 (`v26`) | 26.18.1 | D | `latest`=26.18.0; não pular para 27 alpha. |
| `electron-updater` | 6.8.12 (`v26`) | 6.8.12 | D | Acoplado ao builder; feed GitHub. |
| `keytar` | 7.9.0 (repo arquivado, **sem advisory**) | manter | D | Declarado em `packages/desktop/app/package.json` (não-workspace), instalado pelo electron-builder; `asarUnpack: **/*.node`; precisa de `libsecret-1-dev` no CI Linux. O descritor no `yarn.lock` da raiz é resíduo. |
| `electron-log` | 4.4.8 | **5.4.4** (228,9 d) — 5.5.0 tem 0,5 d | B | Major; muda transporte/formato. Afeta `app/index.ts`, `Main/UpdateManager.ts`. |
| `ava` | 5.3.1 | **8.6.0** (29,1 d) — 8.6.1 tem 6,1 d | B | ESM-only; testes usam `ts-node/register/transpile-only`. |
| `rimraf` | 3.0.2 | 6.1.6 (8,2 d) | B | Major (ESM); só scripts `clean:build`. |
| `@types/node` | `18` | **24.19.5** | A/B | Runtime do Electron 45 é Node 24; tipos de Node 18 escondem APIs. |
| `@types/lodash` | 4.14.196 | 4.17.28 | A | Junto com lodash. |
| `compare-versions` | 6.1.0 | 6.1.1 | A | Patch. |
| `fs-extra` | 11.3.1 | 11.4.1 | A | Minor. |
| `ts-node` | 10.9.1 | 10.9.2 | A | Patch. |
| `@electron/notarize` | 3.0.1 | 3.1.2 | A | `scripts/notarizeMac.js`. |
| `dotenv` | 16.6.1 | 18.0.10 | B | Duas majors; só config. |
| `proxyquire` | 2.1.3 | 2.1.3 | C | Última (2019), testes. |
| `node-abi` (resolution) | 4.45.0 | — | D | Necessário para `@electron/rebuild` reconhecer Electron 45. |
| `@electron/remote` | não declarado, **sem imports** | — | — | Confirmado: `grep` em `packages/desktop/app` não encontra uso. |

Observações de durabilidade/segurança do desktop (não são versões, mas a auditoria de dependências toca nelas):

- Não há assinatura de código Windows no `build` (só macOS com `hardenedRuntime` + notarize; Linux sem assinatura). `electron-updater` confia no feed GitHub por HTTPS — integridade de atualização depende só disso.
- `asarUnpack: **/*.node` + keytar: qualquer bump de Electron exige rebuild do módulo nativo e revalidação do keychain (incluindo o backend `basic_text` do Linux, que devolve segredo em texto claro).

---

## 8. Server — stack e durabilidade

| Item | Estado |
| --- | --- |
| Frameworks | Express 4.22.3 (apps) + **4.18.2** (via `inversify-express-utils`), `inversify` 6, `helmet` 8.3.1, `cors` 2.8.5 |
| Auth | `jsonwebtoken` 9.0.0 (HS256 fixo), `bcryptjs` 2.4.3, `otplib` 12.0.1 (pacote em fim de vida: o próprio audit emite aviso "upgrade to v13"), `@simplewebauthn/server` 8.1.1 (1 low: verificação de registro) |
| DB | TypeORM 0.3.31; sqlite3 5.1.7 (home-server); mysql2 3.9.7 (opcional); Redis (`ioredis` 5.x) |
| Observabilidade | OpenTelemetry 0.46/0.37 (muito antigo: protobufjs 7.2.5 critical), `@opentelemetry/exporter-trace-otlp-grpc` (`@grpc/grpc-js` 1.9.5) |
| AWS | `@aws-sdk/*` 3.484–3.490 (fast-xml-parser 4.2.5 critical) |
| Pacotes publicados | `@standardnotes/api 1.26.26` (última 1.26.95), `responses 1.13.27` (1.13.56), `features 1.59.7` (1.61.8), `models 1.46.8` (1.58.2), `utils 1.17.5` (1.17.15), `sncrypto-common 1.13.4` (1.13.8) |
| Workspaces | `common`, `domain-core`, `domain-events*`, `security`, `settings`, `time`, `sncrypto-node` (locais) |
| Scripts | `build` (tsc), `lint`, `test` (jest por pacote), `start` — **nenhum roda no CI** |

Riscos estruturais:

1. **Skew de versões publicadas × workspace**: `@standardnotes/common`/`domain-core`/`security` são workspace, mas `@standardnotes/api` é publicado e arrasta `utils`/`models`/`security` publicados. Conviver com duas cópias de `security` (uma com `jsonwebtoken` 9.0.0) é o que gera advisories "fantasma" que ninguém usa.
2. **Migrações**: versionadas e rodadas no start; upgrade de TypeORM/sqlite3 precisa de ensaio com banco existente.
3. **`@types/node ^20`** com runtime Node 22: tipos escondem APIs de Node 22.

---

## 9. Zona congelada: criptografia e protocolo 004

O README declara E2EE com protocolo 004 (Argon2id + XChaCha20-Poly1305). A compatibilidade é byte-a-byte entre web, desktop e Android (mesmo bundle) e o servidor só armazena ciphertext.

| Item | Estado verificado | Classe | Regra |
| --- | --- | --- | --- |
| `libsodium-wrappers` | **0.7.10 exato** em `snjs` (devDeps) e `sncrypto-web` (deps). Sem advisory. | **D** | Não subir sem vetores de teste (0.9 muda dependência e caminho de tipos). |
| `crypto_pwhash` (Argon2id) | `sncrypto-web/src/crypto.ts:236`, `crypto_pwhash_ALG_DEFAULT` | **D** | Se migrar, fixar `crypto_pwhash_ALG_ARGON2ID13` explicitamente e provar parâmetros idênticos. |
| Parâmetros 004 | `encryption/src/Domain/Algorithm.ts`: 5 iterações, 67.108.864 bytes (64 MiB), 64 bytes de saída, salt seed 256 bits | **D** | Formato de dados, não dependência. |
| `encryption` (operators 001–004) | `Operator004.spec.ts` | **D** | Ampliar com *golden vectors* antes de qualquer bump de libsodium. |
| `uuid` em `sncrypto-web` | `v4` (`utils.ts:3`), não é nonce | B (com teste) | Pode subir; validar bundle cripto. |
| `crypto-js` | só MD5/Base64 do import Evernote | A | Fora do 004. |
| `@standardnotes/common` / `domain-core` | importados por `encryption` (`ProtocolVersion`, `ContentType`, `Result`) | **B** | Qualquer bump exige teste cruzado web↔desktop↔Android e sync com servidor. |
| `sncrypto-common` / `sncrypto-web` | workspace | D | Fonte da verdade; mudanças só com vetores. |
| `@types/libsodium-wrappers` | 0.7.10 (stub) | C | Remover quando subir para 0.9 (que traz tipos). |

Protocolo de segurança para essa zona: gerar um corpus de ciphertext com a versão atual (contas 003 e 004, items, items keys, chaves assimétricas), guardar como fixture, e só aceitar mudança de libsodium/uuid/`@standardnotes/*` se o corpus decifrar e re-cifrar de forma equivalente.

---

## 10. Duplicações e classificação de dependências

1. **React em duas gerações.** `web`, `icons`, `toast` em 18.3.1; `mobile` em 19.0.0 (peer do RN 0.78). `hoistingLimits: workspaces` isola mobile e desktop, mas `@types/react` convive no `tsc` raiz. **Nunca** adicionar `resolutions` global de `react`/`react-dom` — foi a causa de crash no Android no passado.
2. **Três bloqueios reais do React 19** (verificado na árvore instalada): `mobx-react-lite@3.4.3`, `@radix-ui/react-slot@1.0.2` (+ `react-compose-refs@1.0.1`, `use-sync-external-store@1.2.0`), `qrcode.react@3.1.0`. `react-dom@18.3.1` fecha a lista.
3. **Quatro versões de `@babel/runtime`**, três vulneráveis.
4. **Cinco descritores de `ws`** (`^6.2.3`, `^7`, `^7.5.10`, `^8.11.0`, `^8.18.0`), quatro versões resolvidas — todas em dev/build (`jsdom`, `metro`, `react-devtools-core`).
5. **`semver` com 8 versões** (5.7.2, 5.7.3, 6.3.1, 7.5.2, 7.5.4, 7.6.3, 7.7.1, 7.7.4). Só a 7.x do `snjs` está no bundle.
6. **Dependências mal classificadas** (todas confirmadas por grep):
   - `web/package.json` em `devDependencies`, mas importadas por `src/`: `dayjs` (3 arquivos), `qrcode.react` (1), `@simplewebauthn/browser` (3), `mobx` (36), `mobx-react-lite` (173), `@standardnotes/toast` (13), `@zip.js/zip.js` (2 arquivos em `web/src`, via `await import`, + 1 em `ui-services`).
   - `snjs/package.json` em `devDependencies`, mas usadas por código que vai no bundle: `semver` (`lib/Version.ts`) e `crypto-js` (importado de `ui-services`, não do `snjs`).
   - `ui-services` importa `crypto-js/md5` e `@zip.js/zip.js` **sem declarar nenhum dos dois**.
   - `web` declara `minimatch` e `webextension-polyfill` **sem nenhum import**: remover.
   - `reflect-metadata`: 12 manifests em `app/`, 0 imports → remover. Em `server/`, 11 manifests **com** imports side-effect → manter.
   - `@types/react-native`: stub que puxa tipos 0.72 contra RN 0.78 → remover.
7. **Não há `resolutions` de `react`.** Só `node-abi`, `@typescript-eslint/*`.
8. **`engines` divergentes**: 14 dos 20 manifests do app e o root do server dizem `>=22 <23`; os pacotes publicados dizem `>=16 <17`; RN 0.89 aceita `^22.13 || ^24.3 || >=26`; `eslint@10` aceita `>=22.13`; `lint-staged@17` pede `>=22.22.1`; `npm-check-updates@23` pede `^22.22.2 || ^24.15 || >=26`.
9. **Três frentes de major independentes** (Babel 8, ESLint 10, Jest 30) compartilham o mesmo `node_modules`; migrar uma por vez, nunca junto com React 19/RN.
10. **`sncrypto-web` em TS 5.1.6** é a maior assimetria dentro da zona criptográfica.

---

## 11. Matriz consolidada A/B/C/D (corrigida)

**A — atualizar agora, risco controlado**
*A1 (dentro da major, PR pequeno):* `lodash` 4.18.1, `crypto-js` 4.2.0 (+ declarar em `ui-services`), `semver` 7.8.6, `@babel/runtime` 7.29.20, `@ariakit/react` 0.4.44, `@react-pdf/renderer` 4.9.2, `dayjs` 1.11.23, `comlink` 4.4.2, `unicode-script` 1.3.0, `postcss` 8.5.35, `terser-webpack-plugin` 5.6.1, `mini-css-extract-plugin` 2.10.2, `html-webpack-plugin` 5.6.8, `autoprefixer` 10.7.1, `ts-loader` **9.6.2**, `ts-jest` 29.4.15, `@typescript-eslint/*` 8.77.0 (remover pin), `@types/lodash` 4.17.28, `@types/node` 24.19.5 (desktop), `@electron/notarize` 3.1.2, `compare-versions` 6.1.1, `fs-extra` 11.4.1, `ts-node` 10.9.2, `@tsconfig/react-native` 3.0.10, `react-native-share` 12.3.1, `react-native-safe-area-context` 5.11.1, `appcompat` 1.8.0, `@standardnotes/domain-events` 2.141.1, `@standardnotes/settings` 1.23.10, Node 22.24.
*A2 (major de escopo fechado, PR próprio e testado):* `dompurify` 3.5.2, `nanoid` 5.1.16.

**B — atualizar com migração planejada**
`react`/`react-dom` 19.3.1 (+ `@types/react`), `mobx-react-lite` **4.1.1** (MobX **6.16.1**, não 7), `@radix-ui/react-slot` 1.5.4, `qrcode.react` 4.2.0, `uuid` 11.1.1, `@zip.js/zip.js` 2.28.0, `@standardnotes/common` 1.52.4 e `domain-core` 1.41.9 (só com teste de cripto cruzado), `webpack-cli` 7.3.3, `webpack-dev-server` 6.4.1, `css-loader` 7.1.5, `sass-loader` 17.2.0, `postcss-loader` 8.2.2, `copy-webpack-plugin` 14, `@svgr/webpack` 8.1, `babel-loader` 9.2 (10 só com Babel 8), `@pmmmwh/react-refresh-webpack-plugin`/`react-refresh` (junto com React 19), `jest` 30.5.2 (+ `@types/jest` 30, `babel-jest` 30), `eslint-plugin-react-hooks` 7.1.1, `eslint-config-prettier` 10.2.0, `lint-staged` 17.7.1, `npm-check-updates` 23.1.1, `electron-log` 5.4.4, `ava` 8.6.0, `rimraf` 6.1.6, `dotenv` 18.0.10, `@types/node` 24, TypeScript 5.9.3, `react-native` 0.89.1 + `@react-native/*` + CLI 21 + `react-native-webview` 17.1.0 + `async-storage` 3.2.1 + `mmkv` 4.3.2 + `keychain` 11.0.0 + Gradle 9.4.1/AGP 9/Kotlin 2.3.21/SDK 37/NDK 28.2, `play-services-fido` 21.3.1, Node 24 (antes de 2027-04).

**C — não vale a pena agora / remover / bloqueado**
`webextension-polyfill` (remover), `minimatch` do `web` (remover), `reflect-metadata` do `app` (remover), `@types/react-native` (remover), `@types/dompurify` (remover), `gradle-download-task` (remover), `jsc-android` (remover), `worker-loader`/`file-loader` (substituir), `circular-dependency-plugin` (manter), `jsdom` 31, `nock` 15, TypeScript 6/7, ESLint 10 (bloqueado por `eslint-plugin-react` + eslintrc), Tailwind 4 (bloqueado pelo piso Chrome 80/Safari 11), Sass 2 (sem necessidade), Babel 8 (sem necessidade), `@nanostores/react`/`nanostores` (não bloqueiam React 19), `@standardnotes/config`, `react-native-version-info`, `pod-install`, `identity-obj-proxy`, `svg-jest`, `proxyquire`, `ttag`, `fast-diff`, `keytar` (sem versão nova; migração é de tecnologia, não de versão), forks mortos de biometria/privacidade (substituir).

**D — não mexer por segurança/estabilidade**
`libsodium-wrappers` 0.7.10, parâmetros `V004Algorithm`, `encryption/Operator004`, `sncrypto-common`/`sncrypto-web` (fora de teste com vetores), `electron` 45.8.2 (seguir cadência; EOL 2027-04-27), `electron-builder`/`electron-updater` linha `v26` (não ir para 27 alpha), `node-abi` 4.45.0, `compileSdk`/`targetSdk` 36 e NDK 27.1 **enquanto** RN 0.78, `minSdk` 28, `keytar` 7.9.0, `sqlite3` (manter a biblioteca), Yarn 4.19.0, Prettier 3.10.3, `@standardnotes/electron-clear-data`/`react-native-utils`/temas.

---

## 12. Verificação da revisão independente (`/tmp/audit-review-findings.md`)

Ponto a ponto. **Concordo** com a substância de quase tudo; onde discordo, digo o porquê com evidência.

1. **SERVER MISSING — concordo, com correção de números.** `server/` tem **179** advisories reais (204 linhas incluem 25 avisos de depreciação), **6 critical, 85 high**; as 6 critical são `@babel/traverse` (jest), `cross-spawn` (eslint), `fast-xml-parser` (AWS SNS), `protobufjs` (OTel), `proxy-addr` (express), `tar` (sqlite3). **Discordo** do "~166 em prod": é o filtro `--environment production` do Yarn, que inclui `jest-snapshot` e `eslint`; não é caminho de execução. Exploitabilidade eu testei e está na §4.1: `proxy-addr` não explorável (sem `trust proxy`), `jws` não explorável (advisory exclui `jsonwebtoken`), mas o **Express 4.18.2 via `inversify-express-utils` é usado em runtime** (`express.Router()`), então `path-to-regexp` 0.1.7 é alcançável — este é o achado de segurança mais subestimado do server.
2. **ts-loader 10 exige TS ≥ 7.1.2 — concordo, verificado.** `npm view ts-loader@10.0.0 peerDependencies` → `typescript: ">=7.1.2 || >=7.2.0-0"`; `10.0.0` é `latest` (10,4 d). Enquanto o repo estiver em TS 5.8/5.9, o alvo é **9.6.2**.
3. **Categoria A generosa — concordo em parte, com ajustes.**
   - `dompurify` 2→3: **concordo** que tem de ser PR próprio. Confirmei a quebra: compilei um arquivo com `import { sanitize } from 'dompurify'` contra os tipos do 3.5.2 e o `tsc` falha com `TS2614`; `import DOMPurify from 'dompurify'` compila. **Correção**: não são 11 call sites; são **7 de produção** (4+2 em `ui-services/src/Alert`, 1 em `ListItemNotePreviewText.tsx`) — as 11 ocorrências incluem o spec e um `.d.ts` em `dist`.
   - `nanoid` 4→5 e `rimraf` 3→6: **concordo** que são majors; classifiquei `nanoid` como A2 (security, escopo de 1 call site) e `rimraf` como B (tooling).
   - `webextension-polyfill` remove APIs: verdade, mas **irrelevante aqui** — zero imports no repo; o certo é remover, não subir.
   - `@standardnotes/common` e `domain-core` importados por `encryption`: **concordo** (confirmei 20+ imports em `encryption/src`, incluindo `Operator004`); por isso saíram de A e foram para B com teste de cripto cruzado.
   - `@ariakit/react` pré-1.0: **concordo**; e acrescento que **0.4.46 tem 2,9 dias** — a última versão elegível pela regra de 7 dias é **0.4.44**.
4. **Duas cópias antigas de `@babel/runtime` — discordo do número.** São **três** vulneráveis (7.22.6, 7.23.8, 7.25.6) mais uma segura (7.29.7). O ponto (atualizar todas) está certo.
5. **React 19 não precisa de MobX 7 — concordo, e confirmei por varredura.** `mobx-react-lite@4.1.1` → `{mobx: ^6.9.0, react: ^16.8||^17||^18||^19}`. Varri a árvore instalada e os únicos peers que rejeitam 19 são `mobx-react-lite@3`, `@radix-ui/react-slot@1.0.2` (+ `react-compose-refs`), `qrcode.react@3` e `use-sync-external-store` transitivo. `@ariakit/react` e `@react-pdf/renderer` já aceitam. **Nunca** `resolutions` global de React: concordo.
6. **Fase 4 monolítica — concordo.** WebView, AsyncStorage, MMKV e Keychain têm riscos de dados diferentes e devem ser PRs separados, com teste de upgrade sobre dados existentes. **Concordo** que o keychain do desktop também é risco de dados (sessão/token), e acrescento o **banco do servidor** (TypeORM/sqlite3) como terceira zona de dados.
7. **keytar → safeStorage: concordo com o protocolo.** Mantenho `keytar` agora (arquivado, sem advisory, verificado). A migração futura precisa: ler com keytar, gravar cópia em safeStorage de forma atômica, reler para verificar, só então apagar a antiga; logout limpa as duas; recusar backend Linux `basic_text` que substituiria o keychain em silêncio; manter keytar por várias releases. Acrescento o detalhe que a revisão não tinha: **keytar não está no `package.json` do workspace desktop** e sim em `packages/desktop/app/package.json`, instalado pelo electron-builder — a migração tem de mexer nesse caminho e no `asarUnpack`.
8. **Node 22 / CI — concordo, com duas correções.** EOL do Node 22 é **2027-04-30** (confirmado no endoflife.date) e falta no plano anterior. Os jobs de build são **4** (`desktop-linux`, `desktop-windows`, `desktop-macos`, `android`) + `release` — não 3. E **discordo** do "Node 24 quebra `npm-check-updates@16`/`lint-staged@13`": `ncu@16.10.17` declara `engines.node >=14.14` e `lint-staged@13.2.3` declara `^14.13.1 || >=16.0.0`; nada bloqueia Node 24. O que bloqueia Node 24 hoje é só o `engines` do próprio repo (`>=22 <23`). Subir para 22.24.0 já, como dito.
9. **Yarn — concordo em cheio.** `checksumBehavior` válido é `throw`/`update`/`ignore`/`reset` (verificado no fonte do Yarn 4.19 embutido); **não existe `strict`**. `npmMinimalAgeGate` já está nos dois `.yarnrc.yml` com `0` — é subir para `10080`, não adicionar. E a regra de 7 dias **viola** várias recomendações: medi as idades e confirmei `@typescript-eslint` 8.79.0 (0,1 d), `electron-log` 5.5.0 (0,5 d), `webpack-cli` 8.0.0 (3,7 d), `mobx` 7.1.9 (2,6 d), `sass` 2.3.0 (7,0 d), `ava` 8.6.1 (6,1 d). **Acrescento quatro que a revisão não listou**: `@ariakit/react` 0.4.46 (2,9 d), `@radix-ui/react-slot` 1.5.6 (1,8 d), `ts-jest` 29.4.16 (2,6 d), `@zip.js/zip.js` 2.31.0 (0,4 d).
10. **ESLint 10 / TS 5.9 / babel-loader — concordo, verificado.** `eslint-plugin-react@7.37.5` declara peer `eslint ^3..^9.7` (bloqueia 10) e a migration guide do ESLint 10 diz que "old config format no longer supported" (mata os 19 `.eslintrc.js`). `@typescript-eslint@8.32.1` declara `typescript >=4.8.4 <5.9.0` — subir TS para 5.9 antes de trocar o pin quebra o lint. `babel-loader@10.1.1` declara `@babel/core ^7.12.0 || ^8.0.0-beta.1` — **funciona com Babel 7**; o "peer ^8" do relatório anterior estava errado.
11. **Erros menores — concordo com quase todos.** `postcss-loader` resolve **7.3.3** (declarado `^7.0.2`) e `terser-webpack-plugin` resolve **5.3.9** (declarado `^5.3.6`) — o relatório anterior citou as faixas declaradas como se fossem resolvidas. `nanoid` latest é **6.0.2** (5.1.16 continua sendo o alvo seguro). `minimatch@5.1.6` tem **3 high** (confirmado). `ws` tem **5 descritores / 4 versões**. Lock: **2.595 descritores, 1.774 nomes, 491 nomes com múltiplas versões** (o "~489" está próximo; o método é parse de `resolution`). App: **287 advisories reais, 10 critical, 154 high**. **Discordo de dois detalhes**: (a) `reflect-metadata` está em **12** manifests no app (não 13) e com **0 imports**; mas em `server/` está em **11** manifests **com imports side-effect** (`import 'reflect-metadata'` nos `bin/*.ts`) — remover de lá quebra o server; (b) `minimatch` no `web` é dependência **sem uso** — o certo é remover, não subir.
12. **devDeps importados por src — concordo que é baixa prioridade**, com uma ressalva: em `snjs` o caso é pior que no `web`, porque `semver` e `crypto-js` são usados por código que vai ao bundle do cliente. Mantenho a limpeza fora do PR de segurança e declaro `crypto-js`/`@zip.js/zip.js` em `ui-services` (como dito).

---

## 13. Apêndice

### 13.1 Como reproduzir (somente leitura)

```bash
# App
cd app
node .yarn/releases/yarn-4.19.0.cjs npm audit --all --recursive --json > /tmp/app-audit.json
# Server
cd server
node .yarn/releases/yarn-4.19.0.cjs npm audit --all --recursive --json > /tmp/server-audit.json
# Filtrar avisos de depreciação (URL vazia) e contar
node -e 'const fs=require("fs");const L=fs.readFileSync("/tmp/app-audit.json","utf8").trim().split("\n").map(JSON.parse).filter(l=>l.children.URL);console.log(L.length);'

# Idades de publicação (regra de 7 dias)
npm view <pkg> time --json | tail

# Android/RN de referência
npm view react-native@0.89.1 peerDependencies engines --json
curl -s https://unpkg.com/@react-native-community/template@0.89.1/template/android/build.gradle
curl -s https://unpkg.com/@react-native-community/template@0.89.1/template/android/gradle/wrapper/gradle-wrapper.properties
```

### 13.2 Onde cada advisory aparece (`app/`, por módulo)

| Módulo | Advisories | Versões | Onde roda |
| --- | --- | --- | --- |
| `node-forge` | 33 | 1.3.1 | build (electron-builder) |
| `tar` | 32 | 6.1.15, 7.5.7 | build/install |
| `dompurify` | 23 | 2.4.7 | **bundle** |
| `brace-expansion` | 16 | 1.1.11, 2.0.1 | build |
| `@xmldom/xmldom` | 15 | 0.8.10 | build |
| `minimatch` | 14 | 3.1.2, 5.1.6, 9.0.3, 9.0.5, 10.1.2, 10.2.6 | build |
| `js-yaml` | 10 | 3.14.1, 4.1.0 | build |
| `websocket-driver` | 10 | 0.7.4 | dev-server |
| `ws` | 9 | 6.2.3, 7.5.9, 7.5.10, 8.13.0 | dev/test |
| `devalue` | 8 | 5.8.2 | build |
| `fast-xml-parser` | 8 | 4.5.0 | RN CLI |
| `nanoid` | 8 | 3.3.6, 4.0.2 | **bundle** (toast) + build (postcss) |
| `joi` | 6 | 17.9.2 | build (ttag-cli) |
| `domutils`, `postcss`, `svgo`, `serialize-javascript`, `picomatch`, `cross-spawn` | 4–5 cada | — | build |
| `css-what`, `follow-redirects`, `qs`, `glob`, `immutable` | 3 cada | — | build |
| `semver`, `lodash`, `browserslist`, `ip`, `tmp`, `form-data`, `shell-quote` | 2–3 cada | — | misto |
| `@babel/traverse`, `proxy-addr`, `crypto-js` | 1 cada (critical) | — | build / dev-server / **bundle** |

### 13.3 Onde cada advisory aparece (`server/`, por módulo)

| Módulo | Advisories | Versões | Caminho |
| --- | --- | --- | --- |
| `tar` | 26 | 6.1.15 | install (sqlite3) |
| `dompurify` | 17 | 2.4.5 | transitivo não usado |
| `protobufjs` | 12 | 7.2.5 | OTel proto (condicional) |
| `brace-expansion` | 11 | 1.1.11, 2.0.1 | build |
| `minimatch` | 11 | 3.1.2, 5.1.6, 9.0.5 | build |
| `js-yaml` | 10 | 3.14.1, 4.1.0 | build |
| `fast-xml-parser` | 8 | 4.2.5 | AWS SNS (condicional) |
| `semver` | 6 | 5.7.1–7.7.3 | misto |
| `@grpc/grpc-js` | 5 | 1.9.5 | OTel gRPC (condicional) |
| `mysql2` | 4 | 3.9.7 | **runtime (mysql)** |
| `qs`, `path-to-regexp` | 3–4 | 6.11.0 / 0.1.7 | **runtime (router)** |
| `body-parser`, `express`, `path-to-regexp` | 1–3 | 1.20.1 / 4.18.2 | **runtime (router)** |
| `lodash`, `picomatch`, `flatted`, `browserslist` | 2 cada | — | misto |
| `proxy-addr`, `@babel/traverse`, `tar` | 1 critical cada | — | runtime latente / dev / install |

### 13.4 Discrepâncias com a auditoria anterior (resumo)

| Afirmação anterior | Verificação |
| --- | --- |
| "319 ocorrências / 281 advisory IDs" em `app/` | 321 linhas, **287 advisories reais**, 34 avisos de depreciação contados por engano |
| `postcss-loader` 7.0.2 / `terser` 5.3.6 | resolvidos **7.3.3** e **5.3.9** |
| `ts-loader` 10.0.0 como alvo em TS 5 | exige TS ≥7.1.2; alvo é 9.6.2 |
| React 19 exige `mobx` 7 + `mobx-react-lite` 5 | exige `mobx-react-lite` **4.1.1** e MobX **6.16.1** |
| `@nanostores/react`/`nanostores` bloqueiam React 19 | não bloqueiam (`react >=18`) |
| `checksumBehavior: strict` | valor inválido; correto é `throw` |
| "3 jobs de CI" | **4** jobs de build + `release` |
| "Node 24 quebra ncu 16 / lint-staged 13" | sem suporte nos `engines` |
| "`reflect-metadata` sem imports, remover" | verdade no `app/`; **falso no `server/`** (imports side-effect) |
| "`webextension-polyfill` atualizar" | **sem imports**; remover |
| "`minimatch` (web) subir" | dependência direta **sem uso**; remover |
| "`uuid` é código no bundle e a major 14 é ESM-only" | correto, mas 11.1.1 corrige sem ESM |
| "só cripto e RN afetam dados" | também **keychain do desktop** e **banco do servidor** |
| "nenhuma recomendação exige mudança de formato" | TypeORM/sqlite3 e RN storage exigem ensaio de migração |

### 13.5 Notas finais

- Este relatório não altera `package.json`, `yarn.lock`, Gradle, CI, Docker ou `node_modules`. Está untracked, como `UPGRADE_PLAN.md`, `CLEANUP_PLAN.md`, `ELECTRON_PLAN.md` e `MOBILE_PLAN.md`.
- Os números do audit mudam com o tempo (advisory nova entra, outra é retirada). Reexecute os dois comandos antes de cada release.
- O plano executável, com PRs pequenos e critérios de teste por plataforma, está em `UPGRADE_PLAN.md`.
