# Retro Notes — plano de performance

## Objetivo

Melhorar carregamento, uso de memória e resposta percebida do Retro Notes começando pelo cliente web, porque o mesmo `dist` abastece navegador, Docker, Android WebView e qualquer casca desktop futura.

Não alterar encryption, `sncrypto-*`, `snjs`, SyncService, protocolo 004, banco SQLite ou lógica de autenticação. Não criar branch, commit ou push sem pedido explícito. Trabalhar em `/home/aquasp/Projects/retro-notes`, branch `main`, a partir do commit `7615371`.

Os "PRs" abaixo são unidades de trabalho e revisão. Elas só viram commits/PRs no GitHub quando o usuário pedir.

## Status (2026-12-28)

Executado a partir de `7615371`, sem commit. Números medidos nesta máquina, com
Podman no lugar do Docker Engine.

| Unidade | Estado | Evidência |
| --- | --- | --- |
| PR0 | feito | `scripts/perf/environment.md`; stack pelo socket do Podman; Android SDK 36 + NDK + JDK 17 + emulador e Tauri CLI instalados e verificados |
| PR1 | feito, com ressalva | `scripts/perf/baseline.json`; startup 348 ms (345–354), heap 19,7 MB, RSS 1,13 GB, sync 9,7 ms, 3 amostras. O E2E desta rodada cobre registro, nota, tag, varredura de UI e restart; 2FA, exportação e tema não foram reexecutados |
| PR2 | feito | `app.js` 3.174.186 → 756.635 bytes brotli (23,8%) e 855.350 gzip (27,0%); `304` confirmado; E2E passa; startup 348 → 354 ms, dentro da meta de 5% |
| PR3 | estudo | `scripts/perf/bundle-findings.md`; nenhum lote seguro chega a 5%, então não houve remoção |
| PR4 | não iniciado | depende do PR3 e a meta de 15% é inalcançável com o bundle atual; registrado como estudo no PR3 |
| PR5 | feito como smoke test | APK universal de 142,8 MB; startup 458 ms (417–499) e PSS 162,8 MB em 3 amostras; registro, nota e reload passam no WebView contra o servidor local. Sem PR3/PR4 não existe contraste de bundle para medir |
| PR6 | protótipo: performance passa, segurança falha | Tauri 12,5 MB de binário, 540 MB de RSS e 235 ms de startup; Electron 916 MB e 259 ms. RAM 41% menor, startup empatado. O WebView do Tauri roda sem sandbox, com CSP nulo e carregando URL remota; o renderer do Electron tem Seccomp 2 e namespaces próprios. Não portar ainda. `scripts/perf/desktop-findings.md` |
| PR7 | Electron 45 no cliente desktop | feito no working tree | 35.2.0 → 45.8.2: startup 981 → 708 ms (-28%), CPU até pronto 1370 → 1060 ms (-23%), CPU idle 1,28% → 0,97% (-24%), RSS e disco estáveis. Sandbox, isolamento e CSP mantidos; renderer com Seccomp 2. Buffer polyfill necessário. Login HTTP self-host segue bloqueado por cookie. `scripts/perf/desktop-findings.md` |

As metas de 5% (PR3), 15% (PR4), 50% (PR2) e 25% (PR6) eram hipóteses. As de
PR2 e PR6 se confirmaram. As de PR3 e PR4 não se sustentaram com o bundle atual
e ficam registradas como alvos a revisar, não como critério para forçar código.

## PRs em ordem de landing

| PR | Nome | Depende de | Base | Gate de revisão |
| --- | --- | --- | --- | --- |
| PR0 | Ambiente e viabilidade das toolchains | nenhum | `main` `7615371` | sim |
| PR1 | Baseline e harness de medição | PR0 web apto | PR0 | não |
| PR2 | Compressão e cache no servidor web Node | PR1 | PR1 | não |
| PR3 | Corte de imports e código morto do bundle web | PR1 | PR1, em paralelo com PR2 | sim |
| PR4 | Lazy loading com preservação dos atalhos globais | PR3 | PR3 | sim |
| PR5 | Validação de performance no Android React Native | PR0, PR2, PR3, PR4 | integração de PR2+PR3+PR4 mais o mesmo patch de teste do PR0 | sim |
| PR6 | Protótipo Tauri mínimo para decisão de desktop | PR0, PR4 | PR4 | sim |

