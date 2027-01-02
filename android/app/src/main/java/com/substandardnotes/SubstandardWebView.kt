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
    /** Called for every main-frame URL so the host can track the trusted origin. */
    fun onMainFrameUrl(url: String)
    fun onPageFinished(url: String)
    fun isComponentUrl(url: String): Boolean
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
 *  - everything else          -> assets/web/<path> (synced from app/packages/web/dist)
 */
class MobileAssetPathHandler(private val assets: AssetManager) : WebViewAssetLoader.PathHandler {

    companion object {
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
            "mobile-bridge.js" -> "mobile-bridge.js"
            else -> "web/$normalized"
        }
        val stream: InputStream = try {
            assets.open(assetPath)
        } catch (e: IOException) {
            return null
        }
        val mimeType = MIME_TYPES[assetPath.substringAfterLast('.', "")] ?: "application/octet-stream"
        val encoding = if (TEXT_MIME_PREFIXES.any { mimeType.startsWith(it) }) "UTF-8" else null
        return WebResourceResponse(mimeType, encoding, stream)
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
                if (request.isForMainFrame) {
                    host.onMainFrameUrl(request.url.toString())
                }
                // The loader only intercepts the appassets.androidplatform.net
                // authority; every other request goes to the network untouched.
                return assetLoader.shouldInterceptRequest(request.url)
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url.toString()
                if (WebViewSecurity.isAppUrl(url)) {
                    return false
                }
                if (host.isComponentUrl(url)) {
                    return false
                }
                if (WebViewSecurity.isExternalUrlAllowed(url)) {
                    host.onExternalUrlRequested(url)
                }
                // file:, javascript:, content:, data: and anything else is blocked.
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
