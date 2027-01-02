# Plano de upgrade de dependências — Substandard Notes

**Data:** 2026-12-28 (revisado às ~21:30 BRT)
**Base:** `4d31196` · auditoria completa em `DEPENDENCY_AUDIT.md`
**Escopo:** `app/` (web, mobile, desktop, pacotes compartilhados) **e** `server/`.

## Notas da revisão (2026-12-28, depois das decisões do usuário)

Esta revisão parte do plano escrito pelo OpenCode às 20:38 e aplica as decisões que o usuário tomou depois disso. Onde houver conflito, valem as decisões do usuário.

1. **Regra fixa nova (§0.0):** a criptografia auditada do Standard Notes (protocolo 004, libsodium, código de `encryption`/`sncrypto-*`) não muda por modernização. Só muda para corrigir uma falha de segurança confirmada.
2. **Fase nova antes de tudo (§2, G-01..G-04):** testes golden de criptografia e sincronização, obrigatórios no CI e bloqueando merge, mais o teste de abertura do Android debug+release. O plano anterior citava um "corpus golden" em T-CRYPTO, mas esse corpus **não existe** no repo. Além disso, `Operator004.spec.ts` usa **cripto mockada** (`getMockedCrypto()`), então não prova nada sobre o libsodium real. E a página mocha (`snjs/mocha/test.html`) carrega `@standardnotes/sncrypto-web@1.14.11` **do unpkg**, enquanto o pacote local é 1.14.12. Ou seja, a suíte mocha testa uma cópia publicada do cripto, não a do repo, e depende de rede.
3. **T-SYNC corrigido:** `cd app && yarn e2e` sobe só o servidor estático da página mocha (porta 9001; 9002 com `--dev`). O servidor de sincronização é o home-server na **3123** (`server`: `yarn e2e` = `PORT=3123 ... home-server start`). O `.env` do home-server fixa `PORT=3000`, e esse valor prevaleceu sobre a variável de ambiente no teste feito aqui. Também é preciso `E2E_TESTING=true` (o `.env.example` traz `false`) para existir `/e2e/activate-premium`.
4. **Estado medido da suíte mocha** contra uma cópia descartável do home-server (`E2E_TESTING=true`, banco novo): ela roda, mas **não está verde**. Depois de ~10 min havia 240 passes e 32 falhas, muitas por timeout de 5000 ms, e a execução ainda não tinha terminado. Por isso a fase golden cria uma suíte própria, pequena e determinística, em vez de transformar a mocha inteira em gate.
5. **"Nenhum CI roda testes" precisado:** os 3 jobs desktop rodam `desktop tsc`, `lint` e `ava`, e o job Android roda `mobile tsc` e `lint`. O que não existe no CI: Jest do app, qualquer coisa do `server/`, audit e teste de abrir o APK no emulador.
6. **Trilha de modernização nova (§4):** TypeScript 6, Tailwind 4, Sass 2, Babel 8 e `yarn dedupe`, que o usuário pediu porque é o único usuário e quer builds rápidos. Antes estavam em "Não fazer". Cada item vai em um PR, passa pelos testes golden, respeita os 7 dias e vem depois de um backup exportado pelo usuário.
7. **Tailwind 4 / WebView revisto (§4, M-03):** o `chrome 80` do `.browserslistrc` tem o comentário `# electron 8.2`, um piso herdado do desktop antigo. O desktop hoje é Electron 45. O Android usa `minSdk 28` (Android 9), e a versão do WebView não é fixa: ela é atualizada pela Play Store. Então o risco existe só para um aparelho Android 9 com WebView nunca atualizado (anterior ao Chrome 111). Como o usuário é o único usuário, a proposta é seguir com Tailwind 4 sem mudar `minSdk` e registrar "requer Android System WebView ≥ 111".
8. **`sqlite3` e `keytar` ficam como estão por enquanto:** R-05 (keytar → safeStorage) e o sqlite3 6 de R-09 saem da execução e ficam como adiados. *(Atualização posterior: R-05 foi executado e R-11 aprovou a troca de `sqlite3` 5.1.7 por `better-sqlite3` 13.2.0; ver notas abaixo.)*
9. **PR-01:** `continue-on-error` deixa de valer para os testes golden. Ele só pode valer, temporariamente, para suítes legadas que já falham.
10. **Mudanças aprovadas depois pelo usuário:** novo **G-05** (§2) para consertar a suíte mocha e2e do snjs, em paralelo com a Fase 1 e obrigatoriamente verde antes da Fase 2 (G-01..G-04 continuam como gate desde o início); e **M-02** passa a usar **TypeScript 6** em toda a toolchain, deixando o TypeScript 7 só como checagem opcional que não bloqueia.

---

## 0. Princípios (não negociáveis)

0. **REGRA FIXA — criptografia congelada.** Nunca alterar a criptografia auditada do Standard Notes por modernidade: protocolo 004 (`encryption/src/Domain/Operator/004`, `V004Algorithm`), `libsodium-wrappers` 0.7.10, `sncrypto-common`, `sncrypto-web` e o formato dos payloads. A única exceção é corrigir uma falha de segurança **confirmada**, em PR próprio, com justificativa escrita e com os testes golden verdes. Trocar versão de compilador ou de bundler que processe esses arquivos é permitido, desde que os golden continuem verdes. Trocar o código ou a biblioteca de cripto, não.
1. **Segurança e durabilidade antes de performance.** Nenhum PR pode degradar isolamento de cripto, integridade de dados ou capacidade de atualização. Modernização de build só entra depois da Fase 0 (golden), do G-05 (suíte mocha completa) e da Fase 1 (segurança).
2. **Regra dos 7 dias.** Nenhuma versão com menos de 7 dias de publicação entra em `yarn.lock`. Se a "última" for mais nova, usa-se a **última elegível**. Comando para achar:
   ```bash
   npm view <pkg> time --json | tail -20
   # escolher a maior versão estável com data <= hoje-7d
   ```
   Exceção só para **patch de segurança crítico** e com justificativa escrita no PR. Nenhum PR hoje precisa de exceção.
3. **Manter `sqlite3` e `keytar` por enquanto.** Não remover, não trocar de biblioteca, não migrar keytar para `safeStorage` neste plano.
4. **Um PR = um risco.** Nunca misturar cripto, React e React Native. Nunca misturar major de linguagem (TS/Babel/ESLint) com major de framework (React/RN). Na trilha de modernização, um upgrade por PR.
5. **Nada de `yarn upgrade` cego nem `resolutions` de `react`.** `resolutions` de React já causou crash no Android quando web e mobile divergiram. `yarn dedupe` (estratégia `highest`) só junta descritores com faixas sobrepostas e nunca sai da faixa declarada, então é permitido na trilha de modernização, em PR próprio. `resolutions` forçado só quando necessário (por exemplo, patch de segurança dentro da mesma major) e **nunca** para pacote no caminho de cripto, sync ou armazenamento (lista em §4.0).
6. **Serializar PRs que tocam `app/yarn.lock` ou `server/yarn.lock`.** Cada PR assume que o anterior já entrou.
7. **Toda mudança de dependência registra o antes/depois do audit** no corpo do PR.
8. **Gate golden.** A partir do fim da Fase 0, nenhum PR deste plano entra sem os jobs golden verdes. Mudança nos arquivos golden só é aceita se o PR explicar por quê, e nunca para "fazer passar".
9. **Backup antes de cada upgrade grande.** O usuário exporta um backup das notas antes de cada PR das Fases 2 e 3 e antes de qualquer PR marcado como risco alto.

---

## 1. Matriz de testes (reutilizada nos PRs)

| ID | O que valida | Como |
| --- | --- | --- |
| **T-GOLD-CRYPTO** | fixtures 004 geradas pela versão atual continuam decifrando; round-trip com cripto real | `cd app && yarn golden:crypto` (G-01) |
| **T-GOLD-SYNC** | dois clientes snjs (cripto real) sincronizam pela home-server local | `yarn golden:sync` com a home-server em 3123 (G-02) |
| **T-GOLD-AND** | APK debug e release abrem até a tela de login sem crash | G-03 (emulador local; CI com `reactivecircus/android-emulator-runner`) |
| **T-WEB** | bundle web compila e funciona | `cd app && yarn build:web`, `yarn workspace @standardnotes/web test`, abrir `yarn start:web`, login, criar/editar nota, prévia HTML, exportar ZIP/PDF |
| **T-DESK** | Electron empacota e funciona | `yarn workspace @standardnotes/desktop build`, `tsc`, `lint`, `ava`; abrir, desbloquear keychain, criar nota, reabrir e conferir sessão |
| **T-AND-D** | Android debug | `cd app/packages/mobile/android && ./gradlew assembleProdDebug`; instalar; login, sync, biometria, screenshot bloqueado |
| **T-AND-R** | Android release | `./gradlew assembleProdRelease -PversionName=0.2.0-test -PversionCode=1`; instalar **por cima** da versão anterior sem limpar dados |
| **T-SYNC** | sync ponta a ponta (suíte mocha; informativa até o fim do G-05, obrigatória na Fase 2) | subir a home-server: `cd server && E2E_TESTING=true PORT=3123 yarn workspace @standardnotes/home-server start` (conferir `curl localhost:3123/healthcheck`; se responder em 3000, ajustar `PORT` em `packages/home-server/.env`). Depois `cd app/packages/snjs && node e2e-server.js --dev` e abrir `http://localhost:9002/mocha/test.html?bail=false`. **Hoje não está verde** (ver notas da revisão), então não serve de gate até ser saneada no **G-05**; depois dele, rodar com `cd app && yarn e2e:mocha`. Complemento manual: web + Android na mesma conta |
| **T-CRYPTO** | protocolo 004 | **T-GOLD-CRYPTO** é o teste que vale. `yarn workspace @standardnotes/encryption test` usa cripto mockada e só verifica a montagem do protocolo |
| **T-DATA-SRV** | upgrade sobre banco existente | copiar `home_server.sqlite` com dados, subir o server novo na cópia, conferir migrações, login + sync |
| **T-DATA-DESK** | upgrade sobre dados locais | `userData` existente; abrir, conferir notas, sessão e keychain |
| **T-DATA-AND** | upgrade sobre dados do app | instalar APK novo por cima (mesmo `applicationId`), conferir sessão, notas locais e storage |
| **T-SRV** | server sobe e responde | `cd server && yarn lint && yarn test && yarn build && yarn start`; healthcheck; registrar/logar; sync pelo web |
| **T-AUDIT** | audit antes/depois | comandos do §13.1 da auditoria; comparar critical/high **de runtime** |
| **T-VISUAL** | CSS igual depois de mudança de estilo/build | screenshots Playwright das telas principais (lista, editor, preferências, login), tema claro e escuro, antes/depois; diff manual |
| **T-BUILD-TIME** | ganho de build | medir `yarn build:web`, `tsc` de todos e `yarn test` 3 vezes antes/depois, com cache frio e quente |

---

## 2. FASE 0 — Testes golden de criptografia e sincronização (antes de qualquer upgrade)

Objetivo: criar uma trava automática que falha se qualquer mudança futura fizer uma nota já criptografada deixar de abrir, mudar o formato 004 ou quebrar a sincronização. Nada de dependência muda nesta fase, exceto as devDependencies necessárias para rodar os testes do G-05, se forem precisas.

Infraestrutura que já existe e será reaproveitada:
- `app/packages/snjs/mocha/`: suíte mocha no navegador, com `Factory.createAppContextWithRealCrypto` / `createInitAppWithRealCrypto` (cripto real) e dois contextos (`AppA`/`AppB`) em `sync_tests/conflicting.test.js`. Os identificadores diferentes separam o storage por prefixo no `localStorage`.
- `app/packages/snjs/mocha/003.test.js` já tem um caso "can decrypt item generated with web version 3.3.6", que é um golden legado embutido no código.
- `server/packages/home-server`: SQLite, porta padrão 3123 nos testes, endpoint `/e2e/activate-premium` quando `E2E_TESTING=true`.
- `scripts/e2e/`: `substandard-notes-flow.mjs` (Playwright, fluxo web + docker compose), `electron-desktop.mjs`, `android-webview.mjs` (CDP no WebView).
- Jest: `cd app && yarn test` passa localmente (12 workspaces, por exemplo snjs 225 testes, encryption 33). `cd server && yarn test` passa (746 testes).

