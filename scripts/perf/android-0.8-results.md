# Android 0.8 — resultados antes/depois (Kotlin + WebView vs React Native)

Medições no emulador `medium_phone` headless (`-no-window -no-audio -no-boot-anim
-gpu swiftshader_indirect`, Android 16 / SDK 36, `sdk_gphone64_x86_64`,
renderização por software), 5 rodadas por lado, mesmo protocolo do baseline:
cold start = `am start -W` **TotalTime** após `am force-stop` + 3 s; memória =
`dumpsys meminfo` **TOTAL PSS** após 10 s idle. Script: `scripts/perf/measure-android.sh`.

- **Antes:** cliente React Native 0.89 + Hermes (`app/packages/mobile`), agregado em
  [`android-0.8-baseline.json`](android-0.8-baseline.json) (commit `9a5bfff`).
- **Depois:** shell Kotlin + WebView (`android/`), branch `v0.8-android-kotlin`.
  Duas baterias de 5 rodadas sobre o `app-prod-release.apk`: a primeira em boot a
  frio (`-no-snapshot`; rodada 1 = primeiro launch após install, como no baseline) e
  uma re-run a quente (sistema já aquecido) para checagem de estabilidade.

## Tamanhos de pacote (APK)

| Variante | Antes (React Native) | Depois (Kotlin) | Delta |
| --- | ---: | ---: | ---: |
| `app-prod-release.apk` | 71.552.369 B (68,24 MiB) | 2.699.287 B (2,57 MiB) | **–96,2%** (26,5× menor) |
| `app-prod-debug.apk` | 159.940.247 B (152,53 MiB) | 11.233.716 B (10,71 MiB) | **–93,0%** |

O release ficou muito abaixo do gate de 10 MiB (ver `verifyProdReleaseApk`): zero
entradas `.map`, zero bibliotecas nativas `.so` — o shell é Kotlin puro + WebView,
sem Hermes, sem o runtime React Native.

## Memória (TOTAL PSS)

| Métrica | Antes (RN) | Depois (boot a frio) | Depois (re-run a quente) |
| --- | ---: | ---: | ---: |
| mediana | 125.528 KB (122,59 MiB) | 91.086 KB (88,95 MiB) | 90.078 KB (87,97 MiB) |
| média | 126.370,2 KB | 91.108,2 KB | 90.176,4 KB |
| mín / máx | 124.763 / 130.729 | 90.884 / 91.417 | 89.726 / 91.158 |

**Delta da mediana: –27,4% (frio) / –28,2% (quente).** O shell Kotlin+WebView usa
~35 MB a menos de PSS em repouso na tela de auth — a remoção do Hermes + runtime
React Native é o ganho dominante.

**Ressalva de método (importante): `dumpsys meminfo com.substandardnotes` mede
apenas o processo principal do app.** Desde o Android 8.0 o System WebView roda
Blink/V8/DOM/libsodium-WASM em um processo renderer sandboxed separado
(`...:sandboxed_process0`, outro PID), que esse comando **omite completamente**.
Consequências:

1. A queda absoluta de ~34 MiB no processo principal é real (remoção de Hermes +
   runtime RN) — ambos os clientes usam o WebView do sistema.
2. A RAM total real de cada app é maior que o número reportado (tipicamente
   +40–90+ MiB do renderer em ambos os lados), e a redução percentual total é
   **menor que –27,4%** (se o renderer somar ~60–80 MiB em ambos, a queda total
   fica na faixa de ~17–19%).
3. Diferenças no lado do renderer (ex.: `file://` no RN vs
   `https://appassets.androidplatform.net` no Kotlin, com cache de bytecode V8 e
   site isolation) não aparecem nessa métrica.

Amostras PSS (KB) — antes: 130729, 125700, 125528, 124763, 125131 · depois(frio):
91417, 90884, 90896, 91086, 91258 · depois(quente): 91158, 89726, 89823, 90078, 90097.

## Cold start (`am start -W` TotalTime)

| Métrica | Antes (RN) | Depois (boot a frio) | Depois (re-run a quente) |
| --- | ---: | ---: | ---: |
| mediana | 136 ms | 221 ms | 205 ms |
| média | 159,4 ms | 244,2 ms | 206,4 ms |
| mín / máx | 128 / 233 | 204 / 337 | 199 / 216 |

Amostras (ms) — antes: 233, 129, 136, 128, 171 · depois(frio): 337, 241, 204, 221,
218 · depois(quente): 205, 216, 207, 199, 205.

