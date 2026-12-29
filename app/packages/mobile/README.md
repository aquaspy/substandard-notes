# Substandard Notes mobile

React Native shell for Android and iOS. The app loads the web client from `html/Web.bundle/src/` inside a WebView and exposes the device bridge.

Android is the active target and release APKs can be signed in CI. iOS is PWA-only for now; there is no native iOS build in this repository.

## Android build

Requirements: Node.js 22.24.0, JDK 17, Android SDK 36, build-tools 36.0.0, NDK 27.1.12297006 and CMake 3.22.1.

React Native 0.78 peers on React 19. Keep the mobile package on `react@19.0.0`; do not let it resolve the web client's React 18. The React 19 renderer requires `ReactSharedInternals.S`, and an 18.x runtime crashes at boot with `Cannot read property 'S' of undefined`.

```bash
cd app
node .yarn/releases/yarn-4.19.0.cjs install
node .yarn/releases/yarn-4.19.0.cjs build:web
node .yarn/releases/yarn-4.19.0.cjs workspace @standardnotes/mobile bundle:web
node .yarn/releases/yarn-4.19.0.cjs workspace @standardnotes/mobile android:bundle
cd packages/mobile/android
./gradlew :app:assembleProdDebug
```

The debug APK lands in `app/build/outputs/apk/prod/debug/`.

### Signed release APK

Put the project keystore at `android/app/keystore.keystore` (never commit it) and export:

```bash
export ANDROID_KEYSTORE_PASSWORD=...
export ANDROID_KEYSTORE_ALIAS=...
export ANDROID_KEYSTORE_PRIVATE_KEY_PASSWORD=...
./gradlew :app:assembleProdRelease -PversionName=0.1.0 -PversionCode=1
```

The release APK lands in `app/build/outputs/apk/prod/release/`. R8/minification is enabled. Without a keystore, the release build falls back to the debug signing config, and CI uses `assembleProdDebug` instead.

The bundled web client is copied by `bundle:web`. The default server URL comes from the web build (`config.js` / `DEFAULT_SYNC_SERVER`). For a custom server, use the ServerPicker inside the app or set `FORCE_LEGACY_SESSIONS=true` on a cross-site home-server so header sessions work inside the WebView.

## App identity

- Display name: Substandard Notes
- Android application ID: `com.substandardnotes`
- Internal Java package: `com.standardnotes`
- Android `versionCode`/`versionName` come from Gradle properties supplied by CI
- iOS bundle and target names remain upstream `StandardNotes` until a Mac/Apple Developer setup exists

## Tests

```bash
node .yarn/releases/yarn-4.19.0.cjs workspace @standardnotes/mobile tsc
node .yarn/releases/yarn-4.19.0.cjs workspace @standardnotes/mobile lint
```

`scripts/e2e/android-webview.mjs` needs a running emulator/device and the WebView DevTools socket. See `scripts/perf/README.md`.

## What is kept from the native layer

- `react-native-keychain` and `react-native-mmkv`
- `react-native-fingerprint-scanner` for biometrics
- `react-native-flag-secure-android` and `react-native-privacy-snapshot` for screenshot protection
- `react-native-share` and `react-native-fs` for JSON backup import/export and text sharing
- `react-native-webview` and the custom Android WebView client

Billing, store-review prompts, binary attachment viewing and Detox were removed because they are not part of Substandard Notes.

## License

The shell derives from `standardnotes/app` and keeps the AGPL-3.0 license. See `../../UPSTREAM.md`.
