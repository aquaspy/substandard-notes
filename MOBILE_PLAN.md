# Plano — Cliente Mobile (Substandard Notes: Android + camada compartilhada iOS)

> **Escopo:** Enxugar `app/packages/mobile` para o mesmo padrão limpo do Desktop/Server, mantendo 100% da criptografia E2EE zero-knowledge, biometria, Keychain e proteção de tela. Foco executável imediato no **Android** (que dá para compilar e testar localmente/CI); a limpeza da camada React Native (`src/`) beneficia **Android e iOS** ao mesmo tempo, e `ios/` fica preparado/higienizado sem exigir Mac agora.

---

## 1. Descoberta importante sobre a arquitetura atual

`app/packages/mobile` **não** é uma UI reescrita do zero em React Native: ele é um **wrapper fino em `react-native-webview`** (`MobileWebAppContainer.tsx`) que empacota o build de `app/packages/web` (`yarn bundle:web` copia `../web/dist` para `html/Web.bundle/src/web-src/`) e adiciona pontes nativas:

- **O que deve ficar (core de valor):**
  - `react-native-webview` (`MobileWebAppContainer.tsx`, `CustomAndroidWebView.tsx`)
  - `react-native-keychain` + `react-native-mmkv` (armazenamento seguro / local)
  - `react-native-fingerprint-scanner` (biometria)
  - `react-native-flag-secure-android` + `react-native-privacy-snapshot` (bloqueio de prints/miniatura no multitarefa)
  - `react-native-share` + `react-native-fs` (export/import de backup JSON e compartilhamento)
  - `ReceivedSharedItemsHandler.ts` (receber texto compartilhado de outros apps)
  - `@notifee/react-native` (notificações locais, se ainda usadas)
- **Legado do Standard Notes oficial encontrado:**
  - `src/PurchaseManager.ts` + `react-native-iap` + `missingDimensionStrategy 'store', 'play'` no `android/app/build.gradle` (billing Google Play / App Store)
  - `src/ReviewService.ts` + `react-native-store-review` (popup de avaliação na loja)
  - `react-native-file-viewer` (visualização de anexos binários que o Substandard Notes não tem)
  - `detox` em `package.json` e `proguardFile ...detox...` em `android/app/build.gradle`
  - `android/app/src/main/res/values/strings.xml` ainda referencia `https://app.standardnotes.com/.well-known/assetlinks.json`
  - `package.json` ainda com versão legada `3.59.7` e `author: "Standard Notes."`
  - Release `v0.1.0` publicou `app-prod-debug.apk` (debug) em vez de `app-prod-release.apk` assinado

> **Bônus prático:** como o mobile empacota `../web/dist`, qualquer mudança na UI de `app/packages/web` é herdada automaticamente por **Web, Desktop (Electron) e Mobile** na próxima compilação.

---

## 2. Fases de execução

### Fase 1 — Limpeza da camada compartilhada (`app/packages/mobile/src` + `package.json`)
*(Beneficia Android e iOS ao mesmo tempo)*
- [ ] **Remover billing/IAP:** excluir `src/PurchaseManager.ts`, remover `react-native-iap` do `package.json` e limpar callbacks/mensagens de compra em `MobileWebAppContainer.tsx` e `src/Lib/MobileDevice.ts`.
- [ ] **Remover prompt de avaliação de loja:** excluir `src/ReviewService.ts`, remover `react-native-store-review` e referências.
- [ ] **Remover legado de anexos binários:** remover `react-native-file-viewer` e fluxos exclusivos de download/preview de arquivos pagos em `MobileDevice.ts` (preservando `react-native-fs` e `react-native-share` para backups JSON e compartilhamento de texto).
- [ ] **Remover `detox` (se sem suíte ativa):** tirar `detox` do `package.json` e a linha `proguardFile` do Detox em `android/app/build.gradle`.
- [ ] **Alinhar metadados do pacote:** atualizar `version` para `0.1.0` (ou versão da release), `author` e limpar scripts obsoletos em `package.json`.