**Leitura honesta:** por esta métrica o shell Kotlin é **mais lento** (~+50–62% na
mediana; nas reinicializações a quente, que são as mais comparáveis, mediana de
132,5 ms no RN contra ~205–219 ms no Kotlin — as distribuições não se sobrepõem).
Isso **não** foi "escondido" nem é ruído de boot frio: a re-run a quente é estável
(199–216 ms) e confirma a diferença.

**Ressalva de método (importante):** `am start -W TotalTime` mede o tempo até o
*first frame* da activity, não até o app ficar utilizável. No shell Kotlin o
`MainActivity.onCreate` cria o WebView (init do Chromium) de forma **síncrona**, então
esse custo entra no TotalTime; no app React Native o WebView é montado de forma
assíncrona pela árvore de componentes depois que a activity já subiu, então o
TotalTime dele não captura a inicialização do WebView. Ou seja, a métrica pune o
shell que faz mais trabalho síncrono no `onCreate`, e não é uma comparação direta de
"tempo até a tela de login utilizável". Sob renderização por software
(`swiftshader_indirect`) a init do WebView é especialmente cara; em aparelho físico
com GPU o quadro pode ser diferente.

**Ação proposta (fora do escopo da fase 4):** medir *time-to-interactive* (ex.: até a
tela de login renderizar, via CDP no build debug) antes/depois, e avaliar mover a
criação do WebView / `loadUrl` para depois do primeiro frame (ex.: `onCreate` só
monta o container; WebView entra num `post`/`onResume`) se a métrica de
tempo-até-utilizável confirmar regressão real.

## Gates de verificação executados (fase 4)

- **Testes unitários Kotlin** (`:app:testProdDebugUnitTest` e `:app:testProdReleaseUnitTest`,
  Robolectric): 38 testes por variante (WebViewSecurityTest 10, NoteDatabaseTest 15,
  KeychainStoreTest 13), **0 falhas**; 1 skipped por variante
  (`keychain file is owner-only (0600)`, dependente de permissão POSIX).
- **Regressão de APK** (`:app:verifyProdReleaseApk`): `app-prod-release.apk` com
  2,57 MiB, **0** entradas `.map`, **0** `.so` — abaixo do limite de 10 MiB.
- **E2E de launch** (`scripts/e2e/android-launch.mjs`) no emulador `medium_phone`:
  - `app-prod-debug.apk`: **OK** — `loginDetected=true cdp=true` (CDP do WebView
    anexado, texto de login detectado).
  - `app-prod-release.apk`: **OK** — WebView debugging desabilitado no release
    (esperado); fallback por processo/atividade/logcat saudável.

### Bug de cold start encontrado e corrigido durante o E2E

O primeiro E2E em boot a frio falhava com um `TypeError` benigno no logcat:
`Cannot read properties of null (reading 'style')` em `index.html (2)`. Causa raiz:
`MainActivity.applySafeAreaInsets` injetava JS que lia `document.documentElement.style`
antes de o DOM existir (a listener de window insets dispara antes do `loadUrl`
terminar no cold start). A linha 2 do JS injetado é exatamente
`var s = document.documentElement.style;`. Correção: guarda `if (!el) return;` antes
de acessar `.style` — o app se recupera em `onPageFinished`/`onAppLoaded`, que reaplicam
os insets com o DOM pronto. Sem a correção o E2E era **flaky** exatamente no cenário
do plano (boot a frio); com a correção passou de forma consistente em boot a frio e
a quente, em debug e release.

## Notas de método

- No baseline, a rodada 1 é o primeiro launch após install (zygote/app init a
  frio) — a mais lenta e de maior PSS; as rodadas 2–5 são reinicializações a quente.
- O `measure-android.sh` foi corrigido nesta fase: a versão da fase 0 usava filtros
  `awk NR>1` que assumiam uma linha de cabeçalho no arquivo temporário (o cabeçalho
  vai para stderr), descartando silenciosamente a rodada 1 de toda estatística
  resumida. Agora median/mín/máx/média cobrem **todas** as 5 rodadas, e o JSON de
  saída inclui média e mediana de startup e de PSS.
- Renderização por software no emulador: números absolutos não são comparáveis a
  aparelho físico; usar este arquivo como referência antes/depois no mesmo emulador.
- Nenhuma nota foi sincronizada durante a medição (emulador fresco, tela de login);
  o PSS reflete o shell em repouso na tela de auth.
- `dumpsys meminfo com.substandardnotes` captura somente o processo principal;
  o PSS do processo renderer sandboxed do WebView (outro PID) não está incluído
  nos números acima — ver a ressalva na seção de memória.