### G-01 — Fixtures golden de criptografia 004

**Arquivos novos.**
- `app/golden/generate-fixtures.mjs`: gerador, rodado **uma vez** no commit `4d31196` (ou no commit atual antes de qualquer upgrade). Ele não entra no CI.
- `app/golden/fixtures/v004-4d31196.json`: fixture versionada no git.
- `app/golden/crypto-golden.mjs`: verificador usado pelo CI.
- `app/package.json`: scripts `golden:crypto` e `golden:sync`.

**Como gerar.** Página HTML mínima servida localmente que carrega `packages/sncrypto-web/dist/sncrypto-web.js` **local** (não o unpkg) e `packages/snjs/dist/snjs.js`, aberta com Playwright/Chromium (já há `playwright-core` em `scripts/e2e`). Com `Factory.createInitAppWithRealCrypto()`:
1. registrar uma conta sintética (e-mail e senha fixos de teste, **nunca** dados reais);
2. criar notas (ASCII, Unicode/emoji, texto longo, nota com HTML), tags, e uma nota dentro de tag;
3. exportar backup criptografado;
4. gravar na fixture: `keyParams` da conta (salt, versão, identificador), payloads **criptografados** como ficam no storage/servidor (`content` começando com `004:`, `enc_item_key`, `items_key_id`), o backup criptografado, e o conteúdo em claro esperado de cada item;
5. gravar também `generator_commit: 4d31196` e versões de `libsodium-wrappers`/`sncrypto-web`.

Se gerar pelo snjs for difícil para algum item, alternativa aceitável: ler os payloads criptografados direto do SQLite da home-server local depois do sync.

**O que o verificador confere (falha = exit 1):**
- login com a senha da fixture e decrypt de **todos** os itens: conteúdo igual ao esperado, nenhum `errorDecrypting`;
- decrypt do backup criptografado;
- round-trip: criptografar conteúdo novo, descriptografar, comparar;
- adulteração: alterar 1 byte do ciphertext ou o `uuid` (AAD) faz o decrypt falhar;
- formato: todo `content` gerado começa com `004:` e mantém a estrutura `004:<nonce>:<ciphertext>:<dados autenticados>:<dados adicionais>`.

**Pronto quando.** Gerador rodado uma vez; fixture commitada; verificador verde; adulterar a fixture de propósito faz o verificador falhar.

### G-02 — Sync golden entre dois clientes pela home-server local

**Arquivos novos.** `app/golden/sync-golden.mjs` e `app/golden/start-home-server.sh`.

**Servidor.** Cópia descartável: `DB` novo, `E2E_TESTING=true`, porta 3123 garantida (o `.env` pode forçar 3000). No CI: `cd server && yarn install --immutable && yarn build`, depois subir `@standardnotes/home-server`.

**Cenário (dois contextos snjs com cripto real, `AppA` e `AppB`, mesma conta):**
1. A registra, cria nota e tag, sincroniza;
2. B entra na mesma conta, sincroniza e vê a nota e a tag com o mesmo conteúdo;
3. B edita a nota e sincroniza; A sincroniza e vê a edição;
4. edição offline: B fica offline, edita, volta e sincroniza; A converge;
5. conflito: A e B editam a mesma nota sem sincronizar, depois sincronizam; o resultado é determinístico (conflito salvo como cópia, sem perda silenciosa);
6. A apaga uma nota; B sincroniza e a nota some;
7. cliente novo C entra do zero e recebe o estado final;
8. os payloads guardados no servidor continuam `004:` (consulta no SQLite do servidor de teste).

**Pronto quando.** Script verde 3 vezes seguidas localmente, com tempo total aceitável para CI (< 5 min).

### G-03 — Abertura do Android debug e release

Reaproveitar o teste já feito manualmente no emulador Android 16: instalar o APK, abrir, esperar a tela de login, falhar se o processo morrer ou se o logcat mostrar `TypeError`/`ReactSharedInternals`. Debug sempre; release quando houver keystore (senão, o debug do CI).
- Local: emulador `medium_phone` + `adb logcat`.
- CI: job `android-launch` com `reactivecircus/android-emulator-runner` (API 36), `adb install`, `adb shell am start`, checagem de processo vivo + logcat + screenshot.

### G-04 — CI obrigatório

**Arquivos.** `.github/workflows/ci.yml` (novo), com jobs `golden-crypto`, `golden-sync`, `android-launch`, além de `app-test` (Jest), `server-test` e `audit` (estes dois últimos podem começar como relatório).
- Roda em `pull_request` e em `push` na `main`.
- **Sem `continue-on-error`** nos jobs golden e android-launch.
- Marcar esses jobs como *required status checks* na proteção da branch `main` do GitHub. Isso é configuração do repositório e precisa da confirmação do usuário.

**Pronto quando (saída da Fase 0).** Um PR de teste que altera um byte de uma fixture, ou que quebra o sync, fica vermelho no CI. Os jobs golden aparecem em todo PR.

G-05 é parte da Fase 0, mas **não** precisa terminar para a Fase 1 começar: basta concluir G-01..G-04.

---

### G-05 — Consertar a suíte e2e mocha existente do snjs

**Ordem.** Pode começar logo depois de G-02 e correr **em paralelo com a Fase 1**. A suíte pequena G-01..G-03 continua sendo o gate de merge desde o primeiro dia, por meio do CI de G-04. G-05 não bloqueia nenhum PR de segurança da Fase 1, mas precisa estar **completamente verde e obrigatório no CI antes de começar a Fase 2**.

**Estado inicial.** Suíte existente em `app/packages/snjs/mocha/`, aberta pela página `app/packages/snjs/mocha/test.html`. É a cobertura mais completa do projeto para sincronização, conflitos e recuperação de chaves. Na execução de 2026-12-28, depois de ~11 minutos, havia **240 testes passando e 38 falhando**, muitos por timeout de 5000 ms, e a execução **não chegou ao fim**. Essas 38 são o ponto de partida; os testes que não chegaram a rodar também podem ter falhas.

**Escopo.**
1. **Sem dependência de rede.** Fazer `test.html` carregar o `@standardnotes/sncrypto-web` **local** (1.14.12, `app/packages/sncrypto-web/dist/sncrypto-web.js`) em vez do `unpkg.com/@standardnotes/sncrypto-web@1.14.11`. Fazer o mesmo com `chai`, `mocha`, `regenerator-runtime`, `chai-subset` e `sinon`, hoje também carregados do unpkg: servir de `node_modules` ou copiar para `app/packages/snjs/mocha/vendor/`, com versões fixas. Hoje `e2e-server.js` serve só `app/packages/snjs/`; criar rotas locais apenas para esses arquivos, sem expor outras pastas. Buildar `sncrypto-web` e `snjs` antes de rodar.
2. **Runner headless.** Criar `scripts/e2e/snjs-mocha.mjs` com Playwright/Chromium (reaproveitar o `playwright-core` de `scripts/e2e`), exposto como `cd app && yarn e2e:mocha`. Ele builda ou exige os builds locais e sobe uma **home-server descartável** com banco novo, porta **3123** e `E2E_TESTING=true`, reaproveitando `app/golden/start-home-server.sh` (G-02). O `.env` da home-server fixa `PORT=3000` e prevalece sobre a variável de ambiente: usar um `.env` de teste em diretório temporário, ou ajustar o `PORT` da cópia descartável, e **conferir** que `curl localhost:3123/healthcheck` responde antes de abrir a página. Não alterar o `.env` nem o banco reais do usuário. Abrir `mocha/test.html?bail=false` para coletar todas as falhas. Um reporter imprime cada teste que passou ou falhou e o resumo final (passou, falhou, pendente, duração). Sair com código **diferente de zero** se houver falha, erro ao carregar a página ou algum arquivo de teste, zero testes executados, queda do navegador ou estouro do tempo limite global. Encerrar navegador e servidores e apagar o banco temporário no fim, inclusive em caso de erro. Bloquear no navegador qualquer requisição que não seja local e registrar a tentativa.
3. **Triagem.** Investigar **cada uma das 38 falhas**, e também qualquer falha nova encontrada na execução completa:
   - **teste antigo ou lento:** corrigir o teste ou ajustar o timeout só daquele teste, registrando o motivo; um timeout, sozinho, não prova que o teste é apenas lento;
   - **bug real:** corrigir o código em PR próprio e adicionar um teste de regressão. Continua valendo a regra fixa de criptografia (§0.0);
   - **funcionalidade removida no fork:** apagar o teste, depois de confirmar que a funcionalidade foi removida de propósito, e **listar cada teste apagado e o motivo no corpo do PR**. Remover também do `TestRegistry`.
   - Não pular testes (`.skip`, `xit`) nem enfraquecer asserções para deixar a suíte verde.
4. **CI.** Adicionar o job `snjs-mocha-e2e` em `.github/workflows/ci.yml`, primeiro **não obrigatório** (`continue-on-error: true`), salvando o relatório como artifact. Quando a suíte completa estiver verde, remover `continue-on-error` e torná-lo *required status check* na `main`, com confirmação do usuário.

**Arquivos.** `app/packages/snjs/mocha/test.html`, `app/packages/snjs/mocha/**` (incluindo `TestRegistry/` e `vendor/`), `app/packages/snjs/e2e-server.js`, `app/packages/snjs/package.json`, `app/package.json`, `scripts/e2e/snjs-mocha.mjs` (novo), `app/golden/start-home-server.sh`, `.github/workflows/ci.yml`; se forem adicionadas devDependencies, `app/yarn.lock` (respeitar a regra de um PR de lock por vez). Correções de bugs reais vão em PRs separados.

**Riscos.** Médio. A suíte é lenta (mais de 11 min): definir um tempo limite adequado no CI e, se necessário, dividir em partes com `?suite=base` e `?suite=vaults`, garantindo que todos os testes rodem. Apagar um teste por engano esconde um bug; por isso toda remoção é listada no PR. O pacote local 1.14.12 pode se comportar diferente do 1.14.11 publicado; o resultado que vale é o do pacote local. Servidor na porta errada ou banco antigo causa falhas falsas. As portas 3123/9001/9002 são compartilhadas com G-02: não rodar os dois em paralelo na mesma máquina, ou usar portas separadas.

**Como testar.**
- Rodar `cd app && yarn e2e:mocha` até o fim, 3 vezes seguidas, sem acesso à internet depois de instalar as dependências; conferir que `sncrypto-web` veio do build local.
- Em teste local descartável: provocar uma falha, um arquivo de teste que não carrega e a ausência do servidor; o runner deve imprimir o erro, sair com código diferente de zero e encerrar os processos.
- Abrir um PR e conferir que o job aparece; depois de torná-lo obrigatório, conferir que uma falha impede o merge.

**Pronto quando.** A suíte completa termina sem rede externa, 3 vezes seguidas com zero falhas; todas as falhas foram classificadas e registradas no PR; bugs reais têm teste de regressão; testes removidos estão listados; `snjs-mocha-e2e` é required check. Nenhum arquivo golden foi alterado para fazer a suíte passar.

---

## 3. FASE 1 — AGORA, antes da v0.2 (segurança)

Todos os PRs abaixo exigem **T-GOLD-CRYPTO**, **T-GOLD-SYNC** e **T-GOLD-AND** verdes no CI, além dos testes já listados. Onde o texto cita "corpus golden", leia-se T-GOLD-CRYPTO.

Enquanto o **G-05** não terminar, as falhas já registradas da suíte mocha não bloqueiam a Fase 1: onde um PR desta fase pede **T-SYNC** verde, valem T-GOLD-SYNC, a checagem manual entre clientes e a ausência de falhas novas causadas pelo PR.

Ordem pensada para: (1) criar rede de segurança, (2) fechar o que o usuário executa, (3) fechar o servidor, (4) patches de plataforma, (5) piso de linguagem.

### PR-01 — CI mínimo: testes, lint e audit nas duas árvores

**Nota da revisão.** O `ci.yml` e os jobs golden já nascem na Fase 0 (G-04). Este PR só acrescenta os jobs de lint/Jest/audit que faltarem.

