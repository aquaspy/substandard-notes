/**
 * Pure CORS origin classification shared by the home-server and the api-gateway.
 * Kept free of framework imports so it stays trivially testable.
 *
 * The Android client (Kotlin + WebView, release 0.8) serves its bundled frontend
 * through WebViewAssetLoader from a fixed HTTPS origin:
 *   - `https://appassets.androidplatform.net`
 * This origin is matched exactly; look-alike origins such as
 * `https://appassets.androidplatform.net.evil.com` (suffix spoofing) or
 * `http://appassets.androidplatform.net` (scheme downgrade) are rejected.
 */

export const ANDROID_WEBVIEW_ORIGIN = 'https://appassets.androidplatform.net'

/** True when the origin is exactly the Android WebView (WebViewAssetLoader) origin. */
export function isAndroidWebViewOrigin(origin: string | undefined | null): boolean {
  if (!origin) {
    return false
  }
  return origin === ANDROID_WEBVIEW_ORIGIN
}

/**
 * Strict-mode CORS decision, shared by the home-server and the api-gateway.
 *
 * Returns true when the request origin may be reflected in `Access-Control-Allow-Origin`.
 * Recognized client origins (`file://`, `moz-extension://`, loopback `http://localhost`
 * and the Android WebView origin) are always allowed, even when `corsAllowedOrigins`
 * lists extra domains. When no extra origins are configured the whitelist is open.
 */
export function isAllowedCorsOrigin(requestOrigin: string | undefined, corsAllowedOrigins: string[]): boolean {
  const originIsNotFilled = !requestOrigin || requestOrigin === 'null'
  const fromDesktopApp = requestOrigin?.startsWith('file://') ?? false
  const fromFirefoxClipper = requestOrigin?.startsWith('moz-extension://') ?? false
  const fromSelfHostedAppOnHttpPort = requestOrigin === 'http://localhost'
  const fromSelfHostedAppOnCustomPort = requestOrigin ? /^http:\/\/localhost:\d+$/.test(requestOrigin) : false
  const fromSelfHostedApp = fromSelfHostedAppOnHttpPort || fromSelfHostedAppOnCustomPort
  const fromAndroidWebView = isAndroidWebViewOrigin(requestOrigin)

  const requestIsWhitelisted =
    corsAllowedOrigins.length === 0 ||
    originIsNotFilled ||
    fromDesktopApp ||
    fromFirefoxClipper ||
    fromSelfHostedApp ||
    fromAndroidWebView

  if (requestIsWhitelisted) {
    return true
  }

  return corsAllowedOrigins.includes(requestOrigin as string)
}
