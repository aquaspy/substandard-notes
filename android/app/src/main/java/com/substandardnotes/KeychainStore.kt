package com.substandardnotes

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.system.Os
import android.system.OsConstants
import java.io.File
import java.io.RandomAccessFile
import java.nio.channels.FileChannel
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Fail-closed keychain backed by the hardware-backed AndroidKeyStore.
 *
 * The raw keychain JSON is encrypted with an AES-256-GCM key that never leaves
 * the AndroidKeyStore, and stored in filesDir/keychain.enc with the envelope:
 *
 *   version(1 byte) || iv(12 bytes) || ciphertext+tag
 *
 * Writes are atomic (temp file + fsync + rename) and the file is chmod 0600.
 * There is NO fallback to plaintext, SharedPreferences or localStorage: any
 * keystore failure throws and the JS promise is rejected.
 */
class KeychainStore(context: Context) {

    companion object {
        private const val KEYSTORE_PROVIDER = "AndroidKeyStore"
        private const val KEY_ALIAS = "com.substandardnotes.keychain.master"
        private const val ENVELOPE_VERSION: Byte = 1
        private const val IV_SIZE = 12
        private const val GCM_TAG_SIZE_BITS = 128
        private const val FILE_NAME = "keychain.enc"
    }

    private val appContext = context.applicationContext
    private val storeFile: File get() = File(appContext.filesDir, FILE_NAME)

    @Synchronized
    fun getKeys(): String? {
        val file = storeFile
        if (!file.exists()) {
            return null
        }
        val envelope = file.readBytes()
        if (envelope.size < 1 + IV_SIZE + GCM_TAG_SIZE_BITS / 8) {
            throw KeychainException("Keychain file is truncated or corrupted")
        }
        if (envelope[0] != ENVELOPE_VERSION) {
            throw KeychainException("Unsupported keychain envelope version: ${envelope[0]}")
        }
        val iv = envelope.copyOfRange(1, 1 + IV_SIZE)
        val ciphertext = envelope.copyOfRange(1 + IV_SIZE, envelope.size)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateSecretKey(), GCMParameterSpec(GCM_TAG_SIZE_BITS, iv))
        val plain = try {
            cipher.doFinal(ciphertext)
        } catch (e: Exception) {
            throw KeychainException("Keychain decryption failed (tampered or wrong key)", e)
        }
        return String(plain, Charsets.UTF_8)
    }

    @Synchronized
    fun setKeys(json: String) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateSecretKey())
        val iv = cipher.iv
        require(iv.size == IV_SIZE) { "Unexpected GCM IV size: ${iv.size}" }
        val ciphertext = cipher.doFinal(json.toByteArray(Charsets.UTF_8))
        val envelope = ByteArray(1 + IV_SIZE + ciphertext.size)
        envelope[0] = ENVELOPE_VERSION
        System.arraycopy(iv, 0, envelope, 1, IV_SIZE)
        System.arraycopy(ciphertext, 0, envelope, 1 + IV_SIZE, ciphertext.size)
        writeAtomically(envelope)
    }

    @Synchronized
    fun clearKeys() {
        storeFile.delete()
        try {
            val keyStore = KeyStore.getInstance(KEYSTORE_PROVIDER)
            keyStore.load(null)
            keyStore.deleteEntry(KEY_ALIAS)
        } catch (e: Exception) {
            throw KeychainException("Failed to clear the AndroidKeyStore entry", e)
        }
    }

    private fun getOrCreateSecretKey(): SecretKey {
        try {
            val keyStore = KeyStore.getInstance(KEYSTORE_PROVIDER)
            keyStore.load(null)
            val existing = keyStore.getKey(KEY_ALIAS, null)
            if (existing is SecretKey) {
                return existing
            }
            val keyGenerator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER)
            val spec = KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .setRandomizedEncryptionRequired(true)
                .build()
            keyGenerator.init(spec)
            return keyGenerator.generateKey()
        } catch (e: Exception) {
            throw KeychainException("AndroidKeyStore unavailable; refusing to store secrets insecurely", e)
        }
    }

    /**
     * Atomic write: temp file in the same directory (truncated first), fsync,
     * atomic rename over the target, chmod 0600, directory fsync.
     *
     * The target is NEVER deleted before the rename: rename(2) replaces the
     * destination atomically within the same directory, so keychain.enc is
     * swapped with zero gap. Deleting first would open a window where a
     * crash/power loss leaves only keychain.enc.tmp (never read by getKeys)
     * and destroys the user's keys.
     */
    private fun writeAtomically(bytes: ByteArray) {
        val dir = appContext.filesDir
        val target = storeFile
        val temp = File(dir, "$FILE_NAME.tmp")
        try {
            RandomAccessFile(temp, "rw").use { raf ->
                // Truncate any stale temp file from a previous failed write:
                // a shorter payload written over a larger stale .tmp would
                // otherwise leave trailing bytes that corrupt the GCM tag.
                raf.setLength(0)
                raf.write(bytes)
                raf.fd.sync()
            }
            restrictPermissions(temp)
            try {
                Files.move(
                    temp.toPath(),
                    target.toPath(),
                    StandardCopyOption.ATOMIC_MOVE,
                    StandardCopyOption.REPLACE_EXISTING,
                )
            } catch (e: AtomicMoveNotSupportedException) {
                // Same-directory rename without the atomic guarantee.
                Files.move(temp.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING)
            }
            restrictPermissions(target)
            // fsync the directory so the rename itself is durable (API 26+).
            try {
                FileChannel.open(dir.toPath(), StandardOpenOption.READ).use { it.force(true) }
            } catch (_: Exception) {
                // Directory fsync is best-effort on Android.
            }
        } catch (e: KeychainException) {
            temp.delete()
            throw e
        } catch (e: Exception) {
            temp.delete()
            throw KeychainException("Failed to write keychain file", e)
        }
    }

    private fun restrictPermissions(file: File) {
        try {
            Os.chmod(file.absolutePath, OsConstants.S_IRUSR or OsConstants.S_IWUSR)
        } catch (_: Exception) {
            // Fall back to java.io API: owner-only read/write.
            file.setReadable(false, false)
            file.setWritable(false, false)
            file.setExecutable(false, false)
            file.setReadable(true, true)
            file.setWritable(true, true)
        }
    }
}

class KeychainException(message: String, cause: Throwable? = null) : Exception(message, cause)