Dependências:

```text
PR0 ──> PR1 ──> PR2 ──────────────┐
  └────> PR3 ──> PR4 ──┬──────────┴──> PR5
PR0 ────────────────────┴──────────────> PR6
```

PR5 inclui PR2 para medir a integração final, mas a compressão HTTP não muda os arquivos locais do WebView e não conta como ganho de APK. PR0 pode bloquear PR5 ou PR6 sem bloquear os PRs 1 a 4. Bloqueio de toolchain não conta como passe.

## PR0 — Ambiente e viabilidade das toolchains

- [ ] Depende de: nada.
- [ ] Arquivos: `scripts/perf/environment.md` e, para o harness, `scripts/perf/package.json` com `playwright-core` e lockfile. Não alterar código de produto.
- [ ] Mudança: descobrir os bloqueios de ambiente antes dos PRs caros:
  - registrar OS, CPU, RAM, versões de Node, Docker/Podman, Chromium, Java, Android SDK/NDK, Rust e Cargo;
  - testar o runtime de containers disponível. Se o Docker daemon não estiver acessível, registrar o comando com Podman/DOCKER_HOST e usá-lo em todos os PRs;
  - instalar o harness pinado em `scripts/perf` e abrir a stack em Chromium headless;
  - tentar `yarn bundle:web` e um build Android de debug no código base, salvando os comandos e logs;
  - verificar a disponibilidade de Rust, Cargo e WebKitGTK para Tauri. Em um probe temporário fora do git, carregar o `dist` web e testar `window.location.origin`, `crypto.subtle`, IndexedDB, localStorage e `fetch` para o home-server Docker;
  - registrar explicitamente o que ficou VERIFICADO, BLOQUEADO ou NÃO VERIFICADO.
- [ ] Resultado visível: relatório de ambiente com comandos reproduzíveis, versões e blockers. PRs de web podem seguir se Docker/Podman e Chromium estiverem aptos.
- [ ] Verificação:
  - [ ] unit: `npm ci --prefix scripts/perf` e `node --check` dos scripts do harness.
  - [ ] live: stack Docker ou Podman responde em `http://localhost:8080`; Chromium abre a aplicação; probe Tauri registra os recursos da WebView.
  - [ ] perf: nenhum número de performance é exigido. Um build Android ou probe Tauri falho vira blocker para PR5/PR6, não para PR1 a PR4.

## PR1 — Baseline e harness de medição

- [ ] Depende de: PR0 com runtime de containers e Chromium funcionando. Se Android/Tauri estiverem bloqueados, isso não altera a baseline web.
- [ ] Arquivos: `scripts/perf/measure-web.mjs`, `scripts/perf/README.md`, `scripts/perf/baseline.json` e adaptação dos E2E já usados para `scripts/e2e/`. Nenhum artefato grande no git.
- [ ] Mudança: criar script e comandos reproduzíveis para medir a aplicação real:
  - usar `PERF_BASE_URL`, com padrão `http://localhost:8080`, e o `playwright-core` pinado em `scripts/perf`;
  - construir o web antes da medição, subir a stack com o runtime do PR0 e confirmar que o `app.js` servido tem o mesmo SHA-256 do `dist` de `app/packages/web`;
  - medir bytes efetivamente recebidos por GET com `Accept-Encoding: identity`, `gzip` e `br`, sem reaproveitar cache entre execuções;
  - registrar tamanho total de `dist` e dos locales;
  - medir `startup_ms` com cache frio, desde `page.goto` até a lista de notas e o editor estarem prontos em uma sessão autenticada;
  - medir `js_heap_bytes` por CDP e `browser_rss_bytes` somando a árvore de processos do Chromium depois de 60 segundos em idle;
  - medir `sync_response_ms` entre uma edição de nota e a resposta bem-sucedida de `POST /api/v1/items`, com método e endpoint documentados;
  - fazer três execuções por métrica e guardar mediana, mínimo e máximo em `scripts/perf/baseline.json`, com commit, imagem/container, Chromium, OS, CPU, RAM e timestamp;
  - adaptar `scripts/e2e/retro-notes-flow.mjs` para rodar o fluxo completo de registro, nota, tag, histórico de sessão, 2FA, exportação, tema, restart e varredura de UI, limpando os dados de teste ao final.