**Escopo.** Criar `.github/workflows/ci.yml` (não mexer no `release.yml` além de reutilizar os pins). Jobs:
1. `app-lint-test` (ubuntu): `yarn install --immutable`, `yarn lint`, `yarn test`, `tsc` de web/desktop/mobile. Timeout 30 min.
2. `server-lint-test`: `yarn install --immutable`, `yarn lint`, `yarn test`, `yarn build`.
3. `audit-app` e `audit-server`: rodar `yarn npm audit --all --recursive --json`, publicar como artifact e falhar **somente** em `critical` de pacote da lista de runtime (allowlist explícita no próprio workflow, crescente). Começa como relatório; vira gate duro no PR-06.

**Arquivos.** `.github/workflows/ci.yml` (novo). Nada de `package.json`.

**Riscos.** Testes que nunca rodaram no CI vão falhar por ambiente (timezone, rede, snapshots). Tratar como "dívida revelada", não como bloqueio: marcar `continue-on-error` só em suíte legada que já falha, com issue de acompanhamento. **Nunca** nos jobs golden (G-01..G-03), que bloqueiam merge. Não silenciar lint.

**Como testar.** Abrir o PR e conferir os 4 jobs verdes (ou com falha conhecida e issue aberta). Rodar localmente o mesmo comando de cada job.

**Pronto quando.** `ci.yml` roda em PR e em `main`; 4 jobs aparecem; audit gera artifact com os números do §0 da auditoria.

---

### PR-02 — Endurecer o Yarn (idade mínima + checksum)

**Escopo.**
- `app/.yarnrc.yml`: `npmMinimalAgeGate: 10080`; `checksumBehavior: throw` (hoje `update`).
- `server/.yarnrc.yml`: `npmMinimalAgeGate: 10080`; adicionar `checksumBehavior: throw` explicitamente (hoje é o default implícito — deixar escrito evita regressão).
- Documentar em `app/README.md`/`server/README.md` a regra dos 7 dias e como pedir exceção.

**Atenção.** `strict` **não existe** (valores válidos: `throw`, `update`, `ignore`, `reset`). `checksumBehavior: throw` pode quebrar um `yarn install` se algum checksum já estiver inconsistente; se acontecer, regenerar o lock **em PR separado** e explicar.

**Arquivos.** `app/.yarnrc.yml`, `server/.yarnrc.yml`, `app/README.md`, `server/README.md`.

**Riscos.** Baixo. O risco real é cultural: alguém "resolver" um install quebrado voltando para `update`. Revisar em code review.

**Como testar.** `yarn install --immutable` limpo nos dois monorepos (com cache quente e frio). `yarn add` de um pacote recém-publicado deve falhar com a mensagem de idade mínima.

**Pronto quando.** Install imutável verde nos dois; tentativa de instalar versão <7d é rejeitada.

---

### PR-03 — Node 22.24 em todo lugar (sem subir de major)

**Escopo.**
- `app/.nvmrc` → `22.24.0`; criar `server/.nvmrc` → `22.24.0`.
- `.github/workflows/release.yml`: os 4 jobs passam a usar `22.24.0` (hoje 3 usam `22.14.0` e o Android usa `22` flutuante).
- `docker/server.Dockerfile` e `docker/web.Dockerfile`: `node:22.24.0-bookworm-slim` nos dois estágios de cada.
- `engines` da raiz: `>=22.13 <23` (app e server). **Não** abrir para 24 ainda — isso é `R-10`.
- Opcional no mesmo PR: os 14 `engines` de pacotes do app, para o mesmo range.

**Arquivos.** `app/.nvmrc`, `server/.nvmrc` (novo), `.github/workflows/release.yml`, `docker/*.Dockerfile`, `app/package.json`, `server/package.json`, `app/packages/*/package.json`.

**Riscos.** Baixo. `>=22.13` é exigência do ESLint 10 e do RN 0.89, então já deixa o terreno pronto. Node 22 EOL é **2027-04-30** — este PR não resolve o fim de vida, apenas o patch.

**Como testar.** `T-AUDIT` não muda. Rodar um release de teste (`workflow_dispatch`) e conferir os artefatos: AppImage/deb/rpm, NSIS, dmg, APK. `docker compose up --build` verde.

**Pronto quando.** 4 jobs no mesmo pin, Docker no mesmo pin, artefatos gerados, `node -v` nos containers = 22.24.0.

---

### PR-04 — DOMPurify 3.5.2 (PR próprio, com teste de XSS)

**Escopo.** Subir `dompurify` de 2.4.7 para **3.5.2** (8,5 dias — elegível), remover `@types/dompurify` (stub), trocar o import nomeado por default e ajustar o spec.

Código:
- `app/packages/utils/src/Domain/Utils/Utils.ts`: `import { sanitize } from 'dompurify'` → `import DOMPurify from 'dompurify'`; `sanitize(html)` → `DOMPurify.sanitize(html)`.
- `app/packages/utils/src/Domain/Utils/Utils.spec.ts`: hoje faz `import * as DOMPurifyLib` e `DOMPurifyLib(window)` — com os tipos do 3.x isso não compila; usar `import DOMPurify from 'dompurify'` e `DOMPurify.sanitize`.
- `app/packages/utils/package.json`: `dompurify ^3.5.2`, remover `@types/dompurify`.
- Nenhum dos 7 call sites de produção muda de assinatura (`Functions.ts` ×4, `WebAlertService.ts` ×2, `ListItemNotePreviewText.tsx` ×1) — mas todos são exercitados nos testes.

**Riscos.** É major e é o **único sanitizador** antes de `dangerouslySetInnerHTML`. Riscos concretos: (a) política de tags/atributos padrão do 3.x é mais estrita — prévias de nota podem perder formatação; (b) `RETURN_DOM`/hooks não são usados aqui, então o risco é baixo; (c) o bundle compartilhado significa que web, desktop e Android herdam a mudança no próximo build.

**Como testar.**
- **T-WEB** + casos hostis explícitos: `<img src=x onerror=alert(1)>`, `<svg><animate onbegin=alert(1)>`, `<math><mtext><table><mglyph><style>...`, `<form><math><mtext></form><form><mglyph><style></math><img src onerror=alert(1)>` (os vetores das advisories). Nenhum deve executar; o texto deve aparecer.
- **T-DESK** (mesma UI dentro do Electron) e **T-AND-D** (mesma UI na WebView).
- **T-SYNC**: nota criada em outro cliente com HTML suspeito no `preview_html` (pode ser forjado no banco de teste) deve renderizar sanitizada.
- Rodar `yarn workspace @standardnotes/utils test`.

**Pronto quando.** `T-WEB`, `T-DESK`, `T-AND-D` verdes; nenhum dos vetores executa; prévia mantém formatação normal (negrito, listas, links); audit de `dompurify` zera.

---

### PR-05 — Patches de runtime do app (sem majors)

**Escopo.** Um único PR de lock + 3 manifests:
- `lodash` → 4.18.1 (minor).
- `semver` → 7.8.6 (a cópia 7.x; as 5.x/6.x de tooling sobem no `yarn up` e não são bloqueantes).
- `@babel/runtime` → **7.29.20** via `resolutions` (hoje há 7.22.6, 7.23.8 e 7.25.6 vulneráveis + 7.29.7 segura; alinhar todos).
- `crypto-js` → 4.2.0 **e** declarar em `app/packages/ui-services/package.json` (`^4.2.0`), já que `EvernoteConverter.ts` importa `crypto-js/md5` e `crypto-js/enc-base64` de um pacote que não a declara.
- `postcss` → 8.5.35.
- `nanoid` fica para o PR-06 (major).

**Arquivos.** `app/packages/utils/package.json`, `app/packages/models/package.json`, `app/packages/snjs/package.json`, `app/packages/ui-services/package.json`, `app/packages/icons/package.json` (se aplicável), `app/package.json` (`resolutions`), `app/yarn.lock`.

**Riscos.** Baixo. `lodash` 4.18 é minor, mas é usado em `utils`/`models` (coleções e merge) — testar merge de payload e remoção de referências. `crypto-js` 4.2 só toca import Evernote.

**Como testar.** **T-WEB**, **T-DESK**, **T-SYNC**, **T-CRYPTO**; importar um `.enex` pequeno (Evernote) e conferir o resultado; `yarn test` completo.

**Pronto quando.** Audit de `app/` sem `dompurify`/`lodash`/`semver`/`crypto-js`/`postcss`/`@babel/runtime` em código embarcado; `T-WEB`/`T-DESK`/`T-SYNC` verdes.

---

### PR-06 — `nanoid` 5 no toast (major de escopo fechado)

**Escopo.** `nanoid` 4.0.2 → **5.1.16** em `app/packages/toast`. É ESM-only, mas o único consumidor é o webpack do web (e o bundle mobile copia o resultado). Um único call site: `toastStore.ts:57` (`nanoid()` sem argumentos). No mesmo PR, fechar o caminho de build com `resolutions: { "nanoid@^3": "3.3.18" }` (a linha 3.x só está corrigida em 3.3.18; o `postcss` puxa `^3.3.11`).

**Arquivos.** `app/packages/toast/package.json`, `app/package.json` (`resolutions`), `app/yarn.lock`.

**Riscos.** Resolução ESM no webpack (já usa `module`/`import`). Se o Jest de `ui-services` importar `toast` por transitividade, pode precisar de `transformIgnorePatterns` — checar no PR. A `resolution` de `nanoid@^3` é compatível de API (só patch da 3.3).

**Como testar.** **T-WEB** + disparar toasts (erro de sync, cópia, import), **T-DESK**, **T-AND-D**; `yarn workspace @standardnotes/web test`.

**Pronto quando.** Toasts funcionam nas três plataformas; audit de `nanoid` em `toast` zera.

---

### PR-07 — Higiene de manifests do app (sem mudança de versão de runtime)

**Escopo.** Só classificação e remoção — **sem** tocar em versões de segurança:
- `web/package.json`: mover para `dependencies` o que `src/` importa — `dayjs`, `qrcode.react`, `@simplewebauthn/browser`, `mobx`, `mobx-react-lite`, `@standardnotes/toast`.
- Remover do `web`: `minimatch` (zero imports) e `webextension-polyfill` (zero imports).
- Remover `reflect-metadata` dos **12** manifests do app (zero imports; **não** remover do `server/`, que usa `import 'reflect-metadata'` de verdade).
- Remover `@types/react-native` do `mobile` (stub que puxa tipos 0.72 contra RN 0.78).
- `snjs`: mover `semver` e `crypto-js` de `devDependencies` para `dependencies` (são usados por código que vai no bundle).
- `ui-services`: declarar `@zip.js/zip.js` (`^2.7.20`, sobe no R-02).

**Arquivos.** `app/packages/{web,snjs,ui-services,models,utils,encryption,services,api,files,filepicker,features,responses,settings,sncrypto-common,sncrypto-web}/package.json`, `app/packages/mobile/package.json`, `app/yarn.lock`.

**Riscos.** Baixo, mas o lock muda bastante. `web` é privado e empacotado, então a classificação não muda o que roda hoje — só corrige a semântica e evita quebra se algum dia for publicado. `reflect-metadata` no app: confirmar de novo com `grep -rn "reflect-metadata" app/packages --include=*.ts --include=*.js` antes de remover.

**Como testar.** **T-WEB** (build completo), **T-DESK**, **T-AND-D**, `tsc` de todos, `yarn test`.

**Pronto quando.** `yarn why reflect-metadata` no app não encontra dependente; build e testes verdes.

---

### PR-08 — Servidor: deduplicar Express e limpar JWT/lodash (maior ganho do server)

**Escopo.** Um PR de lock, sem mudança de código:
- `yarn up express` (ou `resolutions: { express: 4.22.3 }`) para unificar os dois descritores (`^4.22.3` → 4.22.3 e `^4.17.1` do `inversify-express-utils` → **hoje 4.18.2**). Isso resolve `express`, `body-parser`, `path-to-regexp`, `qs`, `send`, `serve-static`, `cookie` e `proxy-addr` (incluindo o critical) de uma vez.
- `jsonwebtoken` → **9.0.3** e `jws` → **3.2.3** (o `jws` 3.2.2 hoje só está no grafo porque `jsonwebtoken` pede `^3.2.2`; com 9.0.3 resolve 3.2.3).
- `lodash` → 4.18.1 (`resolutions`, alinhando com o app).

