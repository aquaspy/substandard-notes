package com.substandardnotes

import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebStorage
import android.webkit.WebView
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.app.AppCompatDelegate
import androidx.core.os.LocaleListCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap

/**
 * Single-Activity shell: hosts the WebView, the JS bridge, window insets
 * (edge-to-edge + IME), lifecycle/back/theme events, biometric prompts,
 * screenshot privacy (FLAG_SECURE), share intents and backup file import.
 */
class MainActivity : AppCompatActivity(), SubstandardWebViewHost {

    companion object {
        private const val TAG = "SubstandardNotes"
        private const val APPLICATION_EVENT_LAUNCHED = "Application:Launched"
        private const val WEBVIEW_UPDATE_URL =
            "https://play.google.com/store/apps/details?id=com.google.android.webview"
    }

    private val mainHandler = Handler(Looper.getMainLooper())

    private lateinit var container: FrameLayout
    private lateinit var webView: SubstandardWebView
    private lateinit var errorView: LinearLayout
    private lateinit var bridge: MobileBridge
    private lateinit var database: NoteDatabase
    private lateinit var keychain: KeychainStore
    private lateinit var biometrics: BiometricsHelper
    private lateinit var shareHelper: ShareAndExportHelper

    /** Last main-frame URL seen; the bridge only trusts the exact app origin. */
    @Volatile
    private var trustedUrl: String? = null

    @Volatile
    private var appLoaded = false

    @Volatile
    private var biometricPromptActive = false

    @Volatile
    private var lifeState = "unknown" // active | inactive | background | unknown

    private var destroyed = false
    private var isDarkMode = false
    private var statusBarBgColor: String? = null

    // Insets / keyboard state.
    private var lastInsetTop = -1
    private var lastInsetBottom = -1
    private var lastInsetLeft = -1
    private var lastInsetRight = -1
    private var keyboardVisible = false
    private var lastImeHeight = 0
    private var keyboardDidShowSent = false

    // Share intent queue (flushed on ApplicationEvent.Launched).
    private val pendingSharedItems = mutableListOf<ShareAndExportHelper.SharedTextItem>()
    private var applicationLaunched = false

    // Component URL registry (editors/components are out of scope, but the
    // device contract requires the registry to exist).
    private val componentUrls = ConcurrentHashMap<String, String>()