- [ ] Resultado visível: comando único de baseline e comando único de E2E documentados; `baseline.json` pequeno e comparável entre PRs.
- [ ] Verificação:
  - [ ] unit: `node --check scripts/perf/measure-web.mjs scripts/e2e/retro-notes-flow.mjs` e testes dos parsers/formatadores sem Chromium.
  - [ ] live: três execuções contra a stack construída a partir de `7615371`; E2E completo passa.
  - [ ] perf: falha se a dispersão entre execuções passar de 15% sem explicação. Repetir até cinco vezes; se continuar instável, registrar o ambiente como NÃO VERIFICADO em vez de esconder a variação.

## PR2 — Compressão e cache no servidor web Node

- [ ] Depende de: PR1.
- [ ] Arquivos: `docker/web/server.mjs` e `docker/web/server.test.mjs`. Se o servidor não puder ser importado sem abrir porta, separar a criação do servidor HTTP de `server.listen()` no mesmo arquivo ou em `docker/web/server-app.mjs`.
- [ ] Mudança: entregar assets com menos bytes e revalidação segura, sem dependências externas:
  - usar `zlib` para brotli e gzip de forma assíncrona, com fallback sem compressão para arquivos pequenos, já comprimidos ou clientes sem suporte;
  - limitar o cache de buffers comprimidos em memória por tamanho, sem manter buffers grandes sem limite;
  - enviar `Content-Encoding`, `Vary: Accept-Encoding` e `Content-Length` coerentes, inclusive em `HEAD`;
  - gerar ETag por representação, incluindo o encoding, para que gzip e brotli não compartilhem ETag indevidamente;
  - manter `Cache-Control: no-cache` com ETag/Last-Modified nos arquivos de nome fixo, como `app.js`, `app.css` e `index.html`; `config.js` usa `no-store`; cache longo/imutável só se houver nome ou query com hash de conteúdo;
  - responder `304` com os headers de validação cabíveis e manter proxy `/api`, rewrite de cookie, limite de corpo, headers de forwarding e healthcheck;
  - não introduzir suporte a Range neste PR.
- [ ] Resultado visível: `app.js` chega comprimido quando há suporte, a segunda requisição condicional retorna `304`, e um rebuild que muda o conteúdo invalida o ETag antigo.
- [ ] Verificação:
  - [ ] unit: `node --test docker/web/server.test.mjs` cobrindo br/gzip/identity, ETag por encoding, `Vary`, HEAD, 304, no-store de config, no-cache de app.js/app.css, proxy e limite de corpo.
  - [ ] live: rebuild da imagem web e E2E completo de `scripts/e2e/retro-notes-flow.mjs`, incluindo restart do `server` e login em contexto novo.
  - [ ] perf: medir GET, não HEAD, com `Accept-Encoding: br` e `identity` contra `baseline.json`. Falha se não houver brotli, se os bytes brutos de `app.js` passarem de 50% do raw baseline, se a segunda requisição condicional não retornar `304`, ou se um arquivo alterado continuar servindo o conteúdo antigo. O ganho de startup no localhost é informativo, com teto de regressão de 5%.

## PR3 — Corte de imports e código morto do bundle web

- [ ] Depende de: PR1; pode andar em paralelo com PR2.
- [ ] Arquivos esperados: `app/packages/web/src/javascripts/**` e, se necessário, `app/packages/web/web.webpack.config.js` apenas para análise/chunks. Não alterar `app/packages/snjs`, `app/packages/encryption`, `app/packages/sncrypto-*`, `app/packages/services`, servidor ou sync.
- [ ] Mudança: gerar stats do webpack e retirar do grafo inicial somente módulos comprovadamente sem entrada na UI atual, em lotes pequenos:
  - candidatos a investigar: `PremiumFeaturesModal`, `PurchaseFlow`, `UpgradePrompt`, `NoSubscriptionBanner`, telas de Vaults/Listed/Moments/SmartViews/Plugins, Account/Files, Account/Subscription e fluxos de editores antigos;
  - antes de cada corte, confirmar imports ativos e remover juntos o componente, seus registros e imports órfãos;
  - guardar stats e comparação fora do git, com o mesmo comando de build e o mesmo commit de referência.
