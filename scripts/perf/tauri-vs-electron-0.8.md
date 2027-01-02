# Fase 4 — Tauri vs Electron 0.8 no `aquaspc`

> **PRIORIDADE ATUAL — BENCHMARK ADIADO:** por direção do usuário, o foco agora é deixar o Tauri **seguro e funcional**. Não executar este protocolo até que essa base esteja pronta e o usuário autorize expressamente a retomada da otimização.
>
> **Status:** o hook e os scripts passaram em verificação estática e testes leves. Builds e uma tentativa de seed foram iniciados, mas o seed foi interrompido a pedido do usuário; **nenhum smoke ou benchmark formal foi concluído e não há resultados de performance**. O smoke da seção 7 continua obrigatório para uma retomada futura. Não tratar este documento como resultado nem promover o Tauri antes das evidências e do veredito da Fase 5.
>
> O Electron é o baseline intocado. Não editar `app/packages/desktop`, não afrouxar CSP/sandbox/capabilities e não desativar o chaveiro nativo para fazer um teste passar.

## 1. Objetivo e métricas

Comparar os dois shells com o **mesmo frontend**, a mesma conta e os mesmos dados:

- 300 notas reais, criptografadas e sincronizadas pelo fluxo web/SNJS;
- 20 tags;
- notas curtas, médias e 5 notas longas de 50 KiB;
- 5 rodadas online e 5 offline **por cliente** (20 rodadas formais no total);
- uma cópia nova do perfil template em cada rodada;
- ordem alternada para equilibrar cache, temperatura e carga de fundo.

Métricas obrigatórias:

1. `READY` e `APP_READY` em startup a frio de processo/perfil, online e sem o servidor.
2. Trinta trocas alternando notas curtas e longas: clique → editor correto → `requestAnimationFrame`.
3. Duas rajadas determinísticas de 200 caracteres (nota média e longa): `input` → rAF, intervalos de frame, frames >16,7 ms e >50 ms; mais teste tátil com teclado físico.
4. RSS e PSS da árvore completa de processos após carga, após 60 s ociosos e após o trabalho; CPU ociosa entre os dois primeiros pontos.
5. Bônus/gates: CPU ociosa, tamanho de `.deb`/`.rpm`, sandbox, funcionalidade da ponte e segurança.

`APP_READY` só é válido com a lista e o editor montados, texto da nota selecionada conferido e uma oportunidade de paint. No online também exige `completedFullSync` e nenhuma sync em andamento. “Cold start” aqui significa processo e perfil novos com cache de arquivos do SO potencialmente quente; não significa boot da máquina ou `drop_caches`.

## 2. Segurança e proteção do PC

- Executar **sequencialmente**. Não rodar build, seed, clientes ou benchmarks em paralelo.
- Usar `nice -n 10`, `CARGO_BUILD_JOBS=1`, testes Rust com `-- --test-threads=1` e `NODE_OPTIONS=--max-old-space-size=512` nos comandos indicados. Se 512 MiB causar OOM no build, parar e revisar com o usuário; não aumentar silenciosamente.
- Fechar todas as instâncias do Substandard Notes antes de começar. O plugin de instância única do Tauri é global na sessão e pode fazer um teste ser encaminhado ao app real.
- Não usar o perfil real. Todos os `XDG_*_HOME` e `--experimental-user-data-path` devem ficar abaixo de um `BENCH_ROOT` novo em `/tmp`.
- O Tauri usa a identidade fixa `com.substandardnotes.desktop` / `keychain-master-key` no chaveiro do SO. Os diretórios temporários isolam os arquivos, **não** essa identidade mestra. Nunca rodar duas cópias ao mesmo tempo; o teste de isolamento do chaveiro é um checklist separado.
- Não usar `--no-sandbox`, `SUBSTANDARD_NOTES_ALLOW_UNSANDBOXED=1`, fallback de chaveiro para plaintext/`localStorage`, nem afrouxar CSP.
- `account.json` e `seed-report.json` contêm credenciais. Manter `umask 077`, modo `0600` e fora do Git. Revisar `stdoutTail`/`stderrTail` antes de publicar qualquer JSON bruto.
- Pausar compilações, downloads, VMs e outras tarefas pesadas durante as medições. O load average é gravado em cada JSON; uma rodada com interferência deve ser invalidada e repetida, não explicada depois.

