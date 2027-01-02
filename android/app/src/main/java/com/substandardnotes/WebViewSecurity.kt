package com.substandardnotes

import android.net.Uri

/**
 * Security rules for the WebView shell: strict origin validation, external URL
 * allowlisting and filename sanitization. Fail-closed everywhere: anything that
 * does not match exactly is rejected.
 */
object WebViewSecurity {

    /** The only origin allowed to run JavaScript with bridge access. */
    const val APP_ORIGIN = "https://appassets.androidplatform.net"
    const val APP_ORIGIN_HOST = "appassets.androidplatform.net"

    private val EXTERNAL_SCHEMES = setOf("https", "http", "mailto")
    private val BLOCKED_SCHEMES = setOf("file", "javascript", "content", "data", "intent")

    /**
     * Strict origin check: scheme must be https, host must be exactly
     * appassets.androidplatform.net, default port only, no userinfo. Rejects
     * spoofing such as https://appassets.androidplatform.net.evil.com or
     * http://appassets.androidplatform.net.
     */
    fun isTrustedOrigin(url: String?): Boolean {
        if (url.isNullOrEmpty()) {
            return false
        }
        val uri = try {
            Uri.parse(url)
        } catch (e: Exception) {
            return false
        }
        return uri.scheme == "https" &&
            uri.host == APP_ORIGIN_HOST &&
            uri.port == -1 &&
            uri.userInfo == null
    }

    /** True when the URL belongs to the app origin (loaded inside the WebView). */
    fun isAppUrl(url: String?): Boolean = isTrustedOrigin(url)

    /**
     * External URLs may only use an allowlisted scheme. file:, javascript:,
     * content:, data: and intent: are always blocked.
     */
    fun isExternalUrlAllowed(url: String?): Boolean {
        if (url.isNullOrEmpty()) {
            return false
        }
        val scheme = try {
            Uri.parse(url).scheme?.lowercase()
        } catch (e: Exception) {
            null
        } ?: return false
        if (scheme in BLOCKED_SCHEMES) {
            return false
        }
        return scheme in EXTERNAL_SCHEMES
    }

    /**
     * Sanitizes a filename for native writes, mirroring the previous React Native
     * shell (sanitizeFileNameForNativeWrite): the name is trimmed and every
     * character in [.\\/:"?*|<>] is replaced with '_'. Unlike the React Native
     * original, an extension is only recognized when its dot sits inside the
     * last path segment and the extension is sanitized too, so path traversal
     * ("../../etc/passwd", "a.b/c") can never smuggle '/' or '\\' into the result.
     */
    fun sanitizeFileName(filename: String): String {
        val lastSeparator = filename.lastIndexOfAny(charArrayOf('/', '\\'))
        val dot = filename.lastIndexOf('.')
        val hasExtension = dot > lastSeparator + 1 && dot < filename.length - 1
        val rawName = if (hasExtension) filename.substring(0, dot) else filename
        val rawExt = if (hasExtension) filename.substring(dot + 1) else ""
        val safeName = rawName.trim().replace(Regex("[.\\\\/:\"?*|<>]"), "_").ifEmpty { "file" }
        val safeExt = rawExt.replace(Regex("[.\\\\/:\"?*|<>]"), "_")
        return if (safeExt.isEmpty()) safeName else "$safeName.$safeExt"
    }

    /**
     * Validates an asset path segment (e.g. a theme identifier) so it cannot
     * traverse out of its directory.
     */
    fun isSafeAssetPathSegment(segment: String): Boolean =
        segment.isNotEmpty() && segment.matches(Regex("[A-Za-z0-9._-]+")) && !segment.contains("..")
}
