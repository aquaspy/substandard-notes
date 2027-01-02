package com.substandardnotes

import android.annotation.SuppressLint
import android.content.Context
import android.content.res.AssetManager
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.view.KeyEvent
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputConnectionWrapper
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewAssetLoader
import java.io.IOException
import java.io.InputStream

/**
 * Callbacks the WebView shell needs from its host (MainActivity).
 */
interface SubstandardWebViewHost {
    /** Called for every committed main-frame URL so the host can track the trusted origin. */
    fun onMainFrameUrl(url: String)
    fun onPageFinished(url: String)
    fun onExternalUrlRequested(url: String)
    fun onShowFileChooser(
        filePathCallback: ValueCallback<Array<Uri>>,
        params: WebChromeClient.FileChooserParams,
    ): Boolean
    fun onRenderProcessGone()
}

/**
 * WebView subclass keeping the CustomInputConnection backspace fix from the
 * previous React Native shell (CustomWebViewManager.java): some Android
 * keyboards only send deleteSurroundingText(1, 0) for backspace, which the
 * stock WebView input connection drops.
 */
class SubstandardWebView(context: Context) : WebView(context) {

    override fun onCreateInputConnection(outAttrs: EditorInfo): InputConnection? {
        val connection = super.onCreateInputConnection(outAttrs) ?: return null
        return CustomInputConnection(connection, true)
    }

    private class CustomInputConnection(target: InputConnection, mutable: Boolean) :
        InputConnectionWrapper(target, mutable) {

        override fun sendKeyEvent(event: KeyEvent): Boolean {
            return super.sendKeyEvent(event)
        }

        override fun deleteSurroundingText(beforeLength: Int, afterLength: Int): Boolean {
            // magic: in latest Android, deleteSurroundingText(1, 0) will be called for backspace
            if (beforeLength == 1 && afterLength == 0) {
                // backspace
                return sendKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_DEL)) &&
                    sendKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_DEL))
            }
            return super.deleteSurroundingText(beforeLength, afterLength)
        }
    }
}

/**
 * Serves the app shell at https://appassets.androidplatform.net/:
 *  - / and /index.html        -> assets/mobile-index.html
 *  - /mobile-bridge.js        -> assets/mobile-bridge.js
 *  - /mobile-config.js        -> assets/mobile-config.js
 *  - everything else          -> assets/web/<path> (synced from app/packages/web/dist)
 *
 * HTML responses carry a strict Content-Security-Policy header (mirrored as a
 * meta tag in mobile-index.html) matching the web/Electron shell: no
 * unsafe-eval (only 'wasm-unsafe-eval' for libsodium), object-src 'none',
 * base-uri 'self', no blanket frame-src.
 */
class MobileAssetPathHandler(private val assets: AssetManager) : WebViewAssetLoader.PathHandler {

    companion object {
        /**
         * Strict CSP for the app shell. script-src has no 'unsafe-inline' and
         * no 'unsafe-eval': every script is an external same-origin file and
         * libsodium only needs 'wasm-unsafe-eval'. connect-src allows any
         * HTTPS sync server plus loopback/emulator HTTP hosts for local
         * development. Components/iframes are out of scope: frame-src 'none'.
         */
        const val CONTENT_SECURITY_POLICY =
            "default-src 'self' blob:; " +
                "script-src 'self' 'wasm-unsafe-eval'; " +
                "worker-src 'self' blob:; " +
                "style-src 'self' 'unsafe-inline'; " +
                "img-src 'self' data: blob: https:; " +
                "font-src 'self' data:; " +
                "connect-src https: http://localhost:* http://127.0.0.1:* http://10.0.2.2:*; " +
                "object-src 'none'; " +
                "base-uri 'self'; " +
                "form-action 'self'; " +
                "frame-src 'none'"

        private val MIME_TYPES = mapOf(
            "html" to "text/html",
            "js" to "application/javascript",
            "mjs" to "application/javascript",
            "css" to "text/css",
            "json" to "application/json",
            "map" to "application/json",
            "webmanifest" to "application/manifest+json",
            "png" to "image/png",
            "jpg" to "image/jpeg",
            "jpeg" to "image/jpeg",
            "gif" to "image/gif",
            "svg" to "image/svg+xml",
            "ico" to "image/x-icon",
            "woff" to "font/woff",
            "woff2" to "font/woff2",
            "ttf" to "font/ttf",
            "txt" to "text/plain",
            "wasm" to "application/wasm",
        )

        private val TEXT_MIME_PREFIXES = listOf("text/", "application/javascript", "application/json", "application/manifest+json", "image/svg+xml")
    }

