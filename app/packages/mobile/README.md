# Substandard Notes mobile

React Native shell for Android and iOS. The app loads the web client from `html/Web.bundle/src/` inside a WebView and exposes the device bridge.

This is a prototype, not a published app. Android debug builds were tested against a local stack. iOS was not built.

## Android build

Requirements: Node.js 22.14.0, JDK 17, Android SDK 36, build-tools 36.0.0, NDK 27.1.12297006 and CMake 3.22.1.

```bash
cd app
yarn install
yarn workspace @standardnotes/mobile bundle:web
cd packages/mobile/android
./gradlew :app:assembleProdDebug
```

The APK lands in `app/build/outputs/apk/prod/debug/`.

The bundled `html/Web.bundle/src/index.html` points at `http://10.0.2.2:8080/api`, which reaches the host from the Android emulator. Change that URL for a physical device, or inject the server URL from native code before the page loads.

## App identity

- Display name: Substandard Notes
- Android application ID: `com.substandardnotes`
- Internal Java package: `com.standardnotes`
- iOS bundle and target names: upstream `StandardNotes` for now

## Tests

```bash
node scripts/e2e/android-webview.mjs
```

Start the emulator, launch the app, and forward the WebView DevTools socket first. See `scripts/perf/README.md`.

## License

The shell derives from `standardnotes/app` and keeps the AGPL-3.0 license. See `../../UPSTREAM.md`.