    private var fileChooserCallback: ValueCallback<Array<Uri>>? = null
    private val fileChooserLauncher =
        registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
            val callback = fileChooserCallback
            fileChooserCallback = null
            callback?.onReceiveValue(uris.toTypedArray())
        }

    private var lastUiMode = 0

    // ---------------------------------------------------------------------
    // Lifecycle
    // ---------------------------------------------------------------------

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Must be set before any WebView is created in this process so the
        // DevTools remote debugging socket opens (debug builds only).
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        WindowCompat.setDecorFitsSystemWindows(window, false)

        database = NoteDatabase(this)
        keychain = KeychainStore(this)
        shareHelper = ShareAndExportHelper(this)
        biometrics = BiometricsHelper(this)

        container = FrameLayout(this)
        webView = SubstandardWebView(this)
        container.addView(
            webView,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            ),
        )
        errorView = buildErrorView()
        container.addView(
            errorView,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            ),
        )
        setContentView(container)

        bridge = MobileBridge(this, database, keychain, shareHelper)
        SubstandardWebViewSetup.configure(webView, bridge, this)

        applyWindowInsets()
        setupBackPress()

        lastUiMode = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK
        handleShareIntent(intent)

        webView.loadUrl(SubstandardWebViewSetup.APP_URL)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleShareIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        if (biometricPromptActive || isChangingConfigurations) {
            return
        }
        if (lifeState != "active") {
            lifeState = "active"
            dispatchEvent("GainingFocus", null)
        }
    }

    override fun onPause() {
        super.onPause()
        if (biometricPromptActive || isChangingConfigurations) {
            return
        }
        if (lifeState == "active") {
            lifeState = "inactive"
            dispatchEvent("LosingFocus", null)
        }
    }

    override fun onStart() {
        super.onStart()
        if (biometricPromptActive || isChangingConfigurations) {
            return
        }
        if (lifeState == "background") {
            lifeState = "inactive"
            dispatchEvent("ResumingFromBackground", null)
        }
    }

    override fun onStop() {
        super.onStop()
        if (biometricPromptActive || isChangingConfigurations) {
            return
        }
        if (lifeState != "background") {
            lifeState = "background"
            dispatchEvent("EnteringBackground", null)
        }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        val uiMode = newConfig.uiMode and Configuration.UI_MODE_NIGHT_MASK
        if (uiMode != lastUiMode) {
            lastUiMode = uiMode
            applySystemBarStyle()
            dispatchEvent("ColorSchemeChanged", null)
        }
    }

    override fun onDestroy() {
        destroyed = true
        bridge.shutdown()
        webView.destroy()
        database.close()
        super.onDestroy()
    }

    // ---------------------------------------------------------------------
    // Bridge plumbing (called from MobileBridge worker threads)
    // ---------------------------------------------------------------------

    fun isOriginTrusted(): Boolean = WebViewSecurity.isTrustedOrigin(trustedUrl)

    fun getAppVersionString(): String = "${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})"

    /**
     * Main-thread origin check against the WebView's actual current URL,
     * used at JS-delivery time. The page may have navigated while a worker
     * thread was handling a bridge call, so replies (which can contain
     * secrets) and events must never be injected into an untrusted page.
     * trustedUrl alone is not sufficient here: it is only updated at commit
     * time, while evaluateJavascript targets whatever page is current now.
     */
    private fun isCurrentPageTrusted(): Boolean {
        val currentUrl = webView.url
        return if (currentUrl != null) {
            WebViewSecurity.isTrustedOrigin(currentUrl)
        } else {
            // No page committed yet (cold start): fall back to the last
            // committed main-frame URL tracked by the host.
            isOriginTrusted()
        }
    }

    fun respondToJs(messageId: Int, resultJson: String?, errorMessage: String?) {
        mainHandler.post {
            if (destroyed) {
                return@post
            }
            if (!isCurrentPageTrusted()) {
                return@post
            }
            val result = resultJson?.let { JSONObject.quote(it) } ?: "null"
            val error = errorMessage?.let { JSONObject.quote(it) } ?: "null"
            webView.evaluateJavascript("window.__snMobileReply($messageId, $result, $error)", null)
        }
    }

    /** Dispatches a ReactNativeToWebEvent to MobileWebReceiver in the WebView. */
    fun dispatchEvent(event: String, messageDataJson: String?) {
        if (!appLoaded) {
            return
        }
        mainHandler.post {
            if (destroyed) {
                return@post
            }
            if (!isCurrentPageTrusted()) {
                return@post
            }
            val data = messageDataJson?.let { JSONObject.quote(it) } ?: "null"
            webView.evaluateJavascript(
                "window.__snMobileEvent(${JSONObject.quote(event)}, $data)",
                null,
            )
        }
    }

    fun consoleLog(message: String) {
        if (BuildConfig.DEBUG) {
            Log.d(TAG, message)
        }
    }

    fun getAppStateString(): String = lifeState

    fun getColorSchemeString(): String {
        val nightMode = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK
        return if (nightMode == Configuration.UI_MODE_NIGHT_YES) "dark" else "light"
    }

    fun isBiometricsAvailable(): Boolean = biometrics.isAvailable()

    fun registerComponentUrl(uuid: String, url: String) {
        componentUrls[uuid] = url
    }

    fun deregisterComponentUrl(uuid: String) {
        componentUrls.remove(uuid)
    }

    fun isUrlRegisteredComponentUrl(url: String): Boolean = componentUrls.values.contains(url)

    fun getNativeThemeCSS(identifier: String): String? {
        if (!WebViewSecurity.isSafeAssetPathSegment(identifier)) {
            return null
        }
        return try {
            assets.open("web/components/assets/$identifier/index.css").bufferedReader().use { it.readText() }
        } catch (e: Exception) {
            null
        }
    }

    // ---------------------------------------------------------------------
    // Main-thread device operations (invoked from the bridge)
    // ---------------------------------------------------------------------

    fun onAppLoaded() {
        mainHandler.post {
            appLoaded = true
            errorView.visibility = View.GONE
            applySafeAreaInsets(force = true)
        }
    }

    fun onAppLoadError() {
        mainHandler.post {
            if (!appLoaded) {
                errorView.visibility = View.VISIBLE
            }
        }
    }

    fun setScreenshotPrivacyOnMain(enable: Boolean) {
        mainHandler.post {
            if (enable) {
                window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
            } else {
                window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
            }
        }
    }

    fun openExternalUrlOnMain(url: String) {
        mainHandler.post { openExternalUrl(url) }
    }

    fun exitAppOnMain(shouldConfirm: Boolean) {
        mainHandler.post { exitApp(shouldConfirm) }
    }

    fun reloadWebViewOnMain() {
        mainHandler.post { webView.reload() }
    }

    fun clearWebDataOnMain() {
        mainHandler.post {
            WebStorage.getInstance().deleteAllData()
            CookieManager.getInstance().removeAllCookies(null)
            CookieManager.getInstance().flush()
            webView.clearCache(true)
            webView.clearHistory()
        }
    }

    fun shareBytesOnMain(bytes: ByteArray, filename: String) {
        mainHandler.post {
            try {
                shareHelper.shareBytes(bytes, filename)
            } catch (e: Exception) {
                Log.e(TAG, "Share failed", e)
            }
        }
    }

    fun handleThemeSchemeChangeOnMain(isDark: Boolean, bgColor: String) {
        mainHandler.post {
            isDarkMode = isDark
            statusBarBgColor = bgColor.ifEmpty { null }
            applySystemBarStyle()
        }
    }

    fun reloadStatusBarStyleOnMain() {
        mainHandler.post { applySystemBarStyle() }
    }

    fun syncMobileLocalizationOnMain(stateJson: String) {
        mainHandler.post {
            try {
                val state = JSONObject(stateJson)
                val enabled = state.optBoolean("localizationEnabled", false)
                val locale = if (state.has("locale") && !state.isNull("locale")) {
                    state.getString("locale")
                } else {
                    null
                }
                val tag = MobileLocalization.mapWebLocaleToAndroidTag(if (enabled) locale else null)
                val target = LocaleListCompat.forLanguageTags(tag)
                // Only apply when the locales actually change: on Android 9-12
                // (API 28-32) setApplicationLocales recreates the running
                // activity, which would otherwise happen on every cold start.
                if (AppCompatDelegate.getApplicationLocales().toLanguageTags() != target.toLanguageTags()) {
                    AppCompatDelegate.setApplicationLocales(target)
                }
            } catch (e: Exception) {
                Log.e(TAG, "Failed to apply localization", e)
            }
        }
    }

    fun notifyApplicationEventOnMain(event: String) {
        mainHandler.post {
            if (event == APPLICATION_EVENT_LAUNCHED) {
                applicationLaunched = true
                flushSharedItemsQueue()
            }
        }
    }

    fun authenticateWithBiometricsOnMain(callback: (Boolean) -> Unit) {
        mainHandler.post {
            biometricPromptActive = true
            biometrics.authenticate { success, errorCode ->
                biometricPromptActive = false
                if (!success && errorCode != null &&
                    errorCode != androidx.biometric.BiometricPrompt.ERROR_USER_CANCELED &&
                    errorCode != androidx.biometric.BiometricPrompt.ERROR_NEGATIVE_BUTTON &&
                    errorCode != androidx.biometric.BiometricPrompt.ERROR_CANCELED
                ) {
                    showBiometricFailureAlert(errorCode)
                }
                callback(success)
            }
        }
    }

    // ---------------------------------------------------------------------
    // SubstandardWebViewHost
    // ---------------------------------------------------------------------

    override fun onMainFrameUrl(url: String) {
        trustedUrl = if (WebViewSecurity.isTrustedOrigin(url)) url else null
    }

    override fun onPageFinished(url: String) {
        applySafeAreaInsets(force = true)
    }

    override fun onExternalUrlRequested(url: String) {
        openExternalUrl(url)
    }

    override fun onShowFileChooser(
        filePathCallback: ValueCallback<Array<Uri>>,
        params: WebChromeClient.FileChooserParams,
    ): Boolean {
        val acceptTypes = params.acceptTypes?.mapNotNull { type ->
            when {
                type.isNullOrBlank() -> null
                type.contains("/") -> type
                type.startsWith(".") ->
                    android.webkit.MimeTypeMap.getSingleton()
                        .getMimeTypeFromExtension(type.removePrefix("."))
                else -> null
            }
        }?.toTypedArray()

        fileChooserCallback?.onReceiveValue(null)
        fileChooserCallback = filePathCallback
        return try {
            fileChooserLauncher.launch(
                if (acceptTypes.isNullOrEmpty()) arrayOf("*/*") else acceptTypes,
            )
            true
        } catch (e: Exception) {
            fileChooserCallback = null
            filePathCallback.onReceiveValue(null)
            false
        }
    }

    override fun onRenderProcessGone() {
        mainHandler.post {
            if (!destroyed) {
                webView.reload()
            }
        }
    }

    // ---------------------------------------------------------------------
    // Window insets, safe areas and keyboard
    // ---------------------------------------------------------------------

    private fun applyWindowInsets() {
        ViewCompat.setOnApplyWindowInsetsListener(container) { view, windowInsets ->
            val systemBars = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars())
            val ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime())
            updateSafeAreaInsets(systemBars.top, systemBars.bottom, systemBars.left, systemBars.right)
            updateImeInsets(ime.bottom, view.height)
            windowInsets
        }
    }

    private fun updateSafeAreaInsets(top: Int, bottom: Int, left: Int, right: Int) {
        if (top == lastInsetTop && bottom == lastInsetBottom && left == lastInsetLeft && right == lastInsetRight) {
            return
        }
        lastInsetTop = top
        lastInsetBottom = bottom
        lastInsetLeft = left
        lastInsetRight = right
        applySafeAreaInsets(force = false)
    }

    private fun applySafeAreaInsets(force: Boolean) {
        if (!force && lastInsetTop < 0) {
            return
        }
        val density = resources.displayMetrics.density
        fun pxToDp(px: Int): Int = (px / density).toInt()
        mainHandler.post {
            if (destroyed) {
                return@post
            }
            // The web app consumes these as CSS px; WebView CSS px map 1:1 to
            // device-independent px, so convert physical px to dp.
            // documentElement is null when this runs before the page DOM exists
            // (cold start); onPageFinished/onAppLoaded re-apply once it does.
            val js = """
                (function() {
                    var el = document.documentElement;
                    if (!el) { return; }
                    var s = el.style;
                    s.setProperty('--safe-area-inset-top', '${pxToDp(lastInsetTop.coerceAtLeast(0))}px');
                    s.setProperty('--safe-area-inset-bottom', '${pxToDp(lastInsetBottom.coerceAtLeast(0))}px');
                    s.setProperty('--safe-area-inset-left', '${pxToDp(lastInsetLeft.coerceAtLeast(0))}px');
                    s.setProperty('--safe-area-inset-right', '${pxToDp(lastInsetRight.coerceAtLeast(0))}px');
                })();
            """.trimIndent()
            webView.evaluateJavascript(js, null)
        }
    }

    private fun updateImeInsets(imeHeight: Int, containerHeight: Int) {
        if (containerHeight <= 0) {
            return
        }
        val density = resources.displayMetrics.density
        if (imeHeight > 0) {
            val contentHeight = (containerHeight - imeHeight).coerceAtLeast(0)
            if (!keyboardVisible || imeHeight != lastImeHeight) {
                val firstShow = !keyboardVisible
                keyboardVisible = true
                lastImeHeight = imeHeight
                resizeWebView(contentHeight)
                // The web app expects dp (CSS px), like React Native delivered.
                val data = JSONObject()
                    .put("height", (imeHeight / density).toInt())
                    .put("contentHeight", (contentHeight / density).toInt())
                    .put("isFloatingKeyboard", false)
                    .toString()
                dispatchEvent("KeyboardSizeChanged", data)
                if (firstShow && !keyboardDidShowSent) {
                    keyboardDidShowSent = true
                    dispatchEvent("KeyboardDidShow", null)
                }
            }
        } else if (keyboardVisible) {
            keyboardVisible = false
            lastImeHeight = 0
            keyboardDidShowSent = false
            resizeWebView(ViewGroup.LayoutParams.MATCH_PARENT)
            dispatchEvent("KeyboardDidHide", null)
        }
    }

    private fun resizeWebView(heightPx: Int) {
        val params = webView.layoutParams
        val newHeight = if (heightPx == ViewGroup.LayoutParams.MATCH_PARENT) {
            ViewGroup.LayoutParams.MATCH_PARENT
        } else {
            heightPx.coerceAtLeast(0)
        }
        if (params.height != newHeight) {
            params.height = newHeight
            webView.layoutParams = params
        }
    }

    // ---------------------------------------------------------------------
    // Back press
    // ---------------------------------------------------------------------

    private fun setupBackPress() {
        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    if (!appLoaded) {
                        // The web app cannot handle back yet: allow default behavior.
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                        isEnabled = true
                        return
                    }
                    dispatchEvent("AndroidBackButtonPressed", null)
                }
            },
        )
    }

    // ---------------------------------------------------------------------
    // Theme / system bars
    // ---------------------------------------------------------------------

    @Suppress("DEPRECATION")
    private fun applySystemBarStyle() {
        val controller = WindowCompat.getInsetsController(window, window.decorView)
        controller.isAppearanceLightStatusBars = !isDarkMode
        controller.isAppearanceLightNavigationBars = !isDarkMode
        if (android.os.Build.VERSION.SDK_INT < 35) {
            val color = statusBarBgColor?.let {
                try {
                    Color.parseColor(it)
                } catch (e: Exception) {
                    null
                }
            }
            if (color != null) {
                window.statusBarColor = color
                window.navigationBarColor = color
            }
        }
    }

    // ---------------------------------------------------------------------
    // Share intents
    // ---------------------------------------------------------------------

    private fun handleShareIntent(intent: Intent?) {
        val items = shareHelper.parseSharedTextIntent(intent)
        if (items.isEmpty()) {
            return
        }
        pendingSharedItems.addAll(items)
        // Consume the intent so a recreate does not deliver the same items again.
        intent?.removeExtra(Intent.EXTRA_TEXT)
        intent?.removeExtra(Intent.EXTRA_SUBJECT)
        if (applicationLaunched) {
            flushSharedItemsQueue()
        }
    }

    private fun flushSharedItemsQueue() {
        while (pendingSharedItems.isNotEmpty()) {
            val item = pendingSharedItems.removeAt(0)
            val text = item.text.trim()
            if (text.startsWith("http://") || text.startsWith("https://")) {
                val data = JSONObject()
                    .put("title", item.subject ?: text)
                    .put("link", text)
                    .toString()
                dispatchEvent("ReceivedLink", data)
            } else {
                val data = JSONObject().put("text", item.text).toString()
                dispatchEvent("ReceivedText", data)
            }
        }
    }

    // ---------------------------------------------------------------------
    // Dialogs and external URLs
    // ---------------------------------------------------------------------

    private fun openExternalUrl(url: String) {
        if (!WebViewSecurity.isExternalUrlAllowed(url)) {
            showOpenUrlError(url)
            return
        }
        try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
        } catch (e: ActivityNotFoundException) {
            showOpenUrlError(url)
        }
    }

    private fun showOpenUrlError(url: String) {
        AlertDialog.Builder(this)
            .setTitle(getString(R.string.open_url_error_title))
            .setMessage(getString(R.string.open_url_error_message, url))
            .setPositiveButton(getString(R.string.cancel), null)
            .show()
    }

    private fun exitApp(shouldConfirm: Boolean) {
        if (!shouldConfirm) {
            finish()
            return
        }
        AlertDialog.Builder(this)
            .setTitle(getString(R.string.exit_app_title))
            .setMessage(getString(R.string.exit_app_message))
            .setNegativeButton(getString(R.string.cancel), null)
            .setPositiveButton(getString(R.string.exit_app_action)) { _, _ -> finish() }
            .setCancelable(true)
            .show()
    }

    private fun showBiometricFailureAlert(errorCode: Int) {
        val message = if (errorCode == androidx.biometric.BiometricPrompt.ERROR_LOCKOUT ||
            errorCode == androidx.biometric.BiometricPrompt.ERROR_LOCKOUT_PERMANENT
        ) {
            getString(R.string.biometric_lockout_message)
        } else {
            getString(R.string.biometric_failed_message)
        }
        AlertDialog.Builder(this)
            .setTitle(getString(R.string.biometric_failed_title))
            .setMessage(message)
            .setPositiveButton(getString(R.string.cancel), null)
            .show()
    }

    private fun buildErrorView(): LinearLayout {
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = android.view.Gravity.CENTER
            setBackgroundColor(Color.BLACK)
            visibility = View.GONE
            setPadding(32, 32, 32, 32)
        }
        val title = TextView(this).apply {
            text = getString(R.string.webview_error_title)
            setTextColor(Color.WHITE)
            textSize = 20f
            setTypeface(null, android.graphics.Typeface.BOLD)
            gravity = android.view.Gravity.CENTER
        }
        val message = TextView(this).apply {
            text = getString(R.string.webview_error_message)
            setTextColor(Color.WHITE)
            textSize = 16f
            gravity = android.view.Gravity.CENTER
            setPadding(0, 24, 0, 24)
        }
        val button = Button(this).apply {
            text = getString(R.string.webview_error_action)
            setOnClickListener { openExternalUrl(WEBVIEW_UPDATE_URL) }
        }
        layout.addView(title)
        layout.addView(message)
        layout.addView(button)
        return layout
    }
}
