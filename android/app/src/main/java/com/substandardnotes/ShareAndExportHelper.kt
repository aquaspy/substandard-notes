package com.substandardnotes

import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.webkit.MimeTypeMap
import androidx.core.content.FileProvider
import java.io.File
import java.net.URLConnection

/**
 * File export/share and inbound share-intent parsing.
 *
 * - shareBase64AsFile: writes a sanitized temp file into cacheDir/shared and
 *   shares it through the FileProvider (never a raw file:// URI).
 * - downloadBase64AsFile: saves into public Downloads via MediaStore on API 29+
 *   (no storage permission needed) or the app-specific external dir on API 28.
 * - Filenames are always sanitized against path traversal.
 */
class ShareAndExportHelper(private val context: Context) {

    companion object {
        private const val SHARED_DIR = "shared"
        private val DATA_URL_PREFIX = Regex("data.*base64,")
    }

    private val appContext = context.applicationContext

    private fun sharedDir(): File {
        val dir = File(appContext.cacheDir, SHARED_DIR)
        if (!dir.exists()) {
            dir.mkdirs()
        }
        return dir
    }

    /**
     * Deletes every temporary export in cacheDir/shared (backup files shared
     * through the FileProvider, possibly decrypted). Called by
     * clearAllDataFromDevice so "Clear all data" leaves no export behind.
     */
    fun clearSharedTempFiles() {
        File(appContext.cacheDir, SHARED_DIR).listFiles()?.forEach { it.deleteRecursively() }
    }

    fun decodeBase64(base64: String): ByteArray {
        val stripped = base64.replace(DATA_URL_PREFIX, "")
        return Base64.decode(stripped, Base64.DEFAULT)
    }

    fun mimeTypeFor(filename: String): String {
        val extension = filename.substringAfterLast('.', "").lowercase()
        if (extension.isNotEmpty()) {
            MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension)?.let { return it }
        }
        return URLConnection.guessContentTypeFromName(filename) ?: "application/octet-stream"
    }

    fun getFileDestinationPath(filename: String, saveInTempLocation: Boolean): String {
        val safeName = WebViewSecurity.sanitizeFileName(filename)
        val directory = if (saveInTempLocation) {
            sharedDir()
        } else {
            appContext.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: appContext.filesDir
        }
        return File(directory, safeName).absolutePath
    }

    /**
     * Deletes a file only when it lives inside this app's cache or files dir.
     * Returns true when the file existed and was deleted.
     */
    fun deleteFileAtPathIfExists(path: String): Boolean {
        val file = File(path)
        val canonical = try {
            file.canonicalPath
        } catch (e: Exception) {
            return false
        }
        val allowedRoots = listOf(
            appContext.cacheDir.canonicalPath,
            appContext.filesDir.canonicalPath,
            appContext.getExternalFilesDir(null)?.canonicalPath,
        ).filterNotNull()
        if (allowedRoots.none { canonical.startsWith(it + File.separator) }) {
            return false
        }
        return file.exists() && file.delete()
    }

    /**
     * Writes the payload to a temp file and opens the system share sheet.
     * Must be called on the main thread.
     */
    fun shareBase64AsFile(base64: String, filename: String) {
        shareBytes(decodeBase64(base64), filename)
    }

    /**
     * Writes already-decoded bytes to a temp file and opens the system share
     * sheet. Must be called on the main thread.
     */
    fun shareBytes(bytes: ByteArray, filename: String) {
        val safeName = WebViewSecurity.sanitizeFileName(filename)
        val dir = sharedDir()
        // Clean up previous exports so the cache does not grow unbounded.
        dir.listFiles()?.forEach { it.delete() }
        val file = File(dir, safeName)
        file.writeBytes(bytes)

        val uri: Uri = FileProvider.getUriForFile(
            appContext,
            "${appContext.packageName}.fileprovider",
            file,
        )
        val sendIntent = Intent(Intent.ACTION_SEND).apply {
            type = mimeTypeFor(safeName)
            putExtra(Intent.EXTRA_STREAM, uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        val chooser = Intent.createChooser(sendIntent, null)
        if (context !is android.app.Activity) {
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(chooser)
    }

    /**
     * Saves the payload and returns a display path/URI string, or null on
     * failure (the web app shows an error toast for null).
     */
    fun downloadBase64AsFile(base64: String, filename: String, saveInTempLocation: Boolean): String? {
        return try {
            val bytes = decodeBase64(base64)
            val safeName = WebViewSecurity.sanitizeFileName(filename)
            if (saveInTempLocation) {
                val file = File(sharedDir(), safeName)
                file.writeBytes(bytes)
                file.absolutePath
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                saveToPublicDownloads(bytes, safeName)
            } else {
                val dir = appContext.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
                    ?: appContext.filesDir
                val file = File(dir, safeName)
                file.writeBytes(bytes)
                file.absolutePath
            }
        } catch (e: Exception) {
            null
        }
    }

    private fun saveToPublicDownloads(bytes: ByteArray, safeName: String): String? {
        val resolver = appContext.contentResolver
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, safeName)
            put(MediaStore.MediaColumns.MIME_TYPE, mimeTypeFor(safeName))
            put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
        }
        val collection = MediaStore.Downloads.EXTERNAL_CONTENT_URI
        val uri = resolver.insert(collection, values) ?: return null
        try {
            resolver.openOutputStream(uri)?.use { output ->
                output.write(bytes)
            } ?: throw IllegalStateException("Could not open output stream for $uri")
        } catch (e: Exception) {
            resolver.delete(uri, null, null)
            throw e
        }
        return uri.toString()
    }

    /** A single parsed text/link item from an ACTION_SEND intent. */
    data class SharedTextItem(val text: String, val subject: String?)

    /**
     * Extracts text items from ACTION_SEND / ACTION_SEND_MULTIPLE intents.
     * Binary attachments are intentionally out of scope (Substandard Notes has
     * no file attachments).
     */
    fun parseSharedTextIntent(intent: Intent?): List<SharedTextItem> {
        if (intent == null) {
            return emptyList()
        }
        val subject = intent.getStringExtra(Intent.EXTRA_SUBJECT)
        return when (intent.action) {
            Intent.ACTION_SEND -> {
                val text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()
                if (text.isNullOrEmpty()) emptyList() else listOf(SharedTextItem(text, subject))
            }
            Intent.ACTION_SEND_MULTIPLE -> {
                val texts = intent.getCharSequenceArrayListExtra(Intent.EXTRA_TEXT)
                texts?.mapNotNull { it?.toString() }?.filter { it.isNotEmpty() }
                    ?.map { SharedTextItem(it, subject) } ?: emptyList()
            }
            else -> emptyList()
        }
    }
}