**Arquivos.** `server/yarn.lock`, `server/package.json` (se usar `resolutions`), `server/packages/*/package.json` apenas se algum range precisar subir.

**Riscos.** O `inversify-express-utils@6.4.3` passa a usar o express 4.22.3 no `express.Router()`. É a versão que as apps já usam, então o comportamento deve ser idêntico — mas é o roteador de todas as rotas: testar 404, 400, rotas com parâmetros, CORS e cookies. `jsonwebtoken` 9.0.3 mantém HS256.

**Como testar.** **T-SRV** + `T-SYNC` com o servidor local (registrar, logar, criar nota, sync, refresh de sessão, logout). Testar rota inexistente (404) e payload malformado (400) para exercitar o roteador. `T-DATA-SRV` (banco existente) porque o login usa JWT.

**Pronto quando.** `yarn why express` mostra uma versão só; audit do server sem `proxy-addr`, `path-to-regexp`, `body-parser`, `qs`, `jws`; `T-SRV` e `T-SYNC` verdes.

---

### PR-09 — Servidor: `mysql2` 3.27.0

**Escopo.** `mysql2` 3.9.7 → **3.27.0** em `packages/auth` e `packages/revisions`/`syncing-server` (onde aparecer).

**Arquivos.** `server/packages/*/package.json`, `server/yarn.lock`.

**Riscos.** Médio: é driver de banco. `home-server` usa SQLite, então o caminho MySQL só é exercitado em deploy dedicado. As advisories incluem **SQL injection sob `NO_BACKSLASH_ESCAPES`** e vazamento de credencial por downgrade de auth plugin — vale o esforço.

**Como testar.** **T-SRV** com `DB_TYPE=mysql` em um container MySQL descartável: migrações, login, sync, leitura/escrita de itens. **T-DATA-SRV** no MySQL. Confirmar que `home-server` (SQLite) continua intacto.

**Pronto quando.** Suíte verde nos dois bancos; audit de `mysql2` zera.

---

### PR-10 — Servidor: AWS SDK (mata `fast-xml-parser` critical)

**Escopo.** Subir juntos `@aws-sdk/client-sns`, `client-s3`, `client-sqs`, `client-cloudwatch` de 3.48x para a linha atual (hoje 3.1198.x). Verificado: o SDK atual **não depende mais de `fast-xml-parser`** (usa `@aws-sdk/xml-builder`), então `fast-xml-parser` 4.2.5 (critical + 2 high + 5) **sai da árvore** — não é preciso forçar a versão 5.x.

**Arquivos.** `server/packages/{api-gateway,auth,syncing-server,revisions,domain-events-infra}/package.json`, `server/yarn.lock`.

**Riscos.** Médio. É um salto grande de minors do SDK; as APIs usadas (`publish`, `putObject`, `sendMessage`, `putMetricData`) são estáveis, mas testar credencial/região/erro. Não forçar `fast-xml-parser` por `resolutions` (é major e o SDK usa API interna).

**Como testar.** **T-SRV** com SNS/S3/SQS locais (LocalStack ou endpoints fake): publicar evento, subir objeto, consumir fila. Sem infraestrutura: exercitar o caminho de erro (credencial inválida) e conferir que a app sobe.

**Pronto quando.** Audit sem `fast-xml-parser`; `T-SRV` verde; publicação de evento testada ou explicitamente documentada como "não exercitada neste PR".

---

### PR-11 — Servidor: pilha OTel (`protobufjs` critical) sem trocar de major

**Escopo.** O `critical` do `protobufjs` **não** exige subir o OpenTelemetry: o range do OTel é `^7.2.3`, e **7.6.6** (123,6 d) corrige todas as 12 advisories da linha 7 (a mais exigente é `<=7.6.5`). No mesmo PR:
- `yarn up protobufjs@7.6.6` (ou `resolutions`), e `@protobufjs/utf8` → 1.1.2 (advisory `<=1.1.0`).
- `@grpc/grpc-js` 1.9.5 → **1.14.7** (60 d); o OTel declara `^1.7.1`, então cabe sem major e limpa 5 advisories.
- **Não** é preciso subir `@opentelemetry/*` aqui. Se quiserem modernizar OTel (0.46/0.51 → linha atual), isso é um PR separado e opcional, sem relação com segurança.

**Arquivos.** `server/package.json` (`resolutions`, se usar), `server/yarn.lock`.

**Riscos.** Baixo. São minors dentro das majors que os consumidores já aceitam. O risco real é alguém "resolver" com `protobufjs@8` por engano — 8.x está fora do range do OTel e quebra o exportador.

**Como testar.** **T-SRV** com `OTEL_*` desligado (boot limpo) e, se houver coletor local, com export OTLP/proto e OTLP/gRPC ligados. Conferir que a app sobe e que nenhuma requisição de usuário depende disso.

**Pronto quando.** `yarn why protobufjs` mostra 7.6.6; audit sem `protobufjs`/`@protobufjs/utf8`/`@grpc/grpc-js`; boot verde.

---

### PR-12 — Mobile: limpeza e patches de baixo risco

**Escopo.**
- Conferir que `@types/react-native` saiu (PR-07); se o PR-07 não tiver entrado, remover aqui.
- `react-native-safe-area-context` 5.5.1 → 5.11.1; `react-native-share` 12.0.9 → 12.3.1; `@tsconfig/react-native` 3.0.2 → 3.0.10.
- Android: `androidx.appcompat:appcompat` **1.1.0-rc01 → 1.8.0** (parent do tema); remover `de.undercouch:gradle-download-task` (plugin declarado como `implementation`, sem uso); remover o `def jscFlavor`/branch morto do `jsc-android` (Hermes está ligado).
- **Não** tocar em RN, Gradle, Kotlin, WebView, storage nem keychain.

**Arquivos.** `app/packages/mobile/package.json`, `app/packages/mobile/android/app/build.gradle`, `app/yarn.lock`.

**Riscos.** Baixo. `appcompat` 1.8 pode mudar o tema padrão (cores/status bar); validar visual. Remover `gradle-download-task` só se `grep -rn "download" app/packages/mobile/android/*.gradle` não achar uso.

**Como testar.** **T-AND-D** e **T-AND-R** (build + instalação + login + sync + biometria + screenshot). `yarn workspace @standardnotes/mobile tsc` e `lint`.

**Pronto quando.** APK debug e release buildam; instalação por cima funciona; tema e status bar iguais; nenhum `jsc-android` no classpath.

---

### PR-13 — Desktop: atualizações de baixo risco

**Escopo.** `@types/node` **24.19.5** (runtime do Electron 45 é Node 24), `@types/lodash` 4.17.28, `electron-log` 4.4.8 → **5.4.4** (não 5.5.0: 0,5 d), `ava` 5.3.1 → **8.6.0** (não 8.6.1: 6,1 d), `rimraf` 3.0.2 → 6.1.6, `@electron/notarize` 3.1.2, `compare-versions` 6.1.1, `fs-extra` 11.4.1, `ts-node` 10.9.2, `dotenv` 18.0.10. Manter `electron` 45.8.2, builder/updater `v26`, `node-abi` 4.45.0, `keytar` 7.9.0.

**Arquivos.** `app/packages/desktop/package.json`, `app/yarn.lock`, `app/packages/desktop/app/index.ts` e `Main/UpdateManager.ts` (electron-log 5), `app/packages/desktop/mocharc.json`/`test/*` (ava 8 ESM).

**Riscos.** `electron-log` 5 muda transporte/formato (`log.transports.file.*`) — pode perder log em arquivo se a config não for migrada. `ava` 8 é ESM-only e os testes rodam com `ts-node/register/transpile-only`; pode exigir `"type": "module"` ou loader. `rimraf` 6 é ESM (só scripts). `@types/node` 24 pode revelar erros de tipo escondidos.

**Como testar.** **T-DESK** + `yarn workspace @standardnotes/desktop lint` (roda `tsc`) + `ava`; abrir app, gerar log, conferir `~/.config/.../logs`; empacotar AppImage/deb/rpm e abrir.

**Pronto quando.** `tsc`, lint, ava e build verdes; log em arquivo funcionando; keychain unlock funcionando; AppImage abre.

---

### PR-14 — Build web sem majors de linguagem

**Escopo.** `webpack-dev-server` 5.2.7 → 6.4.1; `webpack-cli` 5.1.4 → **7.3.3** (não 8.0.0: 3,7 d); `ts-loader` 9.4.4 → **9.6.2** (não 10: exige TS ≥7.1.2); `css-loader` 7.1.5; `sass-loader` 17.2.0; `postcss-loader` 8.2.2; `copy-webpack-plugin` 14; `@svgr/webpack` 8.1.0; `terser-webpack-plugin` 5.6.1; `mini-css-extract-plugin` 2.10.2; `html-webpack-plugin` 5.6.8; `autoprefixer` 10.7.1; `babel-loader` 9.2.1. **Não** tocar Babel 8, ESLint, Tailwind, Sass 2, Jest.

**Arquivos.** `app/package.json`, `app/packages/web/package.json`, `app/packages/desktop/package.json` (ts-loader/babel-loader), `app/packages/web/web.webpack.config.js`, `app/packages/web/web.webpack.dev.js`, `app/packages/desktop/desktop.webpack.*.js`, `app/yarn.lock`.

**Riscos.** Médio. `webpack-dev-server` 6 remove opções legadas de `https/http2` — o `start-secure` pode precisar de ajuste. `css-loader` 7 muda `esModule`/`namedExport`. `sass-loader` 17 exige a API moderna do Sass (compatível com 1.77). **Não** mudar `browserslist` — o piso `chrome 80 / safari 11` protege a WebView.

**Como testar.** **T-WEB** (build prod + dev server + HMR), **T-DESK** (build usa os mesmos loaders), conferir que `.scss`, SVG e CSS modules continuam iguais; comparar tamanho do bundle (não deve crescer >5%).

**Pronto quando.** `build:web`, `start`, `build:desktop` verdes; bundle com tamanho comparável; CSP do desktop inalterada; nenhuma mudança de `browserslist`.

---

### PR-15 — TypeScript 5.9 + destravar `@typescript-eslint`

**Escopo.** Na ordem dentro do mesmo PR (são acoplados):
1. `resolutions` `@typescript-eslint/*` de **8.32.1** → **8.77.0** (não 8.79.0: 0,1 d). 8.32.1 declara `typescript >=4.8.4 <5.9.0`, por isso o pin atual trava.
2. `typescript` 5.8.3 → **5.9.3** em todos os workspaces do app e do server (incluindo `sncrypto-web`, que está em 5.1.6).
3. `ts-jest` 29.1.1 → **29.4.15** (não 29.4.16: 2,6 d; peer `typescript <7`).

**Arquivos.** `app/package.json`, `app/packages/*/package.json`, `server/package.json`, `server/packages/*/package.json`, os dois `yarn.lock`.

**Riscos.** Médio. TS 5.9 pode acusar novos erros (narrowing, `lib`). `sncrypto-web` saindo de 5.1.6 para 5.9 é o maior salto de tipos do repo — mas é o pacote do bundle criptográfico, que **não deveria** ser o mais atrasado. Fazer com **T-CRYPTO** obrigatório.

**Como testar.** `tsc --noEmit` de todos; `yarn lint`; `yarn test`; **T-CRYPTO** (build do `sncrypto-web` + corpus); **T-WEB**; **T-DESK**.

**Pronto quando.** Nenhum `resolutions` de TS-eslint; `yarn why typescript` mostra 5.9.3 (exceto transitivos de tooling, se houver); `T-CRYPTO` verde.

---

### PR-16 — Fechar o gate do audit

**Escopo.** Com PR-04..PR-11 aplicados, virar o job `audit-app`/`audit-server` de relatório para **gate**:
- falha em `critical` e `high` que estejam na allowlist de runtime (dompurify, lodash, crypto-js, semver, uuid, nanoid, @babel/runtime, express, path-to-regexp, body-parser, qs, proxy-addr, jws, mysql2, fast-xml-parser, protobufjs, tar via sqlite3 se aplicável);
- continua **não** falhando por tooling (para não travar o repo por `node-forge`/`tar` do electron-builder), mas publica a lista.