### Fase 2 — Branding, segurança e limpeza nativa do Android (`android/`)
- [ ] **Limpar `strings.xml`:** remover ou apontar `asset_statements` para `https://substandardnotes.com/.well-known/assetlinks.json` (hoje aponta para `app.standardnotes.com`).
- [ ] **Ícones e splash do Substandard Notes:** substituir ícones `mipmap-*` antigos pelo monograma `s_` oficial (`#0F172A` / `#F8FAFC`).
- [ ] **Auditar `AndroidManifest.xml` e `android/app/build.gradle`:**
  - Remover `missingDimensionStrategy 'store', 'play'` e permissões não usadas (ex.: billing/câmera se sobrarem).
  - Manter `applicationId "com.substandardnotes"` e validar `versionCode` / `versionName` parametrizados pela tag de release.
  - Revisar `android:allowBackup="false"` (evitar backup em nuvem não criptografado pelo Android Auto Backup).
- [ ] **Build Release assinado (substituir `prodDebug`):**
  - Configurar keystore própria do Substandard Notes (armazenada com segurança fora do repo e via GitHub Actions Secrets: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEYSTORE_ALIAS`, `ANDROID_KEYSTORE_PRIVATE_KEY_PASSWORD`).
  - Testar `enableProguardInReleaseBuilds = true` (R8/minificação) e opcionalmente ABI splits (`arm64-v8a`, `armeabi-v7a`) para reduzir drasticamente o tamanho do APK.

### Fase 3 — Servidor customizado, WebView e compatibilidade pós-Node 22 / Yarn 4
- [ ] **Validar `yarn bundle:web` + `yarn android:bundle` + Gradle** já sob Node 22.14 e Yarn 4.19 (pós-`CLEANUP_PLAN.md`).
- [ ] **Testar servidor customizado dentro do WebView:** confirmar que o fluxo do `ServerPicker` e a negociação de sessão (`20200115` header Bearer) funcionam 100% dentro do `CustomAndroidWebView` sem problemas de CORS, cookies ou storage.
- [ ] **Verificar pontes nativas críticas:** biometria, Keychain, `FLAG_SECURE`, export/import de backup JSON e compartilhamento de texto para o app.

### Fase 4 — iOS (`ios/`): estratégia realista sem Mac
- [ ] **Curto prazo (sem Mac / sem conta Apple Developer):**
  - Garantir que a limpeza da Fase 1 não deixa imports quebrados no código JS compartilhado.
  - Remover do `ios/Podfile` apenas dependências deletadas na Fase 1 (`react-native-iap`, `react-native-store-review`, `react-native-file-viewer`) se necessário manter consistência, sem prometer build iOS sem validação em macOS.
  - Documentar no README que no iOS sem App Store existem duas opções: usar `substandardnotes.com` como **PWA no Safari** (grátis, sem expiração) ou sideload futuro de `.ipa`.
- [ ] **Futuro (quando houver interesse real em iPhone):**
  - Adicionar job `macos-latest` no GitHub Actions para compilar `.ipa` sem assinatura (para AltStore/SideStore) ou assinado para TestFlight/App Store (requer Apple Developer US$ 99/ano + renomeação de bundle ID/schemes `StandardNotes` -> `SubstandardNotes` no Xcode).

### Fase 5 — CI/CD e Critérios de Pronto ("Prove It Works")
- [ ] **Atualizar `.github/workflows/release.yml`:**
  - Trocar o build Android de `assembleProdDebug` para `assembleProdRelease` (assinado com keystore próprio via Secrets, com fallback limpo para debug apenas em PRs/CI sem secrets).
  - Publicar `Substandard.Notes_<versao>_android.apk` junto com os pacotes Electron na release.
- [ ] **Validação prática no aparelho Android (`moto g56 5G`):**
  - Instalação limpa do APK release (sem conflito com debug).
  - Login/registro no servidor padrão e em servidor customizado cross-site.
  - Sync bidirecional de notas com o Desktop/Web.
  - Biometria, bloqueio de screenshot, uso offline e import/export de backup JSON.