    override fun handle(path: String): WebResourceResponse? {
        val normalized = path.trimStart('/')
        val assetPath = when (normalized) {
            "", "index.html" -> "mobile-index.html"
            "mobile-bridge.js", "mobile-config.js" -> normalized
            else -> "web/$normalized"
        }
        val stream: InputStream = try {
            assets.open(assetPath)
        } catch (e: IOException) {
            return null
        }
        val mimeType = MIME_TYPES[assetPath.substringAfterLast('.', "")] ?: "application/octet-stream"
        val encoding = if (TEXT_MIME_PREFIXES.any { mimeType.startsWith(it) }) "UTF-8" else null
        val response = WebResourceResponse(mimeType, encoding, stream)
        if (mimeType == "text/html") {
            response.responseHeaders = mapOf("Content-Security-Policy" to CONTENT_SECURITY_POLICY)
        }
        return response
    }
}

/**
 * Configures a [SubstandardWebView] with the hardened settings, the
 * WebViewAssetLoader, the strict navigation policy and the JS bridge.
 */
object SubstandardWebViewSetup {

    const val BRIDGE_NAME = "MobileBridge"
    const val APP_URL = "${WebViewSecurity.APP_ORIGIN}/index.html"

    @SuppressLint("SetJavaScriptEnabled")
    @Suppress("DEPRECATION")
    fun configure(webView: SubstandardWebView, bridge: MobileBridge, host: SubstandardWebViewHost) {
        // Note: WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG) is called
        // by MainActivity.onCreate before this WebView is constructed.

        webView.setBackgroundColor(Color.BLACK)
        webView.overScrollMode = WebView.OVER_SCROLL_NEVER
        webView.isVerticalScrollBarEnabled = false
        webView.isHorizontalScrollBarEnabled = false

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = false
            setAllowFileAccessFromFileURLs(false)
            setAllowUniversalAccessFromFileURLs(false)
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            mediaPlaybackRequiresUserGesture = false
            loadWithOverviewMode = true
            useWideViewPort = true
        }

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/", MobileAssetPathHandler(webView.context.assets))
            .build()

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                // NOTE: the trusted origin is NOT promoted here. This runs on a
                // background thread before the navigation commits, so trusting
                // the requested URL now would be a TOCTOU: an untrusted page
                // could start a navigation to the app origin while its own JS
                // is still running. Trust is only established on the main
                // thread in onPageStarted/onPageFinished (i.e. at commit time).
                // The loader only intercepts the appassets.androidplatform.net
                // authority; every other request goes to the network untouched.
                return assetLoader.shouldInterceptRequest(request.url)
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url.toString()
                if (WebViewSecurity.isAppUrl(url)) {
                    return false
                }
                if (WebViewSecurity.isExternalUrlAllowed(url)) {
                    host.onExternalUrlRequested(url)
                }
                // file:, javascript:, content:, data: and anything else is
                // blocked. Component/editor URLs are out of scope and never
                // navigate the WebView.
                return true
            }

            override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
                host.onMainFrameUrl(url)
            }

            override fun onPageFinished(view: WebView, url: String) {
                host.onMainFrameUrl(url)
                host.onPageFinished(url)
            }

            override fun onRenderProcessGone(view: WebView, detail: android.webkit.RenderProcessGoneDetail): Boolean {
                host.onRenderProcessGone()
                return true
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                view: WebView,
                filePathCallback: ValueCallback<Array<Uri>>,
                fileChooserParams: FileChooserParams,
            ): Boolean {
                return host.onShowFileChooser(filePathCallback, fileChooserParams)
            }
        }

        webView.addJavascriptInterface(bridge, BRIDGE_NAME)
    }
}