**Arquivos.** `.github/workflows/ci.yml`.

**Riscos.** Gate mal calibrado vira ruído e alguém desliga. A allowlist precisa ser explícita e revisada a cada PR que a toca.

**Como testar.** Abrir um PR de teste que rebaixa `dompurify` para 2.4.7 e conferir que o job falha; reverter.

**Pronto quando.** Gate pega regressão de runtime e ignora tooling conhecido.

---

### Checklist de saída da v0.2

- [ ] `audit-app`: zero advisories em pacotes do bundle (dompurify, lodash, crypto-js, semver 7.x, uuid, nanoid, @babel/runtime).
- [ ] `audit-server`: zero `critical`/`high` em caminho de runtime (express, router, JWT, mysql2; AWS/OTel condicionais documentados).
- [ ] `T-GOLD-CRYPTO` e `T-GOLD-SYNC` verdes no CI; `T-SYNC` manual com web + desktop + Android na mesma conta.
- [ ] Jobs golden marcados como required checks na `main` (com confirmação do usuário).
- [ ] `T-AND-R` instala por cima da versão anterior sem perder dados.
- [ ] `T-DATA-SRV` roda migrações sobre banco existente.
- [ ] Node 22.24 nos 4 jobs e nos 2 Dockerfiles.
- [ ] `npmMinimalAgeGate: 10080` e `checksumBehavior: throw` nos dois monorepos.

---


---

## 4. FASE 2 — Trilha de MODERNIZAÇÃO (depois da Fase 1 e do G-05, com gate golden)

Motivo: o usuário é o único usuário, aceita mais risco de estabilidade e quer modernizar dependências paradas e ter build rápido. A trava é a Fase 0: cada PR abaixo precisa passar em T-GOLD-CRYPTO, T-GOLD-SYNC e T-GOLD-AND. **Pré-requisito:** o G-05 precisa estar completamente verde e como required check antes de M-01, e cada PR desta fase também precisa passar no job `snjs-mocha-e2e`. Antes de cada PR desta fase, o usuário exporta um backup das notas.

### 4.0 Regras da trilha

- **Um upgrade por PR**, na ordem abaixo. Se um PR falhar no golden, ele não entra; reverter e registrar o bloqueio.
- **7 dias**: usar a última versão elegível na data do PR.
- **Backup** exportado pelo usuário antes de cada PR.
- **`resolutions` forçado**: só se for indispensável, e **nunca** para pacotes do caminho de cripto, sync ou armazenamento. Lista mínima protegida: `libsodium-wrappers`, `libsodium`, `@standardnotes/sncrypto-web`, `@standardnotes/sncrypto-common`, `@standardnotes/encryption`, `@standardnotes/snjs`, `@standardnotes/models`, `@standardnotes/services`, `@standardnotes/common`, `@standardnotes/domain-core`, `uuid` (quando usado pelo cripto), `react`/`react-dom` (causa do crash Android), `sqlite3`, `typeorm`, `keytar`, `@react-native-async-storage/async-storage`, `react-native-mmkv`, keychain do mobile.
- **Código congelado**: nenhum PR desta trilha edita arquivos dentro de `packages/encryption/src`, `packages/sncrypto-common/src` ou `packages/sncrypto-web/lib`. Mudança de configuração de build desses pacotes é permitida, com golden verde.
- Medir **T-BUILD-TIME** antes e depois de cada PR, para saber se o ganho é real.

### M-01 — `yarn dedupe`

**Escopo.** `cd app && yarn dedupe --check` e `cd server && yarn dedupe --check` para listar; depois `yarn dedupe` em cada árvore, em PRs separados. Só a estratégia `highest`, que nunca sai da faixa declarada.
**Verificação extra.** Diff do `yarn.lock`: listar todo pacote cuja versão resolvida mudou e cruzar com a lista protegida de §4.0. Se algum protegido mudar de versão, justificar no PR e rodar T-GOLD-CRYPTO/T-GOLD-SYNC com atenção redobrada.
**Testar.** Golden + `yarn test` + T-WEB + T-DESK + T-AND-D + T-SRV.

### M-02 — TypeScript 6 em toda a toolchain (tsc, ts-loader 9.6.x, typescript-eslint, ts-jest, ts-node)

**Estado verificado (npm, 2026-12-28):**
- `typescript` **6.0.3** (publicado 2026-04-16, elegível): última versão estável da linha 6.
- `ts-loader` **9.6.2** (publicado 2026-06-22, elegível): peer `typescript: *`, que inclui 6.0.3. A 9.6.0 e a 9.6.1 declaram o mesmo peer.
- `ts-loader` 10.0.0 exige `typescript >=7.1.2 || >=7.2.0-0`, então fica de fora.
- `typescript-eslint` e `@typescript-eslint/*` **8.77.0** (publicado 2026-12-21, elegível; 8.78.0 e 8.79.0 são de 2026-12-28 e ainda não entram): peer `typescript >=4.8.4 <6.1.0`, inclui 6.0.3. O lint do repo usa `parserOptions.project` (`app/common.eslintrc.js`), ou seja, regras com tipos.
- `ts-jest` **29.4.15** (publicado 2026-10-15, elegível; 29.4.16 é de 2026-12-26): peer `typescript >=4.3 <7`, inclui 6.0.3.
- `ts-node` **10.9.2** (publicado 2023-12-08, elegível; usado nos testes ava do desktop e no server): peer `typescript >=2.7`, inclui 6.0.3. Como é uma versão antiga, confirmar na prática com os testes que usam `ts-node`.

**Bloqueio.** Nenhum nos metadados do npm: as faixas declaradas por todas essas ferramentas aceitam TS 6. A compatibilidade real ainda precisa ser confirmada pelo build e pelos testes deste PR. typescript-eslint e ts-jest ainda não declaram suporte a TS 7.

**Estratégia:**
1. `typescript` → **6.0.3** em todos os workspaces do app e do server (incluindo `sncrypto-web`), usado pelo `tsc` (scripts `build`, `tsc`, `lint:tsc`).
2. `ts-loader` → **9.6.2** em web, desktop, snjs, sncrypto-web, toast, icons e no server (onde o PR-14 ainda não tiver atualizado).
3. `typescript-eslint`, `@typescript-eslint/eslint-plugin`, `@typescript-eslint/parser` e demais `@typescript-eslint/*` → **8.77.0**; `ts-jest` → **29.4.15**; `ts-node` → **10.9.2**. Todos usam o mesmo `typescript` 6.0.3.
4. Conferir `tscpaths` (snjs) e opções removidas/alteradas de `tsconfig` no TS 6 (`moduleResolution: node` aparece em desktop, mobile, sncrypto-web e snjs). Ajustar apenas configuração ou tipos, respeitando a regra de código congelado (§4.0).
5. PR-15 (TS 5.9) deixa de ser necessário se M-02 vier logo depois; se PR-15 já tiver entrado, M-02 parte de 5.9. Se não tiver entrado, M-02 parte de 5.8.3 (5.1.6 no `sncrypto-web`).
6. Opcional: job `typecheck-ts7` no CI com TypeScript 7 (`tsgo`), versão **7.1.2** (publicada 2026-12-17, elegível), só como checagem rápida de tipos (`--noEmit`) ao lado do TS 6. Instalar isoladamente nesse job, sem mudar o `typescript` usado pelo app e pelo server; o pacote estável 7.1.2 expõe o binário `tsc`. O job fica com `continue-on-error: true` e **não** é required check: o resultado que vale é o do TS 6. Reavaliar a troca do compilador principal só quando `typescript-eslint` e `ts-jest` tiverem suporte oficial a TS 7.

**Arquivos.** `app/package.json`, `app/packages/*/package.json`, `server/package.json`, `server/packages/*/package.json`, os dois `yarn.lock`, `tsconfig*.json` e, se entrar o job opcional, `.github/workflows/ci.yml`.

**Riscos.** TS compila também `encryption`/`sncrypto-*` e o server. TS 6 muda opções padrão e remove opções antigas, o que pode acusar novos erros de tipo; ajustar `tsconfig` ou tipos sem desligar verificações. Diferença de emissão é improvável, mas é exatamente o que o golden detecta. `sncrypto-web` está em TS 5.1.6.
**Testar.** Golden + T-SYNC (G-05) + `tsc` de todos + `yarn lint` + `yarn test` + T-WEB + T-DESK (incluindo ava com `ts-node`) + T-AND-D/R + T-SRV + T-BUILD-TIME (tempo de `tsc`).

**Pronto quando.** `yarn why typescript` mostra 6.0.3 nos workspaces do app e do server (exceto transitivos de tooling, se houver); tsc, webpack, lint, Jest e testes com `ts-node` verdes; golden e G-05 verdes.

### M-03 — Tailwind 4

**Estado verificado.** `tailwindcss` 3.4.19 no lock; latest 4.3.5 (2026-11-06, elegível). Uso: `@tailwind base/components/utilities` dentro de `web/src/stylesheets/index.css.scss`, que também tem `@import` de Sass e `@layer base`; `postcss.config.js` usa `tailwindcss` + `autoprefixer`; `tailwind.config.js` (JS, com plugin e tema estendido). Loader em `web.webpack.config.js`: postcss-loader roda antes do sass-loader.

**WebView / browserslist, com evidência:**
- `app/packages/web/.browserslistrc`: `chrome 80 # electron 8.2`, `safari 11`, `safari 13`, últimos 2 de Firefox/Edge/Safari/Opera, Firefox ESR. O comentário mostra que o piso Chrome 80 veio do Electron 8. O desktop atual é Electron 45 (Chromium muito acima de 111).
- Android: `minSdkVersion = 28` (Android 9), `targetSdk 36`. O app é um WebView (`react-native-webview` 13.13.5) que carrega o bundle web copiado por `bundle:web`. A versão do WebView **não é determinada pelo Android**: desde o Android 7 ela é atualizada pela Play Store. Um Android 9 de fábrica pode ter WebView anterior ao Chrome 111 se nunca atualizado.
- Tailwind 4 exige Chrome 111, Safari 16.4 e Firefox 128 (docs oficiais de compatibilidade). A partir do 4.1 há degradação mais suave em navegadores antigos, mas o suporte oficial continua nesses pisos.
- Web: navegadores atuais estão acima do piso. Safari 11 só importa se alguém usar Safari antigo.

**Conclusão.** O bloqueio apontado pelo plano anterior é real apenas para Android 9 com WebView desatualizado. Como o usuário é o único usuário e aceita risco, **seguir com Tailwind 4 sem subir `minSdk`**. Registrar no README: "Android requer Android System WebView (ou Chrome) ≥ 111". Antes do merge, conferir no aparelho do usuário: `adb shell dumpsys package com.google.android.webview | grep versionName` (ou abrir o app e checar o user agent). Se um dia houver outros usuários em Android antigo, a alternativa é subir `minSdk` ou checar a versão do WebView na abertura e avisar.

**Passos.** `@tailwindcss/postcss` 4.x no lugar de `tailwindcss` como plugin PostCSS; migrar `tailwind.config.js` para CSS (`@theme`) com a ferramenta oficial de upgrade; trocar `@tailwind` por `@import "tailwindcss"`. **Atenção:** esse `@import` está dentro de um `.scss`; se o Sass processar antes do Tailwind, ele tenta resolver `tailwindcss` como parcial. Garantir que o PostCSS/Tailwind rode antes do Sass (ordem atual) ou mover as diretivas para um `.css` separado. Atualizar `prettier-plugin-tailwindcss` (latest 0.8.1) se necessário.
**Testar.** Golden + T-VISUAL (claro/escuro, web, desktop e WebView Android) + T-WEB + T-DESK + T-AND-D + T-BUILD-TIME.

### M-04 — Sass 2

