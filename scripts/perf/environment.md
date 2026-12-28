# Environment probe (PR0)

Recorded on 2026-12-28 before any performance change, from commit `7615371`.
The point is to know what can be verified on this machine before paying for
work that needs a toolchain.

## Host

| Item | Value | Command |
| --- | --- | --- |
| OS | Omarchy, Linux 7.3.10-6-omarchy x86_64 | `uname -srm` |
| CPU | Intel Core i5-14600KF, 20 threads | `nproc` |
| RAM | 62 GiB | `free -g` |
| Load at probe | 0.03 average | `uptime` |
| Node | v26.14.0 (repo builds use Node 22.14.0 through `mise`) | `node --version` |
| Chromium | 159.0.8154.112 | `chromium --version` |
| Podman | 6.2.1 | `podman --version` |
| Docker CLI | 29.10.1, daemon not reachable for this user | `docker info` |
| Rust / Cargo | 1.99.1 | `rustc --version` |
| WebKitGTK | 2.54.3 | `pkg-config --modversion webkit2gtk-4.1` |
| GTK3 / libsoup3 | 3.24.52 / 3.8.1 | `pkg-config` |
| Java | Temurin 25.0.5.1 through `mise` | `mise x java@... -- java -version` |
| Android SDK / adb / sdkmanager | missing, `ANDROID_HOME` unset | `command -v adb sdkmanager` |

## Container runtime

`docker info` fails for this user, so the stack runs through rootless Podman's
Docker-compatible API:

```bash
podman system service --time=0 unix:///tmp/opencode/podman.sock &
export DOCKER_HOST=unix:///tmp/opencode/podman.sock
docker compose up -d --build
```

`docker compose up`, `ps`, `restart` and `inspect` all work over that socket.
The daemon socket does not survive a reboot, so a long session restarts the
service first.

Result: **VERIFIED** for the web stack.

## Web harness

`npm ci --prefix scripts/perf` installs `playwright-core` 1.56.1. Chromium opens
the app and completes the full flow. The harness was validated by running it
against the pre-change stack.

Result: **VERIFIED**.

## Android

Installed after the first probe: `jdk17-openjdk`, `android-tools`, `android-udev`,
`android-sdk-cmdline-tools-latest`, SDK components in `~/Android/Sdk` (platform
36, build-tools 36.0.0, NDK 27.1.12297006, CMake 3.22.1, platform-tools,
emulator), and the `medium_phone` AVD on the x86_64 API 36 image. Gradle 8.12
runs on JDK 17, and `:app:assembleProdDebug` produces an APK. `/dev/kvm` is
available and the emulator boots headless.

`avdmanager` from command-line tools 24.0 no longer understands the current
system-image packages. Use `android emulator create <profile>` instead. The AUR
profile script points `ANDROID_HOME` at `/opt/android-sdk`, while the SDK lives in
`~/Android/Sdk`, so override it in the shell or rely on
`android/packages/mobile/android/local.properties`.

Result: **VERIFIED**.

## Tauri / desktop

Rust, Cargo, GTK3, libsoup3, WebKitGTK 4.1, librsvg, libayatana-appindicator and
the Tauri CLI 2.11.4 are installed. `cargo build --release` produces the
prototype binary. WebKitGTK needs `GDK_BACKEND=x11` and
`WEBKIT_DISABLE_DMABUF_RENDERER=1` on this NVIDIA/Wayland host; without them the
window opens but the page never reports ready.

Result: **VERIFIED** for build and runtime, with the X11 caveat.

## What this means

- PR1 and PR2 can run end to end on this machine.
- PR3 and PR4 can be built and tested, but the live check must reuse the Podman
  socket.
- PR5 stays unverified until the Android toolchain exists. Do not approve it by
  proxy.
- PR6 needs the Tauri CLI; the comparison against Electron also needs a working
  Electron build of this fork, which does not exist yet.
