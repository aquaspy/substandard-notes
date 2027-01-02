# Plano — Cliente Desktop Electron (Substandard Notes)

> [!NOTE]
> **Superseded (release 0.8):** a comparação Tauri vs Electron foi encerrada com veredito a favor do Electron. `clients/tauri/` foi **removido** (arquivo na branch `archive/tauri-client`) e este plano é mantido apenas como registro histórico. O plano ativo é o da release 0.8 "Electron Turbinado".

> **Decisão:** Adotar `app/packages/desktop` (Electron) como cliente desktop principal do Substandard Notes. Manter `clients/tauri/` apenas como protótipo/experimento (sem publicar nas releases por enquanto).

---

## 1. Estado atual no repositório

- `app/packages/desktop` já existe e já está em **`electron@45.8.2`** com **`electron-builder@^26.18.0`**.
- `package.json` já tem branding parcial (`appId: com.substandardnotes.desktop`, `executableName: substandard-notes`, `publish` para `aquaspy/substandard-notes`, protocolo `substandardnotes://`).
- Porém, ainda carrega muito código legado do Standard Notes oficial:
  - `@electron/remote` + `app/javascripts/Main/Remote/`
  - `ExtensionsServer.ts` e `Main/Packages/` (servidor local de extensões/plugins que o Substandard Notes não usa)
  - `Main/HomeServer/` (home-server embutido no desktop)
  - `Window.ts` apontando dicionários do spellcheck para `https://dictionaries.standardnotes.org/9.4.4/`
  - Versão legada (`3.110.223`) e scripts legados de assinatura/release (`jsign/`, `notarizeMac.js`, `windowsSign.js`, `snap`)
  - `.github/workflows/release.yml` atualmente builda apenas `clients/tauri`

---

## 2. Objetivos do cliente Electron customizado

1. **Mais leve e rápido que o Standard Notes oficial** — só texto puro (`PlainEditor`), sem extensões/iframes/Super Editor/billing, boot rápido e menor consumo de RAM.
2. **Spellcheck multi-idioma funcionando de primeira** — `pt-BR`, `en-US` e outros idiomas selecionáveis no menu, com sugestões no clique direito em Linux, Windows e macOS.
3. **Seguro por padrão (hardening Electron)** — sem `@electron/remote`, `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, CSP estrita e navegação externa bloqueada.
4. **Primeira classe no Linux (incluindo Wayland/Hyprland)** — suporte limpo a Wayland (`--ozone-platform-hint=auto`), `.AppImage`, `.deb` e `.rpm` gerados automaticamente no GitHub Actions.
5. **Compatível com servidor customizado** — herdando a negociação automática de sessão e o `ServerPicker` corrigido do `@standardnotes/web`.

---

## 3. Fases de execução

### Fase 1 — Auditoria e limpeza de legado (subtrair antes de adicionar)
- [ ] **Mapear o que o `app/packages/desktop` realmente usa** na inicialização (`app/index.ts`, `app/application.ts`, `Window.ts`, `Preload.ts`, `Renderer.ts`).
- [ ] **Remover servidor de extensões e pacotes legados:** `Main/ExtensionsServer.ts`, `Main/Packages/` e testes associados (`extServer.spec.ts`, `packageManager.spec.ts`), já que o Substandard Notes é plain-text only.
- [ ] **Decidir sobre `Main/HomeServer/` (embutido no desktop):**
  - *Recomendação:* remover do cliente desktop (o usuário roda o servidor próprio via Docker/VPS ou usa `substandardnotes.com`), eliminando módulos nativos SQLite/`electron-rebuild` do pacote do cliente e reduzindo bastante o tamanho e complexidade do build.
- [ ] **Limpar módulos/referências de arquivos binários e billing** que não existem no Substandard Notes (ex.: `Main/FileBackups/` de attachments — mantendo backups locais de notas em JSON).
- [ ] **Auditar dependências do `package.json`:** remover o que ficar sem uso (`@electron/remote`, `decrypt`, `axios` se redundante, etc.) e alinhar a versão do pacote com o versionamento do Substandard Notes (`0.1.x` / `0.2.0`).

### Fase 2 — Segurança e hardening do Electron
- [ ] **Remover `@electron/remote`** e substituir qualquer uso restante por IPC explícito e tipado em `Preload.ts` (`contextBridge.exposeInMainWorld`).
- [ ] **Confirmar flags seguras no `BrowserWindow` (`Window.ts`):**
  - `contextIsolation: true`
  - `nodeIntegration: false`
  - `sandbox: true`
  - `webSecurity: true`
  - `spellcheck: true`
- [ ] **Travar navegação e popups:** `will-navigate` e `setWindowOpenHandler` permitindo abrir apenas URLs `http:`/`https:` no navegador do sistema via `shell.openExternal`, bloqueando `file://`, `javascript:`, etc.
- [ ] **Revisar CSP e permissões (`session.setPermissionRequestHandler`):** negar câmera, microfone, geolocalização e notificações não solicitadas por padrão.
- [ ] **Verificar armazenamento seguro de credenciais/chaves (`Main/Keychain/`):** garantir que funciona sem depender do `keytar` legado se o `safeStorage` nativo do Electron 45 já cobrir Linux (Secret Service/KWallet), macOS e Windows.