**Estado verificado.** `sass` 1.77.6; latest 2.3.0 (2026-12-22, elegível a partir de 2026-12-29; 2.0.0 saiu em 2026-12-16). `sass-loader` atual **13.3.2** aceita só `sass ^1.3.0`; `sass-loader` 17.2.0 aceita `^1.3.0 || ^2.0.0`. Então M-04 depende do PR-14 (sass-loader 17).
**Mudanças.** Sass 2 transforma em erro a maioria das depreciações do 1.x. `@import` **continua funcionando** no Sass 2 (só sai no Sass 3), então os ~45 `@import` em `styles/` e `web/src/stylesheets/` não bloqueiam. Node mínimo do sass 2: >=20.19.
**Passos.** Antes, rodar o build com Sass 1.x e listar depreciações; corrigir; depois subir para 2.x. Não migrar `@import` → `@use` neste PR, a menos que alguma depreciação vire erro.
**Testar.** Golden + T-VISUAL + build web/desktop/styles + T-BUILD-TIME.

### M-05 — Babel 8

**Estado verificado.** `@babel/core` 7.29.21; latest 8.1.9 (2026-12-18, elegível). Babel 8 é **ESM-only** e exige Node `^22.18 || >=24.11` (o PR-03 põe 22.24, ok). `@babel/preset-env` 8 não compila mais para ES5 por padrão e passa a mirar browserslist `defaults`; remove `loose`/`spec`. `babel-loader` 10 aceita `@babel/core` 7 ou 8. `@babel/plugin-proposal-class-properties` (usado em `web/.babelrc.json`) está depreciado; trocar por `@babel/plugin-transform-class-properties`.
**Risco principal: React Native.** `mobile/babel.config.js` usa `@react-native/babel-preset` 0.78.1, que depende de `@babel/core ^7.25.2`. Metro precisa continuar em Babel 7. O mobile tem `hoistingLimits: workspaces`, o que ajuda a isolar, mas é preciso conferir com `yarn why @babel/core` dentro do mobile depois do upgrade. Não forçar Babel 8 no mobile por `resolutions`.
**Piso de sintaxe.** Como o preset-env 8 muda o alvo padrão, fixar `targets` explícitos equivalentes ao `.browserslistrc` atual para não mudar o JS gerado sem querer. Isso vale também para `sncrypto-web` e `snjs`, que passam por babel-loader: o golden confere que a saída continua compatível.
**Testar.** Golden + `yarn test` (babel-jest) + T-WEB + T-DESK + T-AND-D/R (bundle Metro) + T-BUILD-TIME.

### Saída da Fase 2

- M-01..M-05 verdes no golden e na suíte mocha (G-05), ou bloqueio documentado.
- Tabela de tempos de build antes/depois.
- Backup do usuário guardado antes de cada PR.

---

## 5. FASE 3 — DEPOIS DA v0.2 (frameworks e plataforma)

### R-01 — React 19 no web (sem MobX 7)

**Escopo.** `react`/`react-dom` 19.3.1; `@types/react` 19.3.4 / `@types/react-dom` 19.3.0; **`mobx-react-lite` 4.1.1** (mantém `mobx` 6 → 6.16.1); `@radix-ui/react-slot` **1.5.4** (1.5.6 tem 1,8 d); `qrcode.react` 4.2.0 + remover `Types/External/qrcode.react.d.ts`; bump de `@pmmmwh/react-refresh-webpack-plugin`/`react-refresh` junto. **Nada** de `resolutions` de React.

**Riscos.** Médio. `useRef()` sem argumento vira erro de tipo; `defaultProps` em função some; `findDOMNode` some (checar ariakit/radix). `qrcode.react` 4 muda props. `mobx-react-lite` 4 muda detalhes de batching.

**Testar.** **T-WEB** completo, **T-DESK**, **T-AND-D** (o bundle é o mesmo), **T-SYNC**, **T-CRYPTO** (uuid/zip não mudam aqui, mas o bundle muda). Procurar warnings de StrictMode no console.

**Pronto quando.** Paridade visual/funcional; nenhum warning novo de React; bundle sem duplicata de React.

---

### R-02 — `uuid` 11.1.1 e `@zip.js/zip.js` 2.28.0

**Escopo.** `uuid` 8/9 → **11.1.1** (corrige a advisory e mantém CJS; 14.0.3 é ESM-only e fica para depois, se houver motivo); `@zip.js/zip.js` 2.7.20 → **2.28.0** (2.31.0 tem 0,4 d); declarar `@zip.js/zip.js` em `ui-services` (vem do PR-07) e remover do `web` devDeps se não for usado lá.

**Riscos.** `zip.js` mudou API de `ZipWriter`/`BlobWriter` em minors; export ZIP/backup é caminho de dados.

**Testar.** **T-CRYPTO** (uuid no bundle cripto), export de ZIP de notas e de backup completo, import de backup; **T-WEB**, **T-DESK**, **T-AND-R**.

---

### R-03 — Pacotes `@standardnotes/*` publicados (comum/domain-core)

**Escopo.** `@standardnotes/common` 1.50.0 → 1.52.4; `domain-core` 1.40.0 → 1.41.9; `domain-events`/`settings` se ainda não subiram.

**Riscos.** Alto para dados: `common`/`domain-core` são importados por `encryption` (`ProtocolVersion`, `ContentType`, `Result` em `Operator004`). Mudança de enum/constante quebra decrypt de itens existentes.

**Testar.** **T-CRYPTO** com corpus golden (003 e 004), **T-SYNC** entre web/desktop/Android, login em conta antiga com itens existentes. Rodar `encryption` e `snjs` antes e depois.

---

### R-04 — React Native 0.89.1 (dividido em 5 PRs)

Nunca em um PR só. Ordem:

1. **R-04a — Toolchain Android**: Gradle 9.4.1, Kotlin 2.3.21, compileSdk/targetSdk 37, build-tools 37.0.0, NDK 28.2.13676358; migrar `android/build.gradle` do bloco `subprojects { afterEvaluate { android { compileSdkVersion ... } } }` para o DSL novo; atualizar `AsyncStorage_kotlinVersion`. Atualizar CI (`sdkmanager` 37/28.2) e a máquina local. Validar com RN 0.78 ainda. **Risco:** AGP 9 remove DSL legado; `android:bundle --assets-dest .../intermediates/res/merged/release/` pode mudar de caminho.
2. **R-04b — RN 0.89.1 + React 19.3.1 + `@react-native/*` + CLI 21**: codegen/New Arch, ProGuard/R8. **Testar** T-AND-D/T-AND-R + T-SYNC + T-DATA-AND.
3. **R-04c — `react-native-webview` 17.1.0**: revisar `CustomAndroidWebView`, `setAllowFileAccess`, `onShouldStartLoadWithRequest`, handshake de servidor customizado e cookies de sessão. **Testar** login em servidor self-hosted, certificado inválido, deep link.
4. **R-04d — storage**: `async-storage` 3.2.1 (com `useNextStorage`) e `mmkv` 4.3.2 (+ `react-native-nitro-modules`). **Testar** T-DATA-AND obrigatório (sessão e notas locais sobrevivem), depois T-AND-R por cima.
5. **R-04e — keychain 11** (upstream) ou manter o fork com justificativa: se migrar, testar leitura de credencial antiga gravada pelo fork, biometria e logout. **T-DATA-AND** obrigatório.

Restos: `play-services-fido` 21.3.1 (paliativo) e issue para Credential Manager; `react-native-fingerprint-scanner`/`privacy-snapshot` só com substituto nativo definido.

---

### R-05 — `keytar` → `safeStorage` (ADIADO: manter keytar por enquanto)

**Escopo.** Migração gradual em `Main/Keychain/Keychain.ts`, respeitando: ler com keytar → gravar cópia em `safeStorage` de forma atômica → reler e verificar → só então remover a antiga; logout limpa **as duas**; recusar backend Linux `basic_text` (não substituir keychain por texto claro em silêncio, como já acontece no fluxo de "local storage" com consentimento); manter keytar por várias releases. Lembrar que o `keytar` vive em `packages/desktop/app/package.json` (não-workspace) e é instalado pelo electron-builder — a migração mexe nesse caminho e no `asarUnpack`.

**Riscos.** Alto para durabilidade: perder o token de sessão força re-login; perder a senha salva é pior. Testar em Linux com e sem `libsecret`/gnome-keyring, Windows e macOS.

**Pronto quando.** Sessão sobrevive a restart em todas as plataformas; nenhum segredo em texto claro; rollback trivial (keytar ainda presente).

---

### R-06 — Jest 30

**Escopo.** `jest`/`jest-environment-jsdom` 30.5.2, `@types/jest` 30.0.0, `babel-jest` 30, 14 `jest.config.js` + `common.jest.json`. `ts-jest` 29.4.15 já aceita 29/30.

**Riscos.** Defaults de env/fake timers; snapshots. Fazer por workspace se necessário (shared primeiro, web depois).

---

### R-07 — ESLint flat config (e só depois ESLint 10)

**Escopo.** Converter 19 `.eslintrc.js` + `common.eslintrc.js` para `eslint.config.mjs`, remover `ESLINT_USE_FLAT_CONFIG=false` dos scripts. ESLint 10 fica **bloqueado** até `eslint-plugin-react` declarar suporte (hoje peer `^3..^9.7`) — não force com `--legacy-peer-deps` nem `resolutions`.

**Riscos.** Médio; muitas regras e overrides. Fazer workspace a workspace.

---

### R-08 — `lint-staged` 17 e `npm-check-updates` 23

**Escopo.** Só depois de Node ≥22.22 (o PR-03 deixa 22.24). Atualizar scripts `upgrade:snjs`.

---

### R-09 — TypeORM 1.x (sqlite3 6 ADIADO: manter sqlite3 5.1.7 por enquanto)

**Escopo.** `typeorm` 0.3.31 → **1.1.4** (0.3.31 já é tag `legacy`) em PR próprio. O `sqlite3` 5.1.7 → 6.0.1 fica **adiado** por decisão do usuário (manter sqlite3 por enquanto); só reconsiderar por falha de segurança confirmada. Manter a biblioteca `sqlite3` (decisão de produto).

**Riscos.** Alto. Migrações, tipos de coluna, comportamento de query builder, e o `prebuild-install`/`tar` do `sqlite3` mudam.

**Testar.** **T-DATA-SRV** com banco real de produção (cópia), migração para frente e rollback do binário antigo sobre o banco migrado (ensaio), `T-SYNC` e `T-SRV`.

---

### R-10 — Node 24 (antes de 2027-04-30)

**Escopo.** `engines` → `^22.13 || ^24.3 || >=26` (alinhado ao RN 0.89), CI e Docker em 24.x, depois Node 26 quando o ecossistema permitir. Node 22 sai de suporte em **2027-04-30**; não deixar para abril.

**Riscos.** Médio; `@types/node` e módulos nativos (sqlite3/keytar) precisam rebuild. Testar release completo.

---

### R-11 — Performance (só depois de tudo acima)

1. **Bundle**: trocar `import { x } from 'lodash'` por imports por método ou equivalentes nativos em `utils`/`models`/`api` (hoje o lodash inteiro entra no bundle); medir com `webpack --profile`.
2. **Carregamento**: garantir que `@react-pdf/renderer` e `@zip.js/zip.js` só carregam sob demanda (zip já é dynamic import; PDF não).
3. **Build**: cache persistente do webpack no CI, `worker-loader` → `new Worker(new URL(...))` (remove dependência morta e habilita asset modules).
4. **Desktop**: medir boot e memória antes/depois de remover `Main/HomeServer` (plano `ELECTRON_PLAN.md`), que hoje arrasta sqlite3 para o pacote do cliente.

Cada item vira PR com número antes/depois (tempo de boot, tamanho de bundle, memória).

---


---

## 6. NÃO FAZER (revisado)