- [ ] Resultado visível: composição do bundle antes/depois e lista de módulos removidos; login, nota, tags, 2FA, histórico, exportação, temas e import continuam funcionando.
- [x] Estudo executado em 2026-12-28: `scripts/perf/bundle-findings.md`. `app.js` é 36% código web, 35% `node_modules` (só libsodium é 553 KiB), 10% `snjs` e 6% `services`. Os únicos cortes limpos, lodash por método e um sanitizer sem chamador, somam cerca de 2%. Abaixo da meta, então nada foi removido.
- [ ] Verificação:
  - [ ] unit: `yarn workspace @standardnotes/web test --maxWorkers=2` verde. Teste que só quebrava pela remoção da UI pode ser atualizado ou removido, sem alterar encryption/sync.
  - [ ] live: rebuild web e E2E completo no Chromium contra Docker.
  - [ ] perf: comparar raw, gzip e brotli do `app.js` com `baseline.json`. Meta inicial, revisável após PR1: reduzir pelo menos 5% raw e reduzir também o tamanho brotli. Se a análise não encontrar corte que alcance a meta, o PR vira estudo e não força remoção de código. Falha se startup piorar mais de 5% ou houver regressão funcional.

## PR4 — Lazy loading com preservação dos atalhos globais

- [ ] Depende de: PR3.
- [x] Não iniciado em 2026-12-28: o PR3 mostrou que as superfícies alvo somam dezenas de KiB, muito abaixo de 15% do JS eager, e o registro de comandos globais teria que ser separado antes. Registrado como estudo em `scripts/perf/bundle-findings.md` para não forçar uma mudança de comportamento sem ganho.
- [ ] Arquivos esperados: `ApplicationView.tsx`, wrappers de Preferences/RevisionHistory/Import/CommandPalette e módulos importados por eles. Ajustar webpack só se necessário para chunks.
- [ ] Mudança: reduzir o JS exigido antes da interação sem quebrar comandos globais:
  - separar o registro de `OPEN_PREFERENCES_COMMAND` em um componente leve sempre montado; o painel de Preferences vira chunk sob demanda;
  - separar o registro de `TOGGLE_COMMAND_PALETTE` da palette pesada, ou prefetch em idle; o primeiro atalho precisa funcionar mesmo com cache frio;
  - lazy-load de histórico, importação e demais modais somente depois de preservar seus controladores e atalhos;
  - manter lista de notas e editor com o mesmo comportamento, com prefetch em idle se a abertura fria ficar lenta.
- [ ] Resultado visível: chunks carregados sob demanda; atalhos de abrir preferências, command palette e histórico continuam funcionando e os modais abrem após o carregamento.
- [ ] Verificação:
  - [ ] unit: suíte web verde e testes dos wrappers/comandos atualizados.
  - [ ] live: Chromium abre o app, cria/edita nota, usa os atalhos globais, abre cada superfície lazy e fecha; E2E completo passa.
  - [ ] perf: medir bytes de JS requisitados antes do estado interativo da PR1, com cache do navegador desativado. Meta inicial, revisável após PR3: reduzir pelo menos 15% do JS eager e não piorar o tempo de abertura da primeira nota mais de 5%. Se houver prefetch em idle, esses bytes ficam separados dos bytes eager e são reportados à parte.

## PR5 — Validação de performance no Android React Native

- [ ] Depende de: PR0 com Android apto e PRs 2, 3 e 4 para integrar o estado final. PR2 entra na integração, mas compressão HTTP não muda os arquivos locais do WebView e não conta como ganho de APK.
- [ ] Arquivos: nenhum código de produto esperado. Se o WebView não puder apontar para o servidor de teste, criar antes uma mudança própria de configuração runtime do Android. Qualquer patch necessário para build ou URL deve ser idêntico no baseline e no final.
- [ ] Mudança: comparar dois APKs de debug na mesma máquina, dispositivo/emulador e variante:
  - baseline: `7615371` mais o mesmo patch de configuração/toolchain;
  - final: integração de PR2, PR3 e PR4 mais o mesmo patch, para medir o estado que será entregue;
  - ajustar `packages/mobile/html/Web.bundle/src/index.html` ou outro ponto de runtime para não usar `https://api.standardnotes.com`; usar `10.0.2.2` no emulador ou IP da máquina no dispositivo, com a mesma configuração nos dois APKs;
  - gerar os APKs com `yarn bundle:web` e o mesmo comando Gradle, com as mesmas versões de SDK/NDK/JDK;
  - coletar cinco amostras de cold start e memória, com instalação limpa, mesmo estado de login e mesmo servidor;
  - medir o bundle web embutido por arquivos e APK por tamanho, e memória por PSS via `dumpsys meminfo` depois de 60 segundos em idle.
