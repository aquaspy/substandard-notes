# Electron 0.8 — resultados antes/depois

Medições no `aquaspc` (Wayland/Hyprland, NVIDIA, Chromium 156 via Electron 45.8.2),
conta semeada com 300 notas (5 de 50 KiB) + 20 tags pelo fluxo real web/SNJS,
5 rodadas online + 5 offline por lado, idle de 60 s, 30 trocas de nota e 200
caracteres de digitação em nota média e longa por rodada. Protocolo em
`scripts/perf/README.md` (seção *Desktop shells → Electron 0.8*).

- **Antes:** build do commit `2b6af5f` (0.7.0 + harness), Dist preservado; agregados em
  [`electron-0.8-baseline.json`](electron-0.8-baseline.json).
- **Depois:** build do commit `4f67100` (fases 2–4).
- Notas de método: `appReadyWallMs` é re-baseado no reload de injeção CDP quando
  `injectionReload=true` (boots warm terminam antes do CDP anexar); a métrica
  primária de APP_READY é `appReadyInPageMs` (sempre a partir do document time
  origin do documento injetado). O processo de GPU falha neste host
  (NVIDIA + Wayland) e o Chromium usa renderização por software em todas as
  rodadas, de forma consistente entre antes/depois.
- Tamanhos de pacote: o `rpm` não foi construído (rpmbuild não instalado no host).

<!-- RESULTS:BEGIN -->
Generated: 2027-01-02T04:55:06.393Z

**All runs passed: yes**

Values are median / p95. Memory is the sum over each complete process tree; PSS uses smaps_rollup and RSS uses VmRSS.

## Online

| Metric (median / p95) | Before 0.8 | After 0.8 |
| --- | ---: | ---: |
| READY ms | 408.00 / 412.00 | 354.00 / 377.00 |
| APP_READY wall ms | 563.00 / 741.00 | 526.00 / 530.00 |
| APP_READY in-page ms | 557.60 / 560.30 | 522.90 / 526.70 |
| 30 note switches ms | 16.40 / 19.40 | 16.40 / 16.60 |
| 200 medium inputs ms | 16.60 / 17.40 | 16.40 / 16.50 |
| 200 long-note inputs ms | 16.70 / 17.60 | 16.40 / 16.60 |
| PSS after load MiB | 463.2 / 464.3 | 453.0 / 453.4 |
| PSS idle MiB | 415.4 / 415.9 | 408.7 / 409.6 |
| PSS after work MiB | 622.3 / 624.4 | 564.4 / 568.5 |
| RSS after load MiB | 1224.6 / 1228.8 | 1214.7 / 1216.7 |
| RSS idle MiB | 1099.4 / 1100.6 | 1091.3 / 1094.0 |
| RSS after work MiB | 1314.0 / 1316.9 | 1258.7 / 1261.8 |
| idle CPU % | 0.37 / 0.38 | 0.40 / 0.40 |

## Offline

| Metric (median / p95) | Before 0.8 | After 0.8 |
| --- | ---: | ---: |
| READY ms | 401.00 / 410.00 | 352.00 / 362.00 |
| APP_READY wall ms | 502.00 / 511.00 | 476.00 / 479.00 |
| APP_READY in-page ms | 497.30 / 506.00 | 471.10 / 473.90 |
| 30 note switches ms | 16.50 / 19.00 | 16.40 / 16.60 |
| 200 medium inputs ms | 16.50 / 17.40 | 16.40 / 16.50 |
| 200 long-note inputs ms | 16.50 / 17.60 | 16.40 / 16.60 |
| PSS after load MiB | 457.1 / 458.1 | 445.6 / 448.4 |
| PSS idle MiB | 412.1 / 416.7 | 405.8 / 409.1 |
| PSS after work MiB | 614.5 / 627.8 | 559.7 / 601.0 |
| RSS after load MiB | 1211.7 / 1214.6 | 1202.8 / 1205.0 |
| RSS idle MiB | 1088.7 / 1095.0 | 1085.2 / 1092.2 |
| RSS after work MiB | 1301.3 / 1316.1 | 1251.7 / 1290.8 |
| idle CPU % | 0.47 / 0.52 | 0.43 / 0.48 |

## Run counts and frame counts

- before: 5/5 valid; frames >16.7 ms medium=454, long=436; >50 ms medium=0, long=0.
- after: 5/5 valid; frames >16.7 ms medium=276, long=183; >50 ms medium=0, long=0.
- beforeOffline: 5/5 valid; frames >16.7 ms medium=390, long=364; >50 ms medium=0, long=0.
- afterOffline: 5/5 valid; frames >16.7 ms medium=260, long=191; >50 ms medium=0, long=0.

Raw inputs and unrounded summaries are in the sibling JSON report. Manual tactile typing, functional/security gates, package sizes and the release rationale must be recorded below.
<!-- RESULTS:END -->

## Mudanças medidas

| Área | Mudança |
| --- | --- |
| Bundle renderer | `renderer.js` 1.176.389 B → 5.511 B (–99,5%): eliminada a 2ª cópia de snjs+libsodium via `window.__desktopExports` |
| Source maps | 9,1 MB de `.map` vazando em `app/dist/web` → 0 (filter no CopyPlugin) |
| Vendor morto | `src/vendor` (libsodium.bundle.js + vendors~, ~896 KB) removido do build |
| Processo principal | `index.js` 704.761 B → 558.604 B (mobx, lodash, fs-extra removidos) |
| Boot | probe do keychain em paralelo; electron-updater 12 s após o load com cooldown de 12 h; 4 `sendSync` → `additionalArguments`; `DOMContentLoaded` + `defer` |
| Digitação | observer do PlainEditor não é mais re-registrado a cada tecla (refs) |
| Lista | removido `itemsReferencingItem().filter(isFile)` e `ListItemVaultInfo` por linha; `content-visibility: auto` |
| Pacotes | `compression: maximum`, `electronLanguages` (8 locales), `files` sem duplicatas |