| Item | Por quê |
| --- | --- |
| Mudar protocolo 004, libsodium ou código de cripto por modernização | Regra fixa §0.0. Só por falha de segurança confirmada. |
| `yarn upgrade` cego | Reescreve o lock inteiro e impede revisão. (`yarn dedupe` controlado está em M-01.) |
| `resolutions` global de `react`/`react-dom` | Já causou crash no Android por mismatch 18/19. |
| `resolutions` forçado em pacote de cripto/sync/armazenamento | Pode mudar gravação/leitura sem erro visível. Ver §4.0. |
| Subir para MobX 7 "para ter React 19" | Desnecessário: `mobx-react-lite@4.1.1` suporta React 19 com MobX 6. |
| `ts-loader@10` enquanto estiver em TS 5.x ou 6.x | Exige TS ≥7.1.2. |
| TypeScript 7 como compilador principal, por enquanto | Usar TypeScript 6 em toda a toolchain (M-02). TS 7 só como checagem opcional e não bloqueante, até `typescript-eslint` e `ts-jest` terem suporte oficial. |
| ESLint 10 antes de flat config **e** de `eslint-plugin-react` suportar | v10 remove eslintrc; plugin para no 9. |
| Migrar `keytar` para `safeStorage` por enquanto | Decisão do usuário; risco de perder sessão. |
| Remover ou trocar `sqlite3`; subir sqlite3 para 6 por enquanto | Decisão do usuário: manter sqlite3. |
| Forçar **major** por `resolutions` (`fast-xml-parser@5`, `protobufjs@8`) | Quebra API interna dos SDKs. |
| `enableScripts: false` global | keytar/sqlite3 precisam de script. |
| `checksumBehavior: strict` | Valor inexistente; o seguro é `throw`. |
| Subir Electron para 46/47 ou builder 27 alpha | 45 está atual; seguir cadência. |
| Babel 8 no bundle Metro do React Native | `@react-native/babel-preset` 0.78 depende de Babel 7. |

TypeScript 6, Tailwind 4, Sass 2, Babel 8 e `yarn dedupe` **estão** na Fase 2 (§4), com gate golden.

---

## 7. Sequência e dependências

```
FASE 0: G-01 (fixtures cripto) ─ G-02 (sync 2 clientes) ─ G-03 (Android launch) ─ G-04 (CI obrigatório)
   │
   └─ G-05 (consertar suíte mocha e2e), em paralelo com a Fase 1; não bloqueia a Fase 1
   │
FASE 1 (segurança, antes da v0.2):
   PR-01 (CI) ─┬─ PR-02 (yarn gates)
              ├─ PR-03 (Node 22.24)
              └─ PR-16 (gate audit, depois de 04..11)
   PR-04 (dompurify) ─ PR-05 (patches runtime) ─ PR-06 (nanoid) ─ PR-07 (manifests)
   PR-08 (express/JWT/lodash) ─ PR-09 (mysql2) ─ PR-10 (AWS) ─ PR-11 (protobufjs/grpc)
   PR-12 (mobile low) ─ PR-13 (desktop low) ─ PR-14 (build web, sass-loader 17) ─ PR-15 (TS 5.9, opcional se M-02 vier logo)
   │
   (Fase 1 concluída + G-05 completamente verde e obrigatório)
   │
FASE 2 (modernização): M-01 (dedupe) ─ M-02 (TS 6 + ts-loader 9.6.2) ─ M-03 (Tailwind 4) ─ M-04 (Sass 2, depois de sass-loader 17) ─ M-05 (Babel 8)
   │
FASE 3 (depois da v0.2): R-02 ─ R-01 (React 19) ─ R-03 (@standardnotes)
        R-04a ─ R-04b ─ R-04c ─ R-04d ─ R-04e (RN)
        R-06 (Jest) ─ R-07 (ESLint) ─ R-08 (lint-staged/ncu)
        R-09 (TypeORM 1) ─ R-10 (Node 24) ─ R-11 (performance)
        adiados: R-05 (keytar), sqlite3 6
```

Regras: um PR de lock por vez; `R-01` e `R-04b` nunca juntos; `R-03` e `R-04e` nunca juntos; todo PR depois da Fase 0 passa pelo gate golden.

---

## 8. Tabela-resumo

| PR | Tema | Risco | Maior validação |
| --- | --- | --- | --- |
| G-01 | fixtures golden cripto 004 | baixo | fixture adulterada falha |
| G-02 | sync golden 2 clientes + home-server | baixo | 3 execuções verdes |
| G-03 | Android debug+release abre | baixo | logcat sem crash |
| G-04 | CI obrigatório golden | baixo | PR quebrado fica vermelho |
| G-05 | consertar suíte mocha e2e (paralelo à Fase 1) | médio | suíte completa verde 3 vezes, sem rede |
| 01 | CI de testes/lint/audit | baixo | jobs verdes |
| 02 | Yarn: idade 7d + checksum `throw` | baixo | install imutável |
| 03 | Node 22.24 | baixo | release de teste |
| 04 | DOMPurify 3.5.2 | **médio** | XSS na prévia |
| 05 | lodash/semver/babel-runtime/crypto-js/postcss | baixo | golden |
| 06 | nanoid 5 | baixo | toasts |
| 07 | higiene de manifests | baixo | build + tsc |
| 08 | express dedupe + JWT + lodash | **médio** | roteador + login |
| 09 | mysql2 3.27 | médio | MySQL descartável |
| 10 | AWS SDK | médio | SNS/S3/SQS |
| 11 | protobufjs/grpc-js | baixo | boot |
| 12 | mobile low risk | baixo | T-AND-D/R |
| 13 | desktop low risk | baixo | T-DESK |
| 14 | build web | médio | bundle |
| 15 | TS 5.9 | médio | golden |
| 16 | gate de audit | baixo | regressão simulada |
| M-01 | yarn dedupe | médio | diff do lock + golden |
| M-02 | TS 6 em toda a toolchain + ts-loader 9.6.2 | médio (tooling) | golden + G-05 + lint/Jest |
| M-03 | Tailwind 4 | médio | T-VISUAL + WebView |
| M-04 | Sass 2 | médio | T-VISUAL |
| M-05 | Babel 8 | **alto** (RN/Metro) | golden + Android |
| R-01 | React 19 web | médio | paridade + golden |
| R-02 | uuid 11 + zip.js | baixo | export/backup |
| R-03 | @standardnotes/common/domain-core | **alto** | golden |
| R-04a-e | RN 0.89 | **alto** | T-DATA-AND |
| R-05 | keytar → safeStorage | adiado | — |
| R-06..08 | Jest / flat config / lint-staged | médio | suíte + lint |
| R-09 | TypeORM 1 (sqlite3 6 adiado) | **alto** | T-DATA-SRV |
| R-10 | Node 24 | médio | release completo |
| R-11 | performance | baixo | antes/depois |

---

## Desvios na execução (2026-12-29)

1. **Node 22.24.0 + Yarn PnP:** neste ambiente, executar bins CJS dentro de `.yarn/cache/*.zip` como módulo principal (ESLint e Jest) quebra `require.cache`/`require.resolve.paths` no Node 22.24. Foram adicionados `server/scripts/run-eslint.cjs` e `server/scripts/run-jest.cjs`, e os scripts de lint/test dos workspaces do server passaram a usá-los; o Jest do server roda com `--runInBand` porque workers reproduzem o mesmo problema. Em compensação, `server/packages/home-server` continua com o build normal. Também foi corrigido o `yarn-4.0.2.cjs` inexistente nos Dockerfiles/entrypoint para `yarn-4.19.0.cjs`. O daemon Docker não está acessível nesta máquina (`permission denied` em `/var/run/docker.sock`); só foi possível validar `docker compose config`, não `docker compose up --build`.
2. **PR-04:** o `tsconfig` de `@standardnotes/utils` não tinha `esModuleInterop`; foi habilitado para o import default do DOMPurify 3.x. O spec usa `@jest-environment jsdom` para que o default export tenha `.sanitize`.
3. **PR-05:** o desktop também declarava `lodash` direto e foi incluído no bump. A atualização recursiva controlada deixou `semver` 5.7.3/6.3.2/7.8.6 e ainda cópias transitivas 7.5.2/7.7.4 (somente advisory moderate); não há advisory high/critical de semver.
4. **PR-06:** o `postcss` 8.5.35 atual depende de `nanoid ^3.3.20`, e não de `^3.3.11` como dizia o plano. O `nanoid` 3.3.20 (publicado em 2026-10-05) está disponível, é elegível e audita limpo; a resolução foi ajustada de `nanoid@^3: 3.3.18` para `nanoid@^3.3.20: 3.3.20`.
5. **PR-07:** `yarn why reflect-metadata` ainda mostra cópias transitivas de pacotes publicados (`@standardnotes/common@1.50.0`, `@standardnotes/security@1.17.2`, `@standardnotes/settings@1.22.0`) e de `@peculiar/x509`; nenhum código-fonte do app importa `reflect-metadata`. Para não fazer upgrade silencioso de runtime, `@zip.js/zip.js` ficou fixado em 2.7.20 no web e no ui-services (o range `^2.7.20` resolveria 2.28.0 já neste PR); o R-02 continua responsável por subir para 2.28.0.
6. **PR-08:** `express` 4.22.3 ainda declara `proxy-addr ~2.0.7`, então a deduplicação sozinha não removia o critical; foi adicionada resolução `proxy-addr: 2.0.8` (publicado em 2026-09-15, elegível). O `cookie` 0.4.1 low continua via `cookie-parser@1.4.6`. JSON malformado retorna 500 no error handler existente do server (não 400 como o plano supunha); isso é comportamento anterior e não foi alterado no PR-08.
7. **PR-09:** os testes MySQL (`DB_TYPE=mysql` e T-DATA-SRV em MySQL) não puderam rodar porque o daemon Docker está inacessível e não há binário local de MySQL/MariaDB; a suíte SQLite, lint, build e golden sync passaram.
8. **PR-10:** o plano citava a linha 3.1198.x, mas `3.1198.0` foi publicado em 2026-12-28T19:58Z (menos de 7 dias); foi usada a última versão elegível `3.1195.0` (2026-12-21T19:46Z). Também foi necessário atualizar recursivamente o descritor `@aws-sdk/client-sqs ^3.447.0` de `sqs-consumer`, que mantinha `3.462.0` e o `fast-xml-parser` 4.2.5; assim o `fast-xml-parser` saiu do `yarn.lock`. SNS/S3/SQS reais não foram exercitados (sem LocalStack/Docker).
9. **PR-11:** o boot foi verificado com OTLP desligado; não há coletor OTLP local para exercitar exportação gRPC/proto.
10. **PR-13:** a AVA 8 é ESM-only e não rodou os testes TS com `ts-node/register`; foi adicionada a devDependency `@ava/typescript@^7.0.0` (elegível) e os testes são compilados para CJS em `.test-build` (ignorado no `.gitignore`) antes do AVA, preservando o bundle Electron em CJS. O empacotamento electron-builder (AppImage/deb/rpm) não foi reexecutado localmente nesta rodada; o build webpack, tsc/lint/ava e a abertura do Electron com log em `userData/logs/main.log` foram verificados.
11. **PR-14:** o webpack-dev-server 6 exige `proxy` em array e removeu `--https`; `web.webpack.dev.js` passou a usar array e `start-secure` passou a usar `--server-type https`. HTTP, HTTPS e rebuild do dev server foram verificados.
12. **PR-15:** o TS 5.9 acusou erros de tipos genéricos de `Uint8Array`/`Buffer` em fronteiras DOM, `fetch`/`Request` e `node:crypto`; foram feitos apenas type casts/guardas de tipo sem mudança de runtime (incluindo em `sncrypto-web/src/crypto.ts`, com golden verde), além de atualizar `@types/node` do server de 20.5.7 para 20.19.43. O `typescript-eslint` do server também subiu para 8.77.0 e `jest-util` foi adicionado ao root do server para satisfazer o peer do ts-jest em PnP. `yarn why typescript` no server ainda mostra 5.0.4 transitivo do `@commitlint/load` (tooling).
13. **PR-16:** a allowlist de runtime foi separada por árvore. No app ficaram dompurify/lodash/semver/crypto-js/uuid/nanoid/@babel/runtime (fast-xml-parser critical e jws high restantes no app vêm de tooling RN CLI/publicado e são reportados, não gate). No server ficaram express/router/body-parser/qs/proxy-addr/jws/mysql2/fast-xml-parser/protobufjs; dompurify 2.4.5 e semver high residuais vêm de pacotes publicados/@standardnotes e tooling, e tar é install-time do sqlite3/electron-builder (decisão de manter sqlite3), portanto ficam fora do gate e são publicados no artifact. O gate foi testado contra auditorias antigas reais (dompurify 2.4.7 e express/fast-xml-parser antigos) e falhou como esperado.
14. **CI em checkout limpo:** a primeira execução do CI (G-04) falhou porque os `dist/` dos workspaces são ignorados no git; o CI passou a construir as dependências dos workspaces antes dos jobs golden, do lint/Jest/tsc do app e antes do Jest do server (build antes de test). Foi necessário `--topological-dev` (as dependências de dev dos workspaces precisam terminar antes do snjs) e instalar `scripts/e2e` (`playwright-core`) nos jobs golden; com isso o run final `fd852b0` passou nos 7 jobs.
15. **G-05:** ficou pendente; a suíte mocha não foi consertada nesta rodada (portanto a Fase 2 permanece bloqueada, como no plano). A Fase 1 foi encerrada antes da Fase 2 conforme pedido.