### Fase 3 — Spellcheck, Linux/Wayland e UX nativa
- [ ] **Spellcheck (`SpellcheckerManager.ts` + `Window.ts`):**
  - Remover a URL da Standard Notes oficial (`https://dictionaries.standardnotes.org/9.4.4/`) e usar o comportamento padrão do Electron/Chromium para download de dicionários (ou URL própria configurável).
  - Validar seleção simultânea de `pt-BR` + `en-US`, sugestões no menu de contexto e "Adicionar ao dicionário".
- [ ] **Linux & Wayland:**
  - Garantir suporte nativo a Wayland (`--ozone-platform-hint=auto` ou detecção via `XDG_SESSION_TYPE=wayland`) com fallback limpo para X11.
  - Verificar `StartupWMClass`, ícone na barra/dock/tray e atalhos de teclado.
- [ ] **Branding Substandard Notes:**
  - Substituir ícones antigos pelos assets finais do Substandard Notes (`s_` monogram: `Icon-512x512.png`, `icon.icns`, `icon.ico`, `icon.iconset`, tray icon).
  - Revisar menus (`Main/Menus/`), título da janela, About dialog e strings removendo referências à Standard Notes.

### Fase 4 — Otimização de performance e tamanho
- [ ] **Medir baseline** (antes e depois):
  - Tempo de cold start até `ready-to-show` / editor interativo.
  - Consumo de RAM (processo main + renderer + GPU) em idle e com centenas de notas.
  - Tamanho final dos artefatos (`.AppImage`, `.deb`, `.rpm`).
- [ ] **Otimizar boot e bundle:**
  - `show: false` + mostrar janela em `ready-to-show` (evita flash branco).
  - Revisar `desktop.webpack.prod.js` (tree-shaking, source maps fora do bundle final de produção, minificação).
  - Lazy-load de módulos não críticos no processo principal (tray, updater, backups).
- [ ] **Auto-updater (`UpdateManager.ts`):**
  - Garantir que busca atualizações exclusivamente no GitHub Releases de `aquaspy/substandard-notes` (com opção de desativar e sem falhar ruidosamente offline).

### Fase 5 — Build, testes e GitHub Actions (`.github/workflows/release.yml`)
- [ ] **Build local verificado no `aquaspc`:**
  - `yarn build` (web + desktop), `yarn lint`, `yarn tsc`, testes `ava` atualizados.
  - Gerar `.AppImage`, `.deb` e `.rpm` via `electron-builder` e testar abrindo o binário real (login em servidor customizado, sync, spellcheck `pt-BR` + `en-US`, import/export JSON, fechar/reabrir).
- [ ] **Atualizar `.github/workflows/release.yml`:**
  - Substituir o job `desktop` de Tauri por Electron (`electron-builder --linux AppImage deb rpm`).
  - Manter `afterSign` (`notarizeMac.js`) condicional para não quebrar builds sem certificado Apple.
  - (Futuro) Adicionar jobs opcionais para Windows (`.exe` NSIS) e macOS (`.dmg`/`.zip`) quando fizer sentido.
- [ ] **Arquivar Tauri como protótipo:**
  - Adicionar uma nota curta em `clients/tauri/README.md` (e no README principal) deixando claro que o Tauri está mantido apenas como protótipo e que o cliente desktop oficial é `app/packages/desktop` (Electron).

---

## 4. Critérios de pronto ("Prove It Works")

- [ ] App Electron abre rápido no Linux (Wayland/Hyprland) com o ícone e branding do Substandard Notes.
- [ ] Spellcheck funciona simultaneamente em `pt-BR` e `en-US` com sugestões no clique direito.
- [ ] Login/registro/sync funciona tanto no servidor padrão quanto em servidor customizado cross-site.
- [ ] `@electron/remote` removido e `sandbox: true` + `contextIsolation: true` + `nodeIntegration: false` ativos.
- [ ] Métricas de cold start, RAM e tamanho de pacote medidas e registradas.
- [ ] Workflow de release no GitHub gera e publica `.AppImage`, `.deb` e `.rpm` limpos.