## 3. Pré-requisitos e registro do ambiente

Assumir Bash, na raiz do repositório e na mesma sessão gráfica usada para o teste tátil:

```bash
export ROOT=/home/aquasp/Projects/substandard-notes
cd "$ROOT"
umask 077
export BENCH_ID="$(date +%Y%m%d-%H%M%S)"
export BENCH_ROOT="/tmp/substandard-notes-0.8-bench-$BENCH_ID"
export BENCH_PROJECT="sn-bench-${BENCH_ID//-/}"
export BENCH_VOLUME="substandard-notes-0-8-bench-$BENCH_ID"
export BENCH_NETWORK="substandard-notes-0-8-bench-$BENCH_ID"
mkdir -p "$BENCH_ROOT"/{raw,results,profiles,logs}
chmod 700 "$BENCH_ROOT"
```

O monorepo `app/` declara Node `>=24.3 <25`; usar Node 24.24.0, sem `ignore-engines`. Conferir e registrar:

```bash
node --version
npm --version
cargo --version
cargo tauri --version
pkg-config --modversion webkitgtk-6.0
docker compose version
"$ROOT/app/packages/desktop/node_modules/electron/dist/electron" --version
uname -a
lscpu
free -h
git -C "$ROOT" rev-parse HEAD | tee "$BENCH_ROOT/results/git-commit.txt"
git -C "$ROOT" status --short > "$BENCH_ROOT/results/git-status.txt"
printf 'WAYLAND_DISPLAY=%s\nDISPLAY=%s\nXDG_SESSION_TYPE=%s\nGDK_BACKEND=%s\nELECTRON_OZONE_PLATFORM_HINT=%s\nWEBKIT_DISABLE_DMABUF_RENDERER=%s\n' \
  "$WAYLAND_DISPLAY" "$DISPLAY" "$XDG_SESSION_TYPE" "$GDK_BACKEND" \
  "$ELECTRON_OZONE_PLATFORM_HINT" "$WEBKIT_DISABLE_DMABUF_RENDERER" \
  | tee "$BENCH_ROOT/results/environment.txt"
ss -ltn '( sport = :8080 or sport = :9223 )'
pgrep -af 'substandard-notes|substandardnotes|electron.*/app' || true
```

Se a porta 8080/9223 estiver ocupada ou houver uma instância do app, resolver manualmente antes de continuar. Instalar somente as dependências leves do harness se necessário:

```bash
nice -n 10 env NODE_OPTIONS=--max-old-space-size=512 npm ci --prefix "$ROOT/scripts/perf"
```

## 4. Um único frontend para os dois clientes

Executar os builds na ordem, sem paralelo. O Electron recebe a URL em **build time**; o Tauri recebe `--server` em runtime.

```bash
cd "$ROOT/app"
nice -n 10 env NODE_OPTIONS=--max-old-space-size=512 \
  node .yarn/releases/yarn-4.19.0.cjs build:web

nice -n 10 env NODE_OPTIONS=--max-old-space-size=512 \
  DEFAULT_SYNC_SERVER=http://localhost:8080/api \
  WEBSOCKET_URL=ws://localhost:8080/api \
  node .yarn/releases/yarn-4.19.0.cjs workspace @standardnotes/desktop build

cd "$ROOT"
nice -n 10 env NODE_OPTIONS=--max-old-space-size=512 \
  npm --prefix clients/tauri run typecheck
nice -n 10 env NODE_OPTIONS=--max-old-space-size=512 \
  npm --prefix clients/tauri run build

# Binário debug somente para o primeiro smoke.
nice -n 10 env CARGO_BUILD_JOBS=1 \
  cargo build --manifest-path "$ROOT/clients/tauri/Cargo.toml"
```

