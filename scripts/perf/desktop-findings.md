# Desktop shell findings (PR6)

Measured on 2026-12-28 on Omarchy, Linux 7.3.10, i5-14600KF, 62 GiB RAM, under
XWayland. Both shells loaded the same running Substandard Notes stack at
`http://localhost:8080`, the same web build and the same signed-out UI. Three
runs per side, 60 seconds idle before sampling.

## Numbers

| Metric | Tauri 2.11.4 | Electron 35.2.0 | Difference |
| --- | ---: | ---: | ---: |
| Startup median | 235 ms | 259 ms | 9% faster, inside the spread |
| Startup range | 233 to 239 ms | 229 to 562 ms | Electron has one outlier |
| RSS after idle, median | 540 MB | 916 MB | 41% lower |
| RSS range | 540 MB | 907 to 920 MB | |
| Shell binary | 12.5 MB | 273 MB installed Electron tree | |

RSS is the sum of `VmRSS` over the whole process tree, so shared pages are
counted more than once. The absolute numbers overstate real memory. The method
is identical on both sides, so the relative gap is the useful part.

Startup is not a measurable win. Electron's median was 24 ms slower, but one
Electron run took 562 ms, larger than the gap. Verdict: inconclusive on startup.

## Decision gate

The plan required Tauri to use at least 25% less RAM and not start more than 10%
slower than an equivalent Electron build. Tauri used 41% less and started within
noise. The gate passes for memory. Startup is a tie.

## Functional check

The shell loads the web app, registers an account, creates a note, and the note
and session survive a full app restart. Screenshots in the verification folder.

Two configuration details matter:

- **`Domain=localhost` cookies are rejected by WebKitGTK.** With the compose
  default `COOKIE_DOMAIN=localhost`, the server logs
  `No cookies provided for cookie-based session token` and the app asks for the
  password again. Chromium accepts the same cookie. Running the server with
  `COOKIE_DOMAIN=127.0.0.1` and opening `http://127.0.0.1:8080` works.
- `crypto.subtle` is available on `http://localhost` and `http://127.0.0.1`
  because both are secure contexts. A hostname such as `127.0.0.1.nip.io`
  resolves to loopback but is not a secure context, so registration fails with
  `crypto.subtle` undefined.

The durable fix is to omit the `Domain` attribute for `localhost` so the cookie
is host-only and WebKit accepts it. That touches the auth cookie factory, so it
was left out of this performance round.

## Security gate (fails as built)

The performance gate passes. The security gate does not, in the state measured.

Runtime evidence from this machine:

| Process | Seccomp | NoNewPrivs | User namespace |
| --- | --- | --- | --- |
| Electron renderer (`sandbox: true`) | 2, one filter | 1 | separate |
| Tauri `WebKitWebProcess` | 0 | 0 | same as parent |

The Tauri prototype also:

- sets `security.csp` to `null`;
- loads `http://localhost:8080` as a remote page instead of bundled assets, so
  the server can serve new JavaScript into the shell at any time;
- has no navigation handler and no external-link allowlist;
- has no updater or signed-update story.

The Standard Notes Electron window sets `sandbox: true`,
`contextIsolation: true`, `nodeIntegration: false`, denies navigation away from
the app URL, and opens external links only through an allowlist. Its renderer is
sandboxed in practice, as the table shows.

The encryption model is unchanged in both shells. The password, key derivation
and local ciphertext stay in the web app. What changes is the shell's ability to
contain a compromised page or renderer. A remote-URL shell makes a compromised
server a client-code-execution path, which bundled assets do not.

Tauri's Rust backend is a smaller attack surface than Electron's Node main
process, and Tauri 2 capabilities are stricter than unrestricted IPC. That is a
real advantage once the app needs IPC. This prototype uses no IPC, so the
advantage is unused, while the engine sandbox gap is active.

The other side matters as much. The upstream Standard Notes desktop, including
the pinned commit this fork uses and upstream `main`, pins Electron 35.2.0.
That version was published on 2025-04-18; the npm `latest` is 45.8.2. Electron
supports the latest three majors, so 35 is long out of support and carries an
unpatched Chromium. The fork is not behind upstream on Electron. Upstream is
behind on Electron.

So the real comparison is not "Tauri versus secure Electron". It is "Tauri
prototype versus an architecturally hardened Electron client running an
end-of-life engine". That changes the order of work.

## Electron 35 to 45 upgrade

