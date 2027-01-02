package com.substandardnotes

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.File
import java.nio.file.Files
import java.nio.file.attribute.PosixFilePermission
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class KeychainStoreTest {

    private lateinit var context: android.content.Context
    private lateinit var keychain: KeychainStore

    companion object {
        private const val KEY_ALIAS = "com.substandardnotes.keychain.master"
        private const val FILE_NAME = "keychain.enc"
        private const val IV_SIZE = 12
        private const val TAG_SIZE = 16
    }

    private val storeFile: File get() = File(context.filesDir, FILE_NAME)

    @Before
    fun setUp() {
        context = RuntimeEnvironment.getApplication()
        keychain = KeychainStore(context)
    }

    private fun keystoreKey(): SecretKey {
        val keyStore = KeyStore.getInstance("AndroidKeyStore")
        keyStore.load(null)
        return keyStore.getKey(KEY_ALIAS, null) as SecretKey
    }

    @Test
    fun `getKeys returns null and creates nothing when no keychain exists`() {
        assertNull(keychain.getKeys())
        assertFalse(storeFile.exists())
    }

    @Test
    fun `setKeys then getKeys round trips the exact JSON`() {
        val json = "{\"standardnotes\":{\"authToken\":\"secret-token\",\"label\":\"valor-acentuado\"}}"
        keychain.setKeys(json)
        assertEquals(json, keychain.getKeys())
    }

    @Test
    fun `envelope layout is version(1) + iv(12) + ciphertext+tag`() {
        val json = "{\"k\":\"v\"}"
        keychain.setKeys(json)
        val envelope = storeFile.readBytes()
        val plainSize = json.toByteArray(Charsets.UTF_8).size
        // 1 byte version + 12 byte IV + ciphertext (same size as plain) + 16 byte GCM tag.
        assertEquals(1 + IV_SIZE + plainSize + TAG_SIZE, envelope.size)
        assertEquals(1.toByte(), envelope[0])

        // Decrypt manually with the AndroidKeyStore key to prove the exact layout.
        val iv = envelope.copyOfRange(1, 1 + IV_SIZE)
        val ciphertext = envelope.copyOfRange(1 + IV_SIZE, envelope.size)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, keystoreKey(), GCMParameterSpec(128, iv))
        assertEquals(json, String(cipher.doFinal(ciphertext), Charsets.UTF_8))
    }

    @Test
    fun `each write uses a fresh random IV`() {
        keychain.setKeys("{\"k\":\"v\"}")
        val first = storeFile.readBytes()
        keychain.setKeys("{\"k\":\"v\"}")
        val second = storeFile.readBytes()
        assertFalse(
            "IV must be randomized per write",
            first.copyOfRange(1, 1 + IV_SIZE).contentEquals(second.copyOfRange(1, 1 + IV_SIZE)),
        )
        assertEquals("{\"k\":\"v\"}", keychain.getKeys())
    }

    @Test
    fun `tampered ciphertext fails closed with an explicit error`() {
        keychain.setKeys("{\"k\":\"v\"}")
        val envelope = storeFile.readBytes()
        envelope[envelope.size - 1] = (envelope[envelope.size - 1].toInt() xor 0x01).toByte()
        storeFile.writeBytes(envelope)
        val error = assertThrows(KeychainException::class.java) { keychain.getKeys() }
        assertTrue(error.message!!.contains("decryption failed", ignoreCase = true))
    }

    @Test
    fun `tampered IV fails closed with an explicit error`() {
        keychain.setKeys("{\"k\":\"v\"}")
        val envelope = storeFile.readBytes()
        envelope[1] = (envelope[1].toInt() xor 0x01).toByte()
        storeFile.writeBytes(envelope)
        assertThrows(KeychainException::class.java) { keychain.getKeys() }
    }

    @Test
    fun `truncated envelope fails closed with an explicit error`() {
        keychain.setKeys("{\"k\":\"v\"}")
        val envelope = storeFile.readBytes()
        // Shorter than version + IV + tag: rejected before any decryption.
        storeFile.writeBytes(envelope.copyOfRange(0, 1 + IV_SIZE + 4))
        val error = assertThrows(KeychainException::class.java) { keychain.getKeys() }
        assertTrue(error.message!!.contains("truncated", ignoreCase = true))
    }

    @Test
    fun `unsupported envelope version fails closed with an explicit error`() {
        keychain.setKeys("{\"k\":\"v\"}")
        val envelope = storeFile.readBytes()
        envelope[0] = 2
        storeFile.writeBytes(envelope)
        val error = assertThrows(KeychainException::class.java) { keychain.getKeys() }
        assertTrue(error.message!!.contains("version", ignoreCase = true))
    }

    @Test
    fun `missing keystore key fails closed instead of returning plaintext`() {
        keychain.setKeys("{\"k\":\"v\"}")
        val keyStore = KeyStore.getInstance("AndroidKeyStore")
        keyStore.load(null)
        keyStore.deleteEntry(KEY_ALIAS)
        assertTrue(storeFile.exists())
        assertThrows(KeychainException::class.java) { keychain.getKeys() }
    }

    @Test
    fun `writes are atomic - temp file is renamed and never left behind`() {
        keychain.setKeys("{\"a\":1}")
        val firstSize = storeFile.length()
        assertEquals((1 + IV_SIZE + "{\"a\":1}".length + TAG_SIZE).toLong(), firstSize)
        assertNull(context.filesDir.listFiles()!!.firstOrNull { it.name == "$FILE_NAME.tmp" })

        val longer = "{\"a\":1,\"b\":2,\"c\":\"a longer payload that changes the size\"}"
        keychain.setKeys(longer)
        assertEquals(
            (1 + IV_SIZE + longer.toByteArray(Charsets.UTF_8).size + TAG_SIZE).toLong(),
            storeFile.length(),
        )
        assertNull(context.filesDir.listFiles()!!.firstOrNull { it.name == "$FILE_NAME.tmp" })
        assertEquals(longer, keychain.getKeys())
    }

    @Test
    fun `keychain file is owner-only (0600)`() {
        // Robolectric stubs android.system.Os.chmod as a no-op that reports success,
        // so detect whether chmod actually takes effect in this environment before
        // asserting permissions. On a real device (verified in the E2E run) chmod
        // works and the file must end up 0600.
        val probe = File(context.cacheDir, "chmod-probe")
        probe.writeBytes(byteArrayOf(1))
        val chmodTakesEffect = try {
            android.system.Os.chmod(
                probe.absolutePath,
                android.system.OsConstants.S_IRUSR or android.system.OsConstants.S_IWUSR,
            )
            Files.getPosixFilePermissions(probe.toPath()) ==
                setOf(PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE)
        } catch (t: Throwable) {
            false
        } finally {
            probe.delete()
        }
        org.junit.Assume.assumeTrue(
            "Os.chmod is stubbed as a no-op in this environment; 0600 is verified on-device in E2E",
            chmodTakesEffect,
        )

        keychain.setKeys("{\"k\":\"v\"}")
        val permissions = Files.getPosixFilePermissions(storeFile.toPath())
        assertEquals(
            setOf(PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE),
            permissions,
        )
    }

    @Test
    fun `clearKeys removes the file and the keystore entry`() {
        keychain.setKeys("{\"k\":\"v\"}")
        keychain.clearKeys()
        assertFalse(storeFile.exists())
        assertNull(keychain.getKeys())
        val keyStore = KeyStore.getInstance("AndroidKeyStore")
        keyStore.load(null)
        assertFalse(keyStore.containsAlias(KEY_ALIAS))
    }

    @Test
    fun `overwriting replaces the previous value completely`() {
        keychain.setKeys("first")
        keychain.setKeys("second")
        assertEquals("second", keychain.getKeys())
    }

    @Test
    fun `overwriting a larger payload with a smaller one round trips exactly`() {
        val large = "{\"k\":\"" + "x".repeat(4096) + "\"}"
        keychain.setKeys(large)
        assertEquals(large, keychain.getKeys())

        val small = "{\"k\":\"v\"}"
        keychain.setKeys(small)
        assertEquals(small, keychain.getKeys())
        // The envelope must be exactly version + IV + ciphertext + tag: no
        // trailing bytes from the previous, larger write may survive.
        assertEquals(
            (1 + IV_SIZE + small.toByteArray(Charsets.UTF_8).size + TAG_SIZE).toLong(),
            storeFile.length(),
        )
    }

    @Test
    fun `stale temp file from a crashed larger write cannot corrupt a smaller overwrite`() {
        // Simulate a previous write that crashed after creating a large
        // keychain.enc.tmp but before the rename.
        val staleTmp = File(context.filesDir, "$FILE_NAME.tmp")
        staleTmp.writeBytes(ByteArray(8192) { 0xAB.toByte() })

        val small = "{\"k\":\"v\"}"
        keychain.setKeys(small)

        // The stale temp must have been truncated, not appended to: any
        // trailing 0xAB bytes would break the GCM tag and fail decryption.
        assertEquals(small, keychain.getKeys())
        assertEquals(
            (1 + IV_SIZE + small.toByteArray(Charsets.UTF_8).size + TAG_SIZE).toLong(),
            storeFile.length(),
        )
        assertFalse(staleTmp.exists())
    }

    @Test
    fun `atomic replacement leaves no temp file and the exact new envelope`() {
        keychain.setKeys("{\"a\":1}")
        val firstEnvelope = storeFile.readBytes()

        val second = "{\"a\":2,\"b\":\"replaced\"}"
        keychain.setKeys(second)

        val secondEnvelope = storeFile.readBytes()
        assertFalse(firstEnvelope.contentEquals(secondEnvelope))
        assertEquals(second, keychain.getKeys())
        assertEquals(
            (1 + IV_SIZE + second.toByteArray(Charsets.UTF_8).size + TAG_SIZE).toLong(),
            secondEnvelope.size.toLong(),
        )
        assertNull(context.filesDir.listFiles()!!.firstOrNull { it.name == "$FILE_NAME.tmp" })
    }

    @Test
    fun `a failed write never destroys the previous keychain`() {
        val precious = "{\"precious\":\"keys\"}"
        keychain.setKeys(precious)
        val envelopeBefore = storeFile.readBytes()

        // Make the temp path unusable (a non-empty directory) so the write
        // fails before the replace step.
        val tempDir = File(context.filesDir, "$FILE_NAME.tmp")
        tempDir.mkdirs()
        File(tempDir, "blocker").writeBytes(byteArrayOf(1))
        try {
            assertThrows(KeychainException::class.java) { keychain.setKeys("{\"new\":\"value\"}") }
        } finally {
            tempDir.deleteRecursively()
        }

        // The previous keychain must be byte-identical and still decryptable:
        // the target is replaced atomically, never deleted before the rename.
        assertTrue(storeFile.exists())
        assertTrue(envelopeBefore.contentEquals(storeFile.readBytes()))
        assertEquals(precious, keychain.getKeys())
    }
}