- [ ] Resultado visível: tabela com APK baseline/final, tamanho do APK, tamanho do bundle web embutido, cold start, memória e logs de build.
- [x] Smoke test executado em 2026-12-28: APK `prodDebug` universal de 142.797.356 bytes, startup 458 ms (417–499) e PSS 162,8 MB em 3 amostras no emulador API 36. Registro, criação de nota e reload passaram contra o stack local; a nota reapareceu depois do reload. O patch de teste em `html/Web.bundle/src/index.html` apontou sync e files para `http://10.0.2.2:8080/api` e foi revertido. Sem PR3/PR4 os dois lados do PR5 seriam idênticos, então a comparação fica em aberto.
- [ ] Verificação:
  - [ ] unit: `yarn bundle:web` e build Gradle de debug concluem para os dois APKs.
  - [ ] live: os dois APKs abrem, logam no mesmo servidor local, criam nota, aplicam tag e recarregam. Se o baseline exigir outro servidor, o teste é inválido e precisa ser refeita a configuração.
  - [ ] perf: falha se cold start ou memória piorarem mais de 5% contra o baseline. A redução do `app.js` embutido deve acompanhar a redução raw de PR3/PR4 dentro de 1%, sem atribuir a PR2 efeito no APK. Sem APK, emulador ou aparelho, marcar NÃO VERIFICADO, não aprovar por proxy.

## PR6 — Protótipo Tauri mínimo para decisão de desktop

- [ ] Depende de: PR0 com WebView apta e PR4.
- [ ] Arquivos esperados: novo pacote em `app/packages/desktop-tauri/` ou `clients/tauri/`, sem alterar `app/packages/desktop` existente. Nenhum recurso Electron completo entra neste protótipo.
- [ ] Mudança: protótipo Linux que carrega `app/packages/web/dist` e prova uma forma real de configurar o servidor, já que `window.location.origin + '/api'` não serve em `tauri://localhost`:
  - implementar URL de servidor editável e persistida, por injeção de config no runtime ou proxy local do Tauri;
  - testar login com cookies/refresh, nota, tema, exportação, IndexedDB, localStorage, Web Crypto e libsodium;
  - não incluir home-server embutido, componentes/extensões, Files, trays ou updater;
  - comparar com um build Electron equivalente carregando o mesmo `dist`, mesmo servidor e mesma conta. A comparação com Chromium fica como referência informativa, não como aprovação.
- [ ] Resultado visível: binário Linux executável e relatório de startup, RAM, tamanho do pacote e funcionalidade. Se o servidor não puder ser configurado ou o WebView falhar, o protótipo vira blocker técnico, não sucesso parcial.
- [x] Protótipo executado em 2026-12-28: `clients/tauri` com URL de servidor por flag, env ou `$XDG_CONFIG_HOME/retro-notes-desktop/config.json`. Binário release de 12.467.280 bytes, startup 235 ms (233–239) e RSS 540 MB em 3 amostras. O wrapper Electron mínimo equivalente ficou em 259 ms e 916 MB. RAM 41% menor, startup dentro do ruído. Login, nota e sessão sobreviveram a um restart do app com `COOKIE_DOMAIN=127.0.0.1`; o default `localhost` é rejeitado pelo WebKitGTK. **Gate de segurança reprovado no estado atual**: o `WebKitWebProcess` tem `Seccomp: 0` e `NoNewPrivs: 0` no mesmo namespace do processo principal, o `csp` é nulo e a janela carrega URL remota em HTTP. O renderer Electron, com `sandbox: true`, tem `Seccomp: 2` e namespaces próprios. Checklist de paridade em `scripts/perf/desktop-findings.md`.
- [ ] Verificação:
  - [ ] unit: `cargo check` e testes mínimos do backend Rust, se houver; build Tauri conclui.
  - [ ] live: app Tauri abre, configura o servidor Docker, faz login e refresh de sessão, cria/edita nota, recarrega e exporta.
  - [ ] perf: medir cinco vezes, com instalação limpa e 60 segundos em idle. RAM é PSS/RSS somando todos os processos do app/WebView. Só aprovar o port completo se a RAM mediana for pelo menos 25% menor que a do Electron equivalente e o startup não piorar mais de 10%. Se o Electron equivalente não puder ser medido, marcar NÃO VERIFICADO; não aprovar usando Chromium como substituto.