Provar que os três frontends são idênticos, ignorando apenas source maps, que nenhum shell embute:

```bash
cd "$ROOT"
manifest() {
  (cd "$1" && find . -type f ! -name '*.map' -print0 | sort -z | xargs -0 sha256sum)
}
manifest app/packages/web/dist > "$BENCH_ROOT/results/web-dist.sha256"
manifest clients/tauri/ui-dist/web > "$BENCH_ROOT/results/tauri-web-dist.sha256"
manifest app/packages/desktop/app/dist/web > "$BENCH_ROOT/results/electron-web-dist.sha256"
diff -u "$BENCH_ROOT/results/web-dist.sha256" "$BENCH_ROOT/results/tauri-web-dist.sha256"
diff -u "$BENCH_ROOT/results/web-dist.sha256" "$BENCH_ROOT/results/electron-web-dist.sha256"
sha256sum clients/tauri/ui-dist/javascripts/renderer/benchmark-core.js \
  | tee "$BENCH_ROOT/results/benchmark-core.sha256"
```

Os dois `diff` devem ficar vazios. Se qualquer fonte mudar, repetir os builds e os manifestos antes das rodadas formais.

## 5. Stack Docker descartável e seed real

O override abaixo isola volume e rede mesmo que o Compose base tenha nomes fixos. `FORCE_LEGACY_SESSIONS=true` é necessário para a sessão do Electron em `file://` com HTTP loopback. Não apontar este projeto para o volume de dados real.

```bash
cd "$ROOT"
cat > "$BENCH_ROOT/compose.override.yml" <<YAML
services:
  server:
    environment:
      FORCE_LEGACY_SESSIONS: "true"
volumes:
  substandard-notes-data:
    name: ${BENCH_VOLUME}
networks:
  substandard-notes:
    name: ${BENCH_NETWORK}
YAML

COMPOSE=(docker compose -p "$BENCH_PROJECT" -f "$ROOT/docker-compose.yml" -f "$BENCH_ROOT/compose.override.yml")
"${COMPOSE[@]}" config > "$BENCH_ROOT/results/compose-resolved.yml"

# Um service por vez; executar quando for possível monitorar CPU/RAM do daemon.
"${COMPOSE[@]}" up -d --build --no-deps --wait server
"${COMPOSE[@]}" up -d --build --no-deps --wait web
```

A imagem web recompila o frontend. Substituir o `/app/dist` do contêiner descartável pela cópia local exata antes do seed:

```bash
WEB_CID=$("${COMPOSE[@]}" ps -q web)
docker exec "$WEB_CID" rm -rf /app/dist
docker exec "$WEB_CID" mkdir -p /app/dist
docker cp "$ROOT/app/packages/web/dist/." "$WEB_CID":/app/dist/
mkdir -p "$BENCH_ROOT/results/container-web-dist"
docker cp "$WEB_CID":/app/dist/. "$BENCH_ROOT/results/container-web-dist/"
diff -r --exclude='*.map' "$ROOT/app/packages/web/dist" "$BENCH_ROOT/results/container-web-dist"
"${COMPOSE[@]}" restart web
curl --retry 30 --retry-connrefused --retry-all-errors --retry-delay 1 -fsS \
  http://localhost:8080/healthz
"${COMPOSE[@]}" ps | tee "$BENCH_ROOT/results/compose-ps.txt"
```

Criar a conta e os dados pelo app real/SNJS, não por ciphertext sintético:

```bash
cd "$ROOT"
nice -n 10 env NODE_OPTIONS=--max-old-space-size=512 \
  node scripts/perf/seed-desktop-benchmark.mjs \
  --base http://localhost:8080 \
  --out "$BENCH_ROOT/account.json" \
  --chrome "${CHROME_PATH:-/usr/bin/chromium}" \
  | tee "$BENCH_ROOT/logs/seed.log"

stat -c '%a %n' "$BENCH_ROOT/account.json" "$BENCH_ROOT/seed-report.json"
node -e 'const fs=require("fs"); const r=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); console.log(JSON.stringify(r.result,null,2))' \
  "$BENCH_ROOT/seed-report.json"
```