Upgraded the desktop package to Electron 45.8.2, electron-builder 26.18.0,
electron-updater 6.8.11 and @electron/rebuild 4.2.1. Configuration kept:
`sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, local
`file://` assets, the CSP in `app/index.html`, and the navigation handlers.

| Metric | Electron 35.2.0 | Electron 45.8.2 | Change |
| --- | ---: | ---: | ---: |
| Startup to `did-finish-load` | 981 ms | 708 ms | 28% faster |
| CPU time to ready | 1370 ms | 1060 ms | 23% lower |
| Idle CPU | 1.28% | 0.97% | 24% lower |
| RSS after idle | 1000 MB | 1009 MB | flat |
| Electron distribution | 273 MB | 275 MB | flat |

Three runs per side, 60 seconds idle, same machine, same web build, same server,
same signed-out state. The startup difference is larger than the run-to-run
spread. RSS and disk did not improve.

The renderer on 45 still shows `Seccomp: 2`, `NoNewPrivs: 1` and separate pid and
network namespaces. The security posture is the one the app already had, with a
current Chromium.

Compatibility fix: Electron 45 removed the `Buffer` global from the sandboxed
renderer and the preload. The web app uses it for base64 helpers, so the app now
loads a bundled `buffer/` polyfill in both worlds before `app.js`. This keeps
`nodeIntegration` disabled; enabling Node would have been the insecure fix.

Optimizations tried and rejected:

- `--disable-features=SpareRendererForSitePerProcess`: 1007.8 MB against 1009.4
  MB, inside the noise.
- `spellcheck: false`: 700 ms startup and 1039 MB RSS against 708 ms and 1009 MB,
  with a wider spread and no gain. Reverted; spellcheck stays on.

Functional blocker found: with the app on `file://` and a plain-HTTP self-host,
Chromium stores no session cookie. The server logs `No cookies provided for
cookie-based session token`. `SameSite=Lax` is not sent on cross-site requests,
and `SameSite=None` requires `Secure`. This is a self-host cookie rule, not an
Electron 45 regression. The official client targets HTTPS. A desktop
self-host client needs HTTPS with `SameSite=None; Secure`, or it must load the
app same-origin from the server.

## What this does and does not prove

- It measures shell overhead only: a window that loads a URL, nothing else.
- It does not prove offline cold start. The prototype loads the configured server
  URL instead of the bundled `dist`. A bundled app runs under `tauri://localhost`
  and cookies from a plain-HTTP self-host do not survive that origin. Solving
  that needs a custom protocol, a local proxy, or HTTPS.
- It does not prove product parity. Tray, updater, embedded home-server, deep
  links and auto-update are absent from the prototype.
- WebKitGTK on this NVIDIA/Wayland host needs `GDK_BACKEND=x11` and
  `WEBKIT_DISABLE_DMABUF_RENDERER=1`; otherwise the window opens but the page
  never reports ready.
- Electron's installed tree includes Chromium. The comparison is shell plus
  engine, which is what a user installs.

## Recommendation

Do not switch the desktop client to Tauri yet. The Electron upgrade is the better
first move and is implemented in this tree: it fixes the end-of-life Chromium and
cuts startup and CPU by roughly a quarter, with no RAM or disk gain.

Tauri still passes the performance gate and fails the security gate in the state
measured. Neither current option is fully satisfactory: the Tauri prototype is
unsandboxed and loads remote code, while the Electron client still needs its
self-host cookie story fixed for HTTP.

If the Tauri path is pursued, a shell must meet this checklist:

1. bundle the web assets and serve them from a custom protocol, with no remote
   code loading;
2. set a strict CSP in the shell and in the web app;
3. enable the WebKitGTK sandbox and verify `Seccomp: 2`, `NoNewPrivs: 1` and a
   separate user namespace for the web process;
4. deny navigation away from the app origin and send external links to the
   system browser through an allowlist;
5. scope Tauri capabilities per window, with no default permissions and devtools
   off in release;
6. require HTTPS for non-loopback servers and reject invalid certificates;
7. ship signed updates, or document that the OS package manager is the update
   path;
8. keep the localhost session cookie host-only, and use Secure with SameSite on
   HTTPS.

Only after those pass does the comparison become framework against framework
instead of prototype against hardened product. The residual difference remains
WebKitGTK against Chromium: patch cadence on Linux depends on the distribution,
and the Chromium sandbox is more mature. That difference has to be accepted
explicitly, not hand-waved.

Android stays React Native with the WebView. The APK smoke test passed against
the same server, and bundle work in the web client reaches it without a rewrite.