## Itens do plano não executados (com justificativa)

- **Serviços secundários após `loadURL`:** exigiria providers lazy no
  `RemoteBridge` (a ponte IPC é construida com os serviços no construtor).
  Ganho estimado de dezenas de ms contra o risco de quebrar a ponte no boot;
  adiado. Os custos dominantes (probe do keychain, updater, IPCs síncronos,
  escritas síncronas) já foram removidos do caminho crítico.
- **`Store.set` assíncrono:** as escritas condicionais (`LastRunVersion`,
  `UseNativeKeychain`) já eliminam o I/O síncrono do boot comum sem mudar o
  contrato do Store.
- **Protocolo `app://` com V8 bytecode cache:** gate de medição pendente;
  requer também mudanças de CORS/cookie no servidor e nota de migration de
  login. Adiado para uma release posterior com medição dedicada de aberturas
  aquecidas.
- **`frame-src`:** as duas origins (`http://localhost:3001` dev e
  `https://app.standardnotes.com` prod) são referenciadas pelo fluxo de prompt
  U2F (`U2FPromptIframeContainer.tsx`); a condição do plano ("se U2F não
  exigir") não se cumple, então a CSP não foi alterada.
- **lodash/dompurify no bundle web:** o plano presupunha barrel imports de
  lodash e dompurify direto — a auditoria encontrou zero imports de lodash em
  `web/src` e `sanitizeHtmlString` vem do snjs (1 chamador), não de dompurify.

## Tamanhos de pacote (Linux x64)

| Artefato | Antes 0.8 | Depois 0.8 | Delta |
| --- | ---: | ---: | ---: |
| `app.asar` | 93.932.118 B (89,6 MiB) | 59.821.945 B (57,1 MiB) | **–36,3%** |
| AppImage | 250.443.789 B (238,8 MiB) | 189.893.506 B (181,1 MiB) | **–24,2%** |
| deb | 219.335.980 B (209,2 MiB) | 212.427.596 B (202,6 MiB) | –3,1% |
| rpm | não construído (rpmbuild ausente no host) | não construído | — |
| Arquivos `.pak` de locale | 55 | 9 | –84% |

O AppImage encolheu ~57 MiB; o deb usa compressão xz por padrão e ganha menos com
`compression: maximum`. A redução do asar vem dos `.map` (9,1 MB), do vendor
libsodium (~896 KB), do renderer.js (–1,17 MB), das pastas-fonte duplicadas em
`files` e da descompactação sem `electronLanguages`.

## Correção de empacotamento (review pré-tag v0.8.0)

O review pré-tag encontrou um bug de empacotamento: `resources/` do pacote Linux
tinha ~340 MiB embora `app/dist` só tivesse 6,2 MiB. Causa raiz: na estrutura
"two package.json" do electron-builder, as `dependencies` do package.json
externo (`app/packages/desktop/package.json`) são tratadas como dependências de
produção do app e copiadas para dentro do pacote com toda a closure transitiva —
independente do `build.files`. Como `electron` e todas as deps já embutidas pelo
webpack estavam em `dependencies`, o pacote carregava:

- `app.asar.unpacked/node_modules/electron/dist` — **275 MiB, uma segunda cópia
  completa do binário do Electron** (auto-descompactada porque binários não
  rodam de dentro do asar), mais `@electron-internal/extract-zip` (8 MB de
  `.node` de tempo de instalação);
- `app.asar/node_modules` — **~51 MiB de código morto** (@standardnotes/*,
  react-dom, @ariakit, @radix-ui, mobx, lodash, fs-extra...) já embutido pelo
  webpack em `dist/index.js`.

Correção em `app/packages/desktop/package.json`: todas as deps são de build
(o bundle webpack é autossuficiente — os únicos externos em runtime são
`electron` e built-ins do Node, verificado por auditoria de `require`/imports e
pelos marcadores de electron-updater/electron-log/ttag/electron-clear-data
presentes no bundle), então elas foram movidas para `devDependencies` e as deps
sem nenhum import (mobx, lodash, fs-extra, dotenv, @types/lodash,
@types/fs-extra) foram removidas. O log do electron-builder passou a mostrar
`"no node modules returned while searching directories"` e o asar final contém
apenas `/dist` + `/package.json`.

| Artefato | Antes do fix | Depois do fix | Delta |
| --- | ---: | ---: | ---: |
| `app.asar` | 59.821.945 B (57,1 MiB) | 6.325.837 B (6,0 MiB) | **–89,4%** |
| `resources/` (total) | ~340 MiB | 6,1 MiB | **–98%** |
| `app.asar.unpacked` | 283 MiB | não existe | –100% |
| AppImage | 189.893.506 B (181,1 MiB) | 100.626.183 B (96,0 MiB) | **–47,0%** |
| deb | 212.427.596 B (202,6 MiB) | 101.293.716 B (96,6 MiB) | **–52,3%** |

Verificação ponta-a-ponta do binário empacotado (`dist/linux-unpacked/substandard-notes`,
rodando de dentro do `app.asar` com a fuse `onlyLoadAppFromAsar`): boot, sign-in,
sync e **descriptografia de 300 notas** (E2EE + keychain + IndexedDB) e uma round
completa do benchmark com `pass: true` (READY 358 ms, APP_READY wall 521 ms,
10 switches p95 19,1 ms, amostras de memória válidas) — números equivalentes
às rounds do app de dev (READY 354 ms, APP_READY 523 ms), confirmando que a
remoção dos `node_modules` do pacote não afeta runtime nem performance.