O resultado deve mostrar `createdNotes=300`, `activeNotes=300`, `createdTags=20`, `longNotes=5` e `expectedLongNotes=5`. Se não mostrar, descartar esta conta/stack e corrigir o seed antes de qualquer medição.

## 6. Um perfil template sincronizado por cliente

Desativar updates e bandeja **nos dois** para impedir ruído de rede/ícone durante as medições. Manter chaveiro nativo e os demais padrões. Testar updates, bandeja e demais recursos separadamente na seção 10.

```bash
export TAURI_TEMPLATE="$BENCH_ROOT/profiles/tauri-template"
export ELECTRON_TEMPLATE="$BENCH_ROOT/profiles/electron-template"
mkdir -p "$TAURI_TEMPLATE/config/substandard-notes-desktop" "$TAURI_TEMPLATE/data" "$TAURI_TEMPLATE/cache"
mkdir -p "$ELECTRON_TEMPLATE"

cat > "$TAURI_TEMPLATE/config/substandard-notes-desktop/user-preferences.json" <<'JSON'
{
  "enableUpdateCheck": false,
  "minimizeToTray": false
}
JSON
cat > "$ELECTRON_TEMPLATE/user-preferences.json" <<'JSON'
{
  "enableAutoUpdates": false,
  "minimizeToTray": false,
  "useNativeKeychain": true
}
JSON
chmod 600 "$TAURI_TEMPLATE/config/substandard-notes-desktop/user-preferences.json" \
  "$ELECTRON_TEMPLATE/user-preferences.json"
```

Abrir cada app com seu template, entrar com as credenciais de `account.json` (sem colocá-las na linha de comando), aguardar a sync terminar e fechar completamente:

```bash
# Tauri debug; trocar para o binário release depois que ele for construído.
env SUBSTANDARD_NOTES_MEASURE=1 \
  XDG_CONFIG_HOME="$TAURI_TEMPLATE/config" \
  XDG_DATA_HOME="$TAURI_TEMPLATE/data" \
  XDG_CACHE_HOME="$TAURI_TEMPLATE/cache" \
  "$ROOT/clients/tauri/target/debug/substandard-notes-desktop" \
  --server http://localhost:8080/api

# Electron de produção.
env SUBSTANDARD_NOTES_MEASURE=1 \
  "$ROOT/app/packages/desktop/node_modules/electron/dist/electron" \
  "$ROOT/app/packages/desktop/app" \
  --experimental-user-data-path "$ELECTRON_TEMPLATE"
```

Não abrir os templates novamente depois de fechá-los. Cada rodada recebe uma cópia; o smoke é quem comprova que a cópia contém e descriptografa as 300 notas.

## 7. Smoke obrigatório antes das rodadas formais

Definir os comandos reutilizáveis. Eles aceitam `online|offline`, número da rodada e, opcionalmente, idle/trocas/caracteres para o smoke.