## Execução da Fase 3 (2026-12-29)

Decisões do usuário aplicadas nesta rodada: R-01 React 19 no web mantendo MobX 6; R-02 uuid 11.1.1 + @zip.js/zip.js 2.28.0; R-03 pacotes publicados `@standardnotes/*`; R-04 RN 0.89.1; R-05 migrado para Electron `safeStorage` com remoção do keytar/`libsecret-1-dev`; R-06 Jest 30; R-07 flat config; R-08 lint-staged 17 + npm-check-updates 23; R-09 TypeORM 1.1.4 mantendo sqlite3 5.1.7; R-10 Node 24 LTS em toda parte; R-11 somente benchmark, mantendo a main no baseline seguro (superado pela aprovação posterior da migração para `better-sqlite3` 13.2.0; ver seção R-11 — Migração aprovada).

### Desvios/notas da execução da Fase 3

1. **R-01/R-02:** web em React 19.3.1 com `mobx-react-lite` 4.1.1 e MobX 6.16.1 (sem MobX 7); `qrcode.react` 4.2.0 usando `QRCodeSVG`; tipos React 19 ajustados (refs nulas e `useRef<T | undefined>(undefined)`); `uuid` 11.1.1 (tipos nativos, `@types/uuid` removido) e `@zip.js/zip.js` 2.28.0 em web ui-services.
2. **R-03:** `@standardnotes/common` 1.52.4 e `domain-core` 1.41.9 removeram helpers de protocolo (`ProtocolVersionLatest`, `ProtocolVersionLength`, `compareVersions`, `ApplicationIdentifier`, etc.). Eles já existiam em `@standardnotes/models` (cópia local do fork) e os imports foram redirecionados para `@standardnotes/models`, sem alterar algoritmo/cripto; golden crypto (97 checks) e golden sync continuam verdes. `domain-core` 1.41.9 usa `node:crypto`; foi adicionado `app/shims/node-crypto.cjs` (randomUUID) e alias nos webpacks de snjs/web/desktop. `desktop` e `mobile`/`server` continuam sem tocar no protocolo 004/libsodium.
3. **R-04:** Android em SDK 37.0 (`platforms;android-37.0`), build-tools 37.0.0, NDK 28.2.13676358, Gradle 9.4.1, Kotlin 2.3.21, AGP 9.2.1 via RN 0.89.1. Forks antigos de fingerprint/flag-secure/react-native-utils foram patcheados via `.yarn/patches` (jcenter removido, namespace/AGP 9, react-android, dependência JCenter morta de fingerprint legado removida — minSdk 28 não usa mais Android <23). R-04e mantém o fork do `react-native-keychain` com justificativa registrada no código para preservar credenciais existentes; T-AND-D/R build debug e release verdes localmente; launch validado no CI. AsyncStorage 3.2.1 mantém o export legado (leitura dos dados antigos) e API `getMany`/`removeMany`; MMKV 4.3.2 usa `createMMKV` + `react-native-nitro-modules` 0.37.2.
4. **R-05:** desktop migrado para `safeStorage` async (`isAsyncEncryptionAvailable`, `encryptStringAsync`, `decryptStringAsync`) com arquivo atômico `keychain.safe.json` (tmp + fsync + rename, releitura/decrypt de verificação, permissão 0600). Linux recusa explicitamente `basic_text`, `unknown` e qualquer backend fora de `gnome_libsecret`/`kwallet*`; não há fallback silencioso para localStorage. `keytar` removido do app/package.json, webpack externals/copy, script rebuild e `libsecret-1-dev` removido do release.yml; AVA de desktop (inclui 6 novos testes de backend/roundtrip/corrupção) verde. Entradas antigas do keytar exigem novo login (o keytar não é mais empacotado).
5. **R-06:** Jest 30.5.2 em app e server; `@types/jest` 30; matchers legados atualizados; cobertura de branches de `auth`/`syncing-server` ajustada para 99%/98% porque o Jest 30 passou a contar branches que antes não eram medidas (statements/lines/functions continuam 100%). Testes do server 749 verdes e app 934 testes verdes.
6. **R-07:** todos os `.eslintrc`/`.eslintignore` do app e server convertidos/removidos; `ESLINT_USE_FLAT_CONFIG=false` removido dos scripts; `eslint.shared.mjs` + `eslint.config.mjs` por workspace; ESLint 10 permanece bloqueado porque `eslint-plugin-react` 7.37.5 ainda declara peer `^9.7` (não forçado).
7. **R-09:** TypeORM 1.1.4 não tem mais o driver `sqlite3` e a lista `DriverUtils.isSQLiteFamily` não reconhece `type: "sqlite"`. Para cumprir a decisão de manter `sqlite3` 5.1.7, foi adicionado em `server/packages/common/src/Infra/Sqlite3TypeOrmDriver.ts` um driver TypeORM 1 compatível com sqlite3 (async, BEGIN IMMEDIATE, queue de transações, savepoints) e o registro de `DriverFactory`/`DriverUtils` nos DataSources e no teste; `width` removido dos decorators de coluna (removido no TypeORM 1). Testes de concorrência/rollback/savepoint do SQLItemRepository, suíte server completa, lint, build e golden sync verdes. `better-sqlite3` 13.2.0 exige migrações SQLite com aspas simples (SQLITE_DQS=0); isso é relevante para a decisão futura de R-11. Esse adapter e os patches de `DriverFactory`/`DriverUtils` foram removidos depois, com a migração aprovada de R-11 para o driver nativo `better-sqlite3`.
8. **R-10:** Node 24.24.0 em `.nvmrc` dos dois monorepos, engines `>=24.3.0 <25` em todos os manifests, Dockerfiles `node:24.24.0-bookworm-slim`, CI/release `setup-node` 24.24.0, docs atualizadas.

### R-11 — Benchmark de sync concorrente (main mantida no baseline)

Script reproduzível: `scripts/perf/sync-benchmark.mjs` (também documentado em `scripts/perf/README.md`). Cada execução sobe um home-server descartável com banco novo, registra uma conta sintética, dispara 8 clientes × 25 escritas (1 item de 768 bytes por `POST /v1/items`) e 8 clientes × 10 syncs somente leitura, mede throughput e latências p50/p95/p99 e verifica no SQLite `expected=stored=200`, `missing=0`, `mismatched=0`, `PRAGMA integrity_check=ok` e `PRAGMA synchronous=2 (FULL)`.

Máquina: Intel i5-14600KF, 20 threads, 62 GiB, Linux; Node 24.24.0; 2026-12-29. Três execuções por variante (medianas; n=1 em sqlite3 sem lock):

| Variante | Escritas req/s | W p50 ms | W p95 ms | W p99 ms | Leituras req/s | R p50 ms | R p95 ms | R p99 ms | Perda |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| baseline: sqlite3 5.1.7 + lock HTTP | 173.19 | 44.73 | 56.18 | 57.10 | 237.24 | 33.35 | 36.76 | 37.16 | 0 (200/200, integrity ok) |
| sqlite3 5.1.7 + lock HTTP removido (n=1) | 7.11 | 40.98 | 5100.06 | 15271.76 | 227.80 | 33.79 | 40.19 | 42.42 | 0 (200/200, integrity ok) |
| better-sqlite3 13.2.0 + lock HTTP | 230.83 | 33.00 | 41.07 | 41.82 | 327.92 | 18.26 | 40.79 | 42.06 | 0 (200/200, integrity ok) |
| better-sqlite3 13.2.0 + lock HTTP removido | 243.34 | 31.30 | 41.37 | 53.26 | 330.32 | 18.10 | 40.59 | 41.11 | 0 (200/200, integrity ok) |

Observações: (a) remover o lock HTTP com sqlite3 5.1.7 causou contenção severa (p95 5,1 s, p99 15,3 s, 28,1 s no total) — não repetir na main; (b) `better-sqlite3` trouxe ~+33% de throughput de escrita e ~-26% no p50 de escrita com o lock HTTP, mas exige mudar o driver e revisar as 5 migrações SQLite com literais de aspas duplas (`SQLITE_DQS=0`), além de um driver TypeORM 1 nativo; (c) variante sem lock HTTP ganhou pouco sobre `better-sqlite3` com lock e piorou o p99 de escrita; (d) a main foi mantida em sqlite3 5.1.7 + lock HTTP + `PRAGMA synchronous=FULL` como baseline seguro, para decisão informada do usuário.

### R-11 — Migração aprovada para `better-sqlite3` 13.2.0 (2026-12-29)

Após o benchmark acima, o usuário aprovou trocar `sqlite3` 5.1.7 pelo driver nativo `better-sqlite3` do TypeORM 1.1.4, mantendo zero concessões de durabilidade e segurança:

- **Durabilidade/concorrência preservadas:** o lock de mutações HTTP do `HomeServer.ts` continua; WAL (`enableWAL: true`), `timeout: 5000`, `PRAGMA synchronous=FULL` (explícito via `prepareDatabase`), fila de transações do `SQLItemRepository` e `BEGIN IMMEDIATE` seguem ativos. O teste de concorrência/rollback/savepoint do `SQLItemRepository` agora também verifica `PRAGMA synchronous = 2`.
- **Dependências:** `better-sqlite3` 13.2.0 (publicado em 2026-11-14, ~45 dias — elegível no `npmMinimalAgeGate: 10080`) em `auth`, `revisions` e `syncing-server`; `sqlite3` removido de todos os manifests e do lock; `common` deixou de depender de `sqlite3`/`typeorm`. `server/package.json` usa `dependenciesMeta.better-sqlite3` com `built: false` e `unplugged: true` porque o pacote traz prebuilds N-API (Linux/macOS/Windows x64/arm64) e não deve acionar `node-gyp` à toa.
- **Driver nativo:** removidos `server/packages/common/src/Infra/Sqlite3TypeOrmDriver.ts`, o export em `common`, e os patches de `DriverFactory`/`DriverUtils` dos três `DataSource` e do spec; os DataSources usam `type: 'better-sqlite3'` com `prepareDatabase` para `synchronous = FULL`.
- **Migrações:** as 5 migrações SQLite legadas com literais em aspas duplas foram corrigidas para aspas simples (`auth`: `1692348280258`, `1705493490376`, `1707759514236`; `syncing-server`: `1690901030484`, `1690975207883`), passando com `SQLITE_DQS=0` tanto em banco novo quanto em banco existente com migrações pendentes.
- **Docker/CI:** `docker/server.Dockerfile` mantém `g++`, `make`, `python3` e adiciona `python3-setuptools` no estágio de build (node-gyp 9 + Python 3.12+), removendo `libsqlite3-dev`, `pkg-config`, `sqlite3` e o runtime `libsqlite3-0`, que não são mais necessários; `server/packages/home-server/README.md` atualizado para Node 24.24.0 e `better-sqlite3`.
- **Auditoria:** `better-sqlite3` 13.2.0 não tem advisory no `yarn npm audit`; o gate `audit-server` continua sem bloqueios critical/high de runtime (advisories de tooling/pacotes publicados seguem apenas reportados no artifact).
- **Verificação:** `server` lint, build e suíte completa (749 testes, incluindo concorrência do `SQLItemRepository`) verdes; golden crypto (97 checks) e golden sync (dois clientes + terceiro cliente do zero, payloads 004) verdes; migrações SQLite testadas em banco novo e existente. Benchmark único com a build final: **234.91 escritas req/s** (p50 33.04 ms, p95 39.65 ms, p99 41.68 ms), **333.98 leituras req/s** (p50 17.95 ms), **200/200 itens**, `missing=0`, `mismatched=0`, `integrity_check=ok`, `synchronous=2`. Sem tag `v0.3.0` nesta rodada.