- [ ] Fora desta fase: assinatura/notarização macOS, build iOS, Windows e lojas.

## PR7 — Electron 45 no cliente desktop

- [x] Executado em 2026-12-28. Base `7615371` mais o PR2.
- [x] Arquivos: `app/packages/desktop/package.json` (electron 45.8.2, electron-builder 26.18.0, electron-updater 6.8.11, @electron/rebuild 4.2.1), `app/package.json` (`node-abi` 4.45.0), `app/yarn.lock`, `desktop.webpack.common.js`, `app/index.html`, `Preload.ts`, `BufferGlobal.ts`, `BufferPolyfill.ts` e o hook de medição em `application.ts`.
- [x] Mudança: atualizar o motor mantendo `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, assets locais e CSP. O Electron 45 removeu o global `Buffer` do renderer e do preload; um polyfill `buffer/` empacotado devolve o global sem ligar Node.
- [x] Resultado: startup 981 → 708 ms (-28%), CPU até pronto 1370 → 1060 ms (-23%), CPU idle 1,28% → 0,97% (-24%). RSS 1000 → 1009 MB e distribuição 273 → 275 MB, estáveis.
- [x] Verificação:
  - [x] unit: build webpack passa; app abre e renderiza a UI; `Buffer` definido no renderer e no preload; erros de console de `Buffer` somem.
  - [x] live: `window.device`, `window.electronRemoteBridge` e a UI carregam; captura em `retro-notes-verification/electron45-window.png`.
  - [x] security: renderer com `Seccomp: 2`, `NoNewPrivs: 1` e namespaces separados; CSP e flags de janela inalterados.
  - [ ] login fim a fim contra HTTP self-host: bloqueado por cookie. `SameSite=Lax` não é enviado de `file://` e `SameSite=None` exige `Secure`. Não é regressão do 45; o cliente oficial usa HTTPS.
- [x] Otimizações testadas e rejeitadas: `SpareRendererForSitePerProcess` desligado (1007,8 MB contra 1009,4 MB, ruído) e `spellcheck: false` (700 ms e 1039 MB contra 708 ms e 1009 MB, sem ganho). Revertidas.
- [ ] Pendente para uso real: decidir o caminho de cookie do desktop self-host (HTTPS com `SameSite=None; Secure`, ou carregar o app same-origin), empacotar com electron-builder 26 e testar updater/assinatura.

## Fora de escopo

- Alterar encryption, `sncrypto-*`, `snjs`, SyncService, protocolo 004 ou SQLite.
- Reescrever o app ou trocar React/webpack sem evidência.
- Portar editores removidos, Files, vaults ou smart views.
- Publicar apps em lojas, Mac/iOS ou Windows nesta rodada.
- Otimizar HTTPS/reverse proxy externo, que depende do Caddy/Nginx do usuário.

## Critério de pronto do plano

- PR0 registra ambiente, blockers e viabilidade; bloqueio não conta como passe.
- PR1 fornece baseline versionada, com métricas e comandos reproduzíveis.
- PR2 reduz transferência sem servir assets antigos após rebuild.
- PR3 e PR4 reduzem JS inicial sem regressão de fluxo ou dos atalhos globais.
- PR5 separa o efeito de PR2 no APK do efeito de PR3/PR4 no bundle.
- PR5 e PR6 têm decisão explícita com números ou ficam NÃO VERIFICADOS quando faltar toolchain/dispositivo.
- Nenhuma branch, commit ou push é criado sem pedido do usuário.