```bash
cd "$ROOT"
export TAURI_BIN="$ROOT/clients/tauri/target/debug/substandard-notes-desktop"
export ELECTRON_BIN="$ROOT/app/packages/desktop/node_modules/electron/dist/electron"

run_tauri() {
  local mode="$1" round="$2" idle="${3:-60000}" switches="${4:-30}" chars="${5:-200}"
  local run="$BENCH_ROOT/profiles/$mode-tauri-$round"
  local offline=()
  if [[ "$mode" == offline ]]; then offline=(--offline); fi
  if [[ -e "$run" ]]; then
    echo "ERRO: $run já existe; mova-o para preservá-lo ou escolha outro rótulo de rodada" >&2
    return 1
  fi
  mkdir -p "$run"
  cp -a "$TAURI_TEMPLATE/." "$run/"
  nice -n 10 env NODE_OPTIONS=--max-old-space-size=512 \
    XDG_CONFIG_HOME="$run/config" XDG_DATA_HOME="$run/data" XDG_CACHE_HOME="$run/cache" \
    node "$ROOT/scripts/perf/measure-desktop-0.8.mjs" \
    --client tauri --out "$BENCH_ROOT/raw/$mode-tauri-$round.json" \
    --idle-ms "$idle" --switches "$switches" --typing-chars "$chars" \
    --timeout-ms 120000 "${offline[@]}" -- \
    "$TAURI_BIN" --server http://localhost:8080/api
}

run_electron() {
  local mode="$1" round="$2" idle="${3:-60000}" switches="${4:-30}" chars="${5:-200}"
  local run="$BENCH_ROOT/profiles/$mode-electron-$round"
  local offline=()
  if [[ "$mode" == offline ]]; then offline=(--offline); fi
  if [[ -e "$run" ]]; then
    echo "ERRO: $run já existe; mova-o para preservá-lo ou escolha outro rótulo de rodada" >&2
    return 1
  fi
  mkdir -p "$run"
  cp -a "$ELECTRON_TEMPLATE/." "$run/"
  nice -n 10 env NODE_OPTIONS=--max-old-space-size=512 \
    node "$ROOT/scripts/perf/measure-desktop-0.8.mjs" \
    --client electron --cdp-port 9223 --out "$BENCH_ROOT/raw/$mode-electron-$round.json" \
    --idle-ms "$idle" --switches "$switches" --typing-chars "$chars" \
    --timeout-ms 120000 "${offline[@]}" -- \
    "$ELECTRON_BIN" "$ROOT/app/packages/desktop/app" \
    --experimental-user-data-path "$run" --remote-debugging-port=9223
}
```

Executar um smoke online curto de cada, sequencialmente:

```bash
run_tauri online smoke 0 2 5
sleep 3
run_electron online smoke 0 2 5
```

Inspecionar os dois JSON:

```bash
node - <<'NODE' "$BENCH_ROOT/raw/online-tauri-smoke.json" "$BENCH_ROOT/raw/online-electron-smoke.json"
const fs = require('fs')
for (const file of process.argv.slice(2)) {
  const r = JSON.parse(fs.readFileSync(file, 'utf8'))
  console.log(file, JSON.stringify({
    pass: r.validation.pass,
    coldStartValid: r.validation.coldStartValid,
    reasons: r.validation.reasons,
    readyMs: r.readyMs,
    appReadyWallMs: r.appReadyWallMs,
    memory: Object.fromEntries(Object.entries(r.memory).map(([k, v]) => [k, {
      rssBytes: v.rssBytes, pssBytes: v.pssBytes, processes: v.processes,
      names: v.perProcess.map((p) => p.comm),
    }])),
    events: r.events.map((e) => e.type),
  }, null, 2))
}
NODE
```

O smoke só passa se:

- `pass=true`, `coldStartValid=true` e `reasons=[]` nos dois;
- `installed.readyState="loading"` — prova que o CDP/hook entrou antes do app;
- houver 300 notas, candidatos curtos/médios/longos renderizados e os eventos na ordem;
- o editor aceitar o setter nativo + `InputEvent` sem rejeitar nenhum caractere;
- RSS **e PSS** forem legíveis em toda a árvore nos três momentos, com processos filhos do motor presentes;
- nenhum processo continuar ouvindo na 9223 ou usando o perfil temporário após o harness sair.

Se falhar, não fazer rodadas formais. Corrigir a causa (CDP tardio, seed, seletores, React/input ou `/proc`) e repetir o smoke com perfis novos.

Depois do smoke debug, construir o binário que será medido e repetir o smoke nesse binário exato:

```bash
nice -n 10 env CARGO_BUILD_JOBS=1 \
  cargo build --release --manifest-path "$ROOT/clients/tauri/Cargo.toml"
export TAURI_BIN="$ROOT/clients/tauri/target/release/substandard-notes-desktop"
run_tauri online release-smoke 0 2 5
```

Se houver flags gráficas empiricamente necessárias no `aquaspc` (por exemplo `GDK_BACKEND=x11`, `WEBKIT_DISABLE_DMABUF_RENDERER=1` ou `ELECTRON_OZONE_PLATFORM_HINT=x11`), usá-las desde o smoke e mantê-las iguais em todas as rodadas daquele cliente. Elas ficam gravadas no JSON. Não misturar configurações entre rodadas.

## 8. Rodadas formais online

Usar os padrões das funções: `idle=60000`, `switches=30`, `chars=200`. A ordem balanceia quem vem primeiro:

```bash
# Rodada 1: Tauri primeiro
run_tauri online 1;   sleep 5
run_electron online 1; sleep 5
# Rodada 2: Electron primeiro
run_electron online 2; sleep 5
run_tauri online 2;   sleep 5
# Rodada 3
run_tauri online 3;   sleep 5
run_electron online 3; sleep 5
# Rodada 4
run_electron online 4; sleep 5
run_tauri online 4;   sleep 5
# Rodada 5
run_tauri online 5;   sleep 5
run_electron online 5; sleep 5
```

Cada comando deve terminar com `pass=true`. Se uma rodada for inválida, **preservar o JSON e o perfil** movendo-os para nomes iniciados por `invalid-`, registrar o motivo neste documento e corrigir a causa. Só então repetir o mesmo rótulo para recriar o caminho esperado pelo summarizer; a função não reutiliza o diretório antigo. O arquivo `invalid-*` fica fora das entradas do summarizer, mas continua no histórico e deve ser citado na decisão — não apagar evidências para obter `allRunsPassed=true`.

## 9. Rodadas formais offline e summarizer

Offline significa **servidor/API parado**. Parar o stack e comprovar que a API não responde; updates já estão desativados nos templates. Não alterar firewall nem usar `unshare` sem autorização separada.

```bash
"${COMPOSE[@]}" stop
if curl -fsS --max-time 3 http://localhost:8080/healthz; then
  echo 'ERRO: o stack ainda está respondendo; não iniciar rodadas offline'
else
  echo 'Stack parado; iniciando rodadas offline'
fi

# Ordem complementar à online: cada cliente fica em primeiro 5 vezes no total.
run_electron offline 1; sleep 5
run_tauri offline 1;   sleep 5
run_tauri offline 2;   sleep 5
run_electron offline 2; sleep 5
run_electron offline 3; sleep 5
run_tauri offline 3;   sleep 5
run_tauri offline 4;   sleep 5
run_electron offline 4; sleep 5
run_electron offline 5; sleep 5
run_tauri offline 5
```

Gerar a tabela sem apagar este protocolo. O summarizer termina com código nonzero se qualquer rodada de entrada for inválida:

```bash
cd "$ROOT"
nice -n 10 env NODE_OPTIONS=--max-old-space-size=512 \
  node scripts/perf/summarize-desktop-0.8.mjs \
  --out "$ROOT/scripts/perf/tauri-vs-electron-0.8.md" \
  --json "$BENCH_ROOT/results/tauri-vs-electron-0.8-summary.json" \
  --tauri "$BENCH_ROOT"/raw/online-tauri-{1,2,3,4,5}.json \
  --electron "$BENCH_ROOT"/raw/online-electron-{1,2,3,4,5}.json \
  --tauri-offline "$BENCH_ROOT"/raw/offline-tauri-{1,2,3,4,5}.json \
  --electron-offline "$BENCH_ROOT"/raw/offline-electron-{1,2,3,4,5}.json
```

Preservar os JSON brutos e o sumário em `$BENCH_ROOT`. Copiar para o repositório somente após revisar credenciais, caminhos e logs. O JSON sumário contém min/max/média, além da mediana/p95 exibida no Markdown.

