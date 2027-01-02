package com.substandardnotes

import android.webkit.JavascriptInterface
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors

/**
 * The JavaScript bridge exposed to the WebView as `window.MobileBridge`.
 *
 * Every @JavascriptInterface entry point validates that the WebView's current
 * main-frame origin is strictly https://appassets.androidplatform.net before
 * doing any work (fail-closed). Calls are dispatched on a single background
 * thread (serializing all database access) and replies are delivered on the
 * main thread via window.__snMobileReply.
 *
 * Result encoding: handlers return the JSON text of the return value, or null
 * to mean JavaScript `undefined`. The JS side parses the JSON exactly once.
 */
class MobileBridge(
    private val activity: MainActivity,
    private val database: NoteDatabase,
    private val keychain: KeychainStore,
    private val shareHelper: ShareAndExportHelper,
) {

    companion object {
        private const val LEGACY_IDENTIFIER = "standardnotes"
    }

    private val worker = Executors.newSingleThreadExecutor()

    fun shutdown() {
        worker.shutdown()
    }

    @JavascriptInterface
    fun invoke(functionName: String, argsJson: String, messageId: Int) {
        if (!activity.isOriginTrusted()) {
            activity.respondToJs(messageId, null, "Untrusted origin; bridge call rejected")
            return
        }
        worker.execute {
            try {
                handleCall(functionName, argsJson, messageId)
            } catch (error: Throwable) {
                activity.respondToJs(
                    messageId,
                    null,
                    error.message ?: "Native call failed: $functionName",
                )
            }
        }
    }

    @JavascriptInterface
    fun postMessage(message: String) {
        if (!activity.isOriginTrusted()) {
            return
        }
        when (message) {
            "appLoaded" -> activity.onAppLoaded()
            "appLoadError" -> activity.onAppLoadError()
        }
    }

    @JavascriptInterface
    fun getAppVersion(): String {
        if (!activity.isOriginTrusted()) {
            return ""
        }
        return activity.getAppVersionString()
    }

    private fun handleCall(functionName: String, argsJson: String, messageId: Int) {
        val args = JSONArray(argsJson)
        when (functionName) {
            "syncMobileLocalization" -> {
                val state = args.getJSONObject(0).toString()
                // Reply first: applying a new locale may recreate the Activity.
                respond(messageId, null)
                activity.syncMobileLocalizationOnMain(state)
            }
            "removeRawStorageValuesForIdentifier" -> {
                database.removeValuesForIdentifier(args.getString(0))
                respond(messageId, null)
            }
            "authenticateWithU2F" -> {
                // No FIDO2 / Play Services in this build: TOTP and passkeys run in JS.
                respond(messageId, "null")
            }
            "purchaseSubscriptionIAP" -> respond(messageId, null)
            "canDisplayNotifications" -> respond(messageId, "false")
            "displayNotification" -> respond(messageId, JSONObject.quote(""))
            "cancelNotification" -> respond(messageId, null)
            "consoleLog" -> {
                val message = (0 until args.length()).joinToString(" ") { args.opt(it)?.toString() ?: "null" }
                activity.consoleLog(message)
                respond(messageId, null)
            }
            "getRawStorageValue" -> {
                val value = database.getValue(args.getString(0))
                respond(messageId, value?.let { JSONObject.quote(it) })
            }
            "setRawStorageValue" -> {
                database.setValue(args.getString(0), args.getString(1))
                respond(messageId, null)
            }
            "removeRawStorageValue" -> {
                database.removeValue(args.getString(0))
                respond(messageId, null)
            }
            "removeAllRawStorageValues" -> {
                database.removeAllValues()
                respond(messageId, null)
            }
            "openDatabase" -> respond(messageId, "{\"isNewDatabase\":false}")
            "getDatabaseLoadChunks" -> {
                val options = args.getJSONObject(0).toString()
                val identifier = args.getString(1)
                respond(messageId, database.getLoadChunks(options, identifier))
            }
            "getAllDatabaseEntries" -> {
                respond(messageId, database.getAllEntries(args.getString(0)))
            }
            "getDatabaseEntries" -> {
                val identifier = args.getString(0)
                val keys = args.getJSONArray(1).toString()
                respond(messageId, database.getEntries(identifier, keys))
            }
            "saveDatabaseEntry" -> {
                val elements = JsonRawArray.splitArray(argsJson)
                val identifier = args.getString(1)
                database.saveEntries("[${elements[0]}]", identifier)
                respond(messageId, null)
            }
            "saveDatabaseEntries" -> {
                val elements = JsonRawArray.splitArray(argsJson)
                val identifier = args.getString(1)
                database.saveEntries(elements[0], identifier)
                respond(messageId, null)
            }
            "removeDatabaseEntry" -> {
                database.removeEntry(args.getString(0), args.getString(1))
                respond(messageId, null)
            }
            "removeAllDatabaseEntries" -> {
                database.removeAllEntries(args.getString(0))
                respond(messageId, null)
            }
            "getDeviceBiometricsAvailability" -> {
                respond(messageId, if (activity.isBiometricsAvailable()) "true" else "false")
            }
            "authenticateWithBiometrics" -> {
                // Async: the result is delivered when the prompt completes.
                activity.authenticateWithBiometricsOnMain { success ->
                    respond(messageId, if (success) "true" else "false")
                }
            }
            "getNamespacedKeychainValue" -> {
                respond(messageId, getNamespacedKeychainValue(args.getString(0)))
            }
            "setNamespacedKeychainValue" -> {
                val value = args.getJSONObject(0)
                val identifier = args.getString(1)
                val raw = keychain.getKeys()
                val keychainJson = if (raw != null) JSONObject(raw) else JSONObject()
                keychainJson.put(identifier, value)
                keychain.setKeys(keychainJson.toString())
                respond(messageId, null)
            }
            "clearNamespacedKeychainValue" -> {
                val identifier = args.getString(0)
                val raw = keychain.getKeys()
                if (raw != null) {
                    val keychainJson = JSONObject(raw)
                    keychainJson.remove(identifier)
                    keychain.setKeys(keychainJson.toString())
                }
                respond(messageId, null)
            }
            "getRawKeychainValue" -> respond(messageId, keychain.getKeys())
            "clearRawKeychainValue" -> {
                keychain.clearKeys()
                respond(messageId, null)
            }
            "setAndroidScreenshotPrivacy" -> {
                applyScreenshotPrivacy(
                    ScreenshotPrivacyPolicy.SET_SCREENSHOT_PRIVACY_CALL,
                    args.optBoolean(0, false),
                )
                respond(messageId, null)
            }
            "openUrl" -> {
                activity.openExternalUrlOnMain(args.getString(0))
                respond(messageId, null)
            }
            "clearAllDataFromDevice" -> {
                database.clearAllData()
                keychain.clearKeys()
                shareHelper.clearSharedTempFiles()
                activity.clearWebDataOnMain()
                respond(messageId, "{\"killsApplication\":false}")
            }
            "performSoftReset" -> {
                activity.reloadWebViewOnMain()
                respond(messageId, null)
            }
            "performHardReset" -> respond(messageId, null)
            "deleteFileAtPathIfExists" -> {
                shareHelper.deleteFileAtPathIfExists(args.getString(0))
                respond(messageId, null)
            }
            "shareBase64AsFile" -> {
                val bytes = shareHelper.decodeBase64(args.getString(0))
                val filename = args.getString(1)
                activity.shareBytesOnMain(bytes, filename)
                respond(messageId, null)
            }
            "getFileDestinationPath" -> {
                val path = shareHelper.getFileDestinationPath(
                    args.getString(0),
                    args.optBoolean(1, false),
                )
                respond(messageId, JSONObject.quote(path))
            }
            "downloadBase64AsFile" -> {
                val path = shareHelper.downloadBase64AsFile(
                    args.getString(0),
                    args.getString(1),
                    args.optBoolean(2, false),
                )
                respond(messageId, path?.let { JSONObject.quote(it) })
            }
            "getNativeThemeCSS" -> {
                val css = activity.getNativeThemeCSS(args.getString(0))
                respond(messageId, css?.let { JSONObject.quote(it) })
            }
            "previewFile" -> respond(messageId, "false")
            "exitApp" -> {
                activity.exitAppOnMain(args.optBoolean(0, false))
                respond(messageId, null)
            }
            "registerComponentUrl" -> {
                activity.registerComponentUrl(args.getString(0), args.getString(1))
                respond(messageId, null)
            }
            "deregisterComponentUrl" -> {
                activity.deregisterComponentUrl(args.getString(0))
                respond(messageId, null)
            }
            "isUrlRegisteredComponentUrl" -> {
                respond(messageId, if (activity.isUrlRegisteredComponentUrl(args.getString(0))) "true" else "false")
            }
            "getAppState" -> respond(messageId, JSONObject.quote(activity.getAppStateString()))
            "getColorScheme" -> respond(messageId, JSONObject.quote(activity.getColorSchemeString()))
            "hideMobileInterfaceFromScreenshots" -> {
                // Focus-driven: resolves to no FLAG_SECURE change (see policy).
                applyScreenshotPrivacy(ScreenshotPrivacyPolicy.HIDE_CALL, true)
                respond(messageId, null)
            }
            "stopHidingMobileInterfaceFromScreenshots" -> {
                // Focus-driven: resolves to no FLAG_SECURE change (see policy).
                applyScreenshotPrivacy(ScreenshotPrivacyPolicy.STOP_HIDING_CALL, false)
                respond(messageId, null)
            }
            "handleThemeSchemeChange" -> {
                activity.handleThemeSchemeChangeOnMain(args.optBoolean(0, false), args.optString(1, ""))
                respond(messageId, null)
            }
            "reloadStatusBarStyle" -> {
                activity.reloadStatusBarStyleOnMain()
                respond(messageId, null)
            }
            "notifyApplicationEvent" -> {
                activity.notifyApplicationEventOnMain(args.getString(0))
                respond(messageId, null)
            }
            else -> respond(messageId, null, "Unknown native function: $functionName")
        }
    }

    /**
     * Routes a screenshot-privacy bridge call through [ScreenshotPrivacyPolicy]:
     * only `setAndroidScreenshotPrivacy` may toggle FLAG_SECURE; the
     * focus-driven hide/stopHiding calls resolve to null and never touch it.
     */
    private fun applyScreenshotPrivacy(call: String, requestedEnable: Boolean) {
        val change = ScreenshotPrivacyPolicy.flagSecureChange(call, requestedEnable) ?: return
        activity.setScreenshotPrivacyOnMain(change)
    }

    private fun getNamespacedKeychainValue(identifier: String): String? {
        val raw = keychain.getKeys() ?: return null
        val keychainJson = JSONObject(raw)
        val namespaced = keychainJson.optJSONObject(identifier)
        return when {
            namespaced != null -> namespaced.toString()
            identifier == LEGACY_IDENTIFIER -> raw
            else -> null
        }
    }

    private fun respond(messageId: Int, resultJson: String?, errorMessage: String? = null) {
        activity.respondToJs(messageId, resultJson, errorMessage)
    }
}
