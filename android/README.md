# Substandard Notes — Android (Kotlin + WebView)

The Android client is a thin **native Kotlin shell around the Android System WebView**. It replaces the previous React Native 0.89 + Hermes + Metro shell (`app/packages/mobile`, removed in 0.8): no React Native runtime, no Hermes, no Metro/Babel toolchain, no NDK, no CMake and **zero native `.so` libraries** in the APK.

- **Application ID:** `com.substandardnotes` (same package and signing scheme as the old shell)
- **minSdk 28** (Android 9) · **targetSdk/compileSdk 37** · JDK 17 · AGP 9.2.1 · Kotlin 2.3.21
- **Universal APK:** one build for arm64-v8a, armeabi-v7a, x86 and x86_64 — **~2.6 MB release** (measured 2.57 MiB; the React Native shell it replaces was 68.24 MiB)
- **UI:** 100% the web client from `app/packages/web/dist` — same interface, E2EE protocol `004`, sync, themes and 8 languages as web/desktop
- **Requires** Android System WebView (or Chrome) **111 or newer**

## Architecture

```text
MainActivity.kt          single Activity: lifecycle events, back button, keyboard/insets
                         (edge-to-edge + IME), theme/status-bar colors, FLAG_SECURE,
                         share intents (ACTION_SEND receiver), file chooser, localization
SubstandardWebView.kt    WebView configured fail-closed + WebViewAssetLoader serving
                         assets/web/ at https://appassets.androidplatform.net/
                         (replaces file:// + allowUniversalAccessFromFileURLs);
                         CustomInputConnection backspace fix; strict URL allowlisting
MobileBridge.kt          @JavascriptInterface entry points, each validating the
                         main-frame origin == https://appassets.androidplatform.net
                         before doing any work; background-thread dispatch, main-thread
                         replies via window.__snMobileReply
mobile-bridge.js         JS side of the bridge: installs window.reactNativeDevice
                         (environment/platform/appVersion + MobileDevice methods) and
                         window.ReactNativeWebView, so the web client needs no
                         Android-specific changes; O(1) Map-based pending calls
mobile-index.html        boot page: theme-boot.js, app.css, mobile-bridge.js, app.js;
                         paints var(--sn-boot-background) to avoid a black flash
NoteDatabase.kt          native SQLite (WAL, synchronous=NORMAL): items + kv_store
                         tables, one-query load chunks, WHERE uuid IN (...) batch reads
                         (chunked by 500), single BEGIN IMMEDIATE transaction writes
KeychainStore.kt         fail-closed keychain: AES-256-GCM key in AndroidKeyStore,
                         envelope version(1) || iv(12) || ciphertext+tag in
                         filesDir/keychain.enc, atomic write (tmp + fsync + rename),
                         chmod 0600; NO plaintext/SharedPreferences/localStorage fallback
BiometricsHelper.kt      androidx.biometric.BiometricPrompt (BIOMETRIC_STRONG |
                         DEVICE_CREDENTIAL on API 30+)
ShareAndExportHelper.kt  FileProvider share sheet, MediaStore Downloads export,
                         filename sanitization against path traversal
WebViewSecurity.kt       strict origin validation, external-URL allowlist
                         (https/http/mailto only; file/javascript/content/data/intent
                         blocked), fail-closed everywhere
```

The web assets are **not** checked in: the `syncWebAssets` Gradle task copies `app/packages/web/dist` into the APK assets under `web/` on every build, excluding `**/*.map` and the dist `index.html` (replaced by `assets/mobile-index.html`).

**Server requirement:** because the app is served from `https://appassets.androidplatform.net`, the home-server CORS allowlist must accept that exact origin (done in `server/packages/domain-core/src/Domain/Common/CorsOrigin.ts`). Sessions use `Authorization: Bearer` headers (API version v0 on Android), so no cross-site cookies are involved.

**Data migration:** none needed. Local data from the old React Native app is not migrated — sign in once on the new APK and notes sync encrypted from the server (protocol `004`).

## Build

Prerequisites: JDK 17, Android SDK with `platforms;android-37.0` and `build-tools;37.0.0` (point `sdk.dir` in `android/local.properties` or `ANDROID_HOME` at it), and Node.js 24 for the web build.