<!-- RESULTS:BEGIN -->
Nenhuma rodada formal executada ainda.
<!-- RESULTS:END -->

## 10. Validação manual funcional e de segurança (obrigatória)

Preencher com data, build, perfil descartável e evidência. Item bloqueante não pode ser compensado por um benchmark rápido.

### Funcional

- [ ] Primeiro boot sem servidor; login, sync online e edição offline.
- [ ] IndexedDB, `localStorage` e cookies sobrevivem a fechar/reabrir, inclusive offline; as 300 notas descriptografam em uma cópia nova.
- [ ] Chaveiro nativo funciona; indisponibilidade falha fechado com erro claro; nenhum segredo em plaintext/`localStorage`.
- [ ] Backups locais, exportação/importação JSON, mapping e contagem; seletor nativo, diálogos, transferência cross-device, rollback/limpeza e proteção contra symlink/path traversal.
- [ ] Menus e bandeja em `en_US` (fallback), `pt_BR`, `de_DE`, `es_LA`, `fr_FR`, `ja_JP`, `tr_TR` e `zh_CN`.
- [ ] Checkboxes de preferências, aviso de reinício quando aplicável, criação/remoção dinâmica da bandeja e ausência de ícones/handlers duplicados.
- [ ] Ícone real do `tray-icon` visível na bandeja do `aquaspc` com libayatana-appindicator.
- [ ] Find-in-page: highlight, seleção/limpeza, scroll, consultas repetidas, opções e cancelamento com texto vazio.
- [ ] Instância única foca/restaura; deep link inicial e encaminhado; associação `substandardnotes://` no pacote; opener abre somente URLs/caminhos permitidos.
- [ ] Spellcheck real em `en_US`, `pt_BR`, `es_ES`, `fr_FR`, `de_DE` e `tr_TR`: sugestões, múltiplos idiomas, “Adicionar ao dicionário” e persistência da PWL.
- [ ] Checagem manual/automática de release; offline silencioso; rede lenta/bloqueante não congela a UI; nenhuma instalação automática.
- [ ] Servidor padrão termina em `/api`; URL root de um self-hosted customizado continua válida.

### Segurança

- [ ] `bwrap`/WebKit sandbox ativo; `Seccomp: 2` e `NoNewPrivs: 1` no `WebKitWebProcess`; namespace isolado inspecionado em `/proc/<pid>/ns` e `status`.
- [ ] Nenhum uso de `SUBSTANDARD_NOTES_ALLOW_UNSANDBOXED=1`; o JSON formal registra `allowUnsandboxed=false`.
- [ ] CSP estrita, sem `unsafe-eval` além de `'wasm-unsafe-eval'`; `frame-src 'none'`, `object-src 'none'`; devtools desabilitado no release.
- [ ] Capabilities mínimas: somente `core:default` e `dialog:allow-open` na janela `main`; nenhuma permissão ampla de opener/deep-link/single-instance no renderer.
- [ ] Navegação, popups, downloads e esquemas externos respeitam as allowlists; `file:`/`javascript:` e origens maliciosas são negados.
- [ ] Arquivos privados mantêm diretórios `0700` e arquivos `0600`; escritas atômicas e ausência de fallback inseguro.

## 11. Digitação tátil e tamanho dos pacotes

### Teclado físico

Com uma cópia nova por cliente e o mesmo dataset, digitar o mesmo texto de 200 caracteres em nota média e longa, alternando a ordem em pelo menos 3 tentativas por cliente. Registrar latência percebida, caracteres perdidos, auto-repetição/rolagem, engasgos do compositor Wayland/XWayland+NVIDIA e flags usadas. Este teste complementa o input sintético; não substituí-lo por uma impressão genérica.

### Pacotes

Somente depois dos smokes e com builds sequenciais:

```bash
# Tauri (a CLI não aceita --manifest-path neste comando)
cd "$ROOT/clients/tauri"
nice -n 10 env CARGO_BUILD_JOBS=1 NODE_OPTIONS=--max-old-space-size=512 \
  cargo tauri build --bundles deb,rpm

# Electron, sem publicar
cd "$ROOT/app"
nice -n 10 env NODE_OPTIONS=--max-old-space-size=512 \
  node .yarn/releases/yarn-4.19.0.cjs workspace @standardnotes/desktop \
  exec electron-builder --linux deb rpm --publish never

find "$ROOT/clients/tauri/target/release/bundle" "$ROOT/app/packages/desktop/dist" \
  -maxdepth 4 -type f \( -name '*.deb' -o -name '*.rpm' \) \
  -print0 | sort -z | xargs -0 -r stat -c '%n %s bytes' | \
  tee "$BENCH_ROOT/results/package-sizes.txt"
```

Comparar `.deb` com `.deb` e `.rpm` com `.rpm`, mesma arquitetura. Não instalar os pacotes no PC de trabalho só para medir. Na Fase 5, conferir também as dependências explícitas `libayatana-appindicator3-1`, `xdg-utils` e `desktop-file-utils` no pacote Tauri.

## 12. Regra Go / No-Go pré-registrada

**Não alterar estes critérios depois de ver os números.** A proposta operacional para transformar “empate” em algo verificável é:

- **Gate eliminatório:** qualquer falha funcional/de segurança, rodada formal inválida sem substituição documentada, sandbox afrouxado ou perda de dados => **No-Go**, independentemente da performance.
- **Empate de latência:** mediana do Tauri no máximo 10% pior e p95 no máximo 20% pior que o Electron, sem jank perceptível no teste tátil. Diferenças menores que a dispersão entre rodadas são empate.
- **Empate de memória/pacote:** mediana PSS/RSS e tamanho do instalador no máximo 5% maiores. CPU ociosa deve ser equivalente dentro da dispersão, sem atividade contínua explicável.
- **Go / Fase 5A:** todos os gates passam; abertura, troca e digitação empatam ou ganham segundo acima; PSS/RSS e pacotes empatam ou são menores; não há regressão offline bloqueante.
- **No-Go / Fase 5B:** regressão severa ou consistente além das faixas acima, jank perceptível, problema bloqueante de cookies/sandbox/Wayland-NVIDIA, ou memória/pacote acima da faixa de empate.
- **Zona cinzenta:** resultado misto ou dispersão alta não é promovido automaticamente a 5A; repetir com mais rodadas e levar a decisão ao usuário.

Registrar a escolha e a justificativa com links para os JSON:

- [ ] **5A — Tauri empata/ganha:** preparar packaging/CI/release 0.8 e somente então planejar a remoção do Electron.
- [ ] **5B — contingência:** manter Electron, registrar as regressões e tratar tamanho/correções sem apagar as evidências.
- [ ] **Decisão adiada:** faltam evidências ou há zona cinzenta.

Veredito: _pendente_

Responsável/data: _pendente_

Justificativa e caminhos dos JSON: _pendente_

## 13. Limpeza depois de preservar as evidências

Somente após terminar todos os testes e copiar o que será mantido. O guarda abaixo impede uma limpeza fora do diretório temporário criado nesta sessão:

```bash
[[ "$BENCH_ROOT" == /tmp/substandard-notes-0.8-bench-* ]] || { echo 'BENCH_ROOT inesperado'; exit 1; }
"${COMPOSE[@]}" down --volumes --remove-orphans
rm -f "$BENCH_ROOT/account.json" "$BENCH_ROOT/seed-report.json"
rm -rf "$BENCH_ROOT/profiles" "$BENCH_ROOT/results/container-web-dist"
```

Manter `raw/`, `results/` e `logs/` enquanto forem necessários à auditoria. Não remover a identidade mestra do chaveiro do SO: ela pode ser compartilhada com a instalação real. Não usar `docker compose down -v` no projeto padrão do repositório: a limpeza acima só é válida com o override e os nomes únicos desta sessão.