```bash
# 1. Build the web client (required first; syncWebAssets packages app/packages/web/dist)
cd app
node .yarn/releases/yarn-4.19.0.cjs install
node .yarn/releases/yarn-4.19.0.cjs build:web

# 2. Build the APK
cd ../android
./gradlew assembleProdDebug     # debug APK  -> app/build/outputs/apk/prod/debug/app-prod-debug.apk
./gradlew assembleProdRelease   # release APK -> app/build/outputs/apk/prod/release/app-prod-release.apk
```

Version is passed the same way as the old shell: `./gradlew assembleProdRelease -PversionName=0.8.0 -PversionCode=42` (local builds default to `0.8.0` / `1`). Release builds run R8 with resource shrinking.

No NDK or CMake is needed — the project is pure Kotlin + AndroidX (`appcompat`, `core-ktx`, `activity-ktx`, `webkit`, `biometric`) and has no Google Play Services dependency, so the APK works on de-Googled devices too.

## Test

```bash
cd android
./gradlew testProdDebugUnitTest        # Robolectric/JUnit unit tests (debug variant)
./gradlew testProdReleaseUnitTest      # same suite on the release variant
./gradlew verifyProdReleaseApk         # release gate: zero .map, zero .so, APK < 10 MiB
```

Unit suites in `app/src/test/java/com/substandardnotes/`:

- `WebViewSecurityTest` — origin allowlist, blocked schemes, spoofing rejection, filename sanitization
- `NoteDatabaseTest` — batch load chunks, >500-item `IN (...)` reads, transactional writes, delete/clear
- `KeychainStoreTest` — envelope format, tampered/truncated ciphertext errors, atomic writes

End-to-end on an emulator/device (debug build exposes the WebView over CDP):

```bash
node scripts/e2e/android-launch.mjs --apk android/app/build/outputs/apk/prod/debug/app-prod-debug.apk --variant debug
```

`android-launch.mjs` installs the APK, launches `com.substandardnotes/.MainActivity`, waits for the login screen, and fails on process death or logcat crashes. `scripts/e2e/android-webview.mjs` drives a full register → create note → reload flow over the WebView CDP socket, and `scripts/perf/measure-android.sh` measures cold start (`am start -W`) and memory (`dumpsys meminfo`).

## Signing

- **Debug:** signed with `app/debug.keystore` — the well-known public Android debug key, committed on purpose.
- **Release:** place your keystore at `android/app/keystore.keystore` and set `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEYSTORE_ALIAS` and `ANDROID_KEYSTORE_PRIVATE_KEY_PASSWORD`. Without them, the release build **falls back to the debug key** so CI never breaks.
- **CI:** the release workflow decodes the `ANDROID_KEYSTORE_BASE64` secret into `android/app/keystore.keystore`, runs `./gradlew assembleProdRelease verifyProdReleaseApk` and publishes `Substandard.Notes_<version>_android.apk`.
- **Never commit real keystores or secrets** — `android/.gitignore` excludes `*.keystore` (except `debug.keystore`), `keystore.keystore`, `local.properties`, `build/` and `.kotlin/`.

## Measured 0.8 results (Kotlin vs React Native)

Full data: `scripts/perf/android-0.8-results.md` (after) and `scripts/perf/android-0.8-baseline.json` (before), measured on an emulator with 5 rounds per side.

| Metric | React Native (before) | Kotlin + WebView (after) |
| --- | ---: | ---: |
| Release APK | 68.24 MiB | **2.57 MiB** (–96.2%) |
| Debug APK | 152.53 MiB | 10.71 MiB (–93.0%) |
| Idle memory (TOTAL PSS median) | 122.59 MiB | 88.95 MiB (–27.4%) |
| Native `.so` libraries in APK | 4 ABIs (~56.9 MiB) | **0** |
| Source maps in release APK | ~9 MiB leaked | **0** (gate-enforced) |

The honest caveat, documented in the results file: `am start -W` TotalTime is higher on the Kotlin shell because `MainActivity.onCreate` initializes the WebView synchronously (the RN shell mounted it asynchronously after the first frame), so that metric is not a like-for-like time-to-interactive comparison.

A second caveat applies to the memory row: `dumpsys meminfo com.substandardnotes` measures **only the main app process** and omits the separate sandboxed WebView renderer process (`...:sandboxed_process0`, another PID) that has run Blink/V8/DOM/libsodium-WASM since Android 8.0. The ~34 MiB main-process reduction is real (Hermes + RN runtime removal; both clients use the system WebView), but total app+renderer RAM is higher than the numbers above on both sides, and the total percentage reduction is smaller than –27.4% (roughly ~17–19% if the renderer adds ~60–80 MiB on both sides).
