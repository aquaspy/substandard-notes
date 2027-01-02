package com.substandardnotes

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class WebViewSecurityTest {

    // ------------------------------------------------------------------
    // Origin validation
    // ------------------------------------------------------------------

    @Test
    fun `allows the exact app origin`() {
        assertTrue(WebViewSecurity.isTrustedOrigin("https://appassets.androidplatform.net"))
        assertTrue(WebViewSecurity.isTrustedOrigin("https://appassets.androidplatform.net/"))
        assertTrue(WebViewSecurity.isTrustedOrigin("https://appassets.androidplatform.net/index.html"))
        assertTrue(WebViewSecurity.isTrustedOrigin("https://appassets.androidplatform.net/assets/app.js?v=123"))
        assertTrue(WebViewSecurity.isAppUrl("https://appassets.androidplatform.net/locales/pt_BR.json"))
    }

    @Test
    fun `rejects spoofed origins`() {
        assertFalse(WebViewSecurity.isTrustedOrigin("https://appassets.androidplatform.net.evil.com/"))
        assertFalse(WebViewSecurity.isTrustedOrigin("https://appassets.androidplatform.net@evil.com/"))
        assertFalse(WebViewSecurity.isTrustedOrigin("https://evil.com/#appassets.androidplatform.net"))
        assertFalse(WebViewSecurity.isTrustedOrigin("https://notappassets.androidplatform.net/"))
        assertFalse(WebViewSecurity.isTrustedOrigin("https://appassets.androidplatform.net.evil.com/index.html"))
    }

    @Test
    fun `rejects wrong scheme, non-default port, userinfo and non-http schemes`() {
        assertFalse(WebViewSecurity.isTrustedOrigin("http://appassets.androidplatform.net/"))
        assertFalse(WebViewSecurity.isTrustedOrigin("https://appassets.androidplatform.net:8443/"))
        assertFalse(WebViewSecurity.isTrustedOrigin("https://appassets.androidplatform.net:443/"))
        assertFalse(WebViewSecurity.isTrustedOrigin("https://user@appassets.androidplatform.net/"))
        assertFalse(WebViewSecurity.isTrustedOrigin("file:///android_asset/index.html"))
        assertFalse(WebViewSecurity.isTrustedOrigin("javascript:alert(1)"))
        assertFalse(WebViewSecurity.isTrustedOrigin("content://com.substandardnotes.fileprovider/shared/x.json"))
        assertFalse(WebViewSecurity.isTrustedOrigin("data:text/html,<script>alert(1)</script>"))
        assertFalse(WebViewSecurity.isTrustedOrigin(null))
        assertFalse(WebViewSecurity.isTrustedOrigin(""))
    }

    // ------------------------------------------------------------------
    // External URL allowlist
    // ------------------------------------------------------------------

    @Test
    fun `allows only allowlisted external schemes`() {
        assertTrue(WebViewSecurity.isExternalUrlAllowed("https://example.com/page"))
        assertTrue(WebViewSecurity.isExternalUrlAllowed("http://localhost:3123/"))
        assertTrue(WebViewSecurity.isExternalUrlAllowed("http://10.0.2.2:3123/"))
        assertTrue(WebViewSecurity.isExternalUrlAllowed("mailto:user@example.com"))
    }

    @Test
    fun `blocks dangerous and unknown external schemes`() {
        assertFalse(WebViewSecurity.isExternalUrlAllowed("file:///sdcard/Download/x.json"))
        assertFalse(WebViewSecurity.isExternalUrlAllowed("javascript:alert(1)"))
        assertFalse(WebViewSecurity.isExternalUrlAllowed("content://media/external/images/1"))
        assertFalse(WebViewSecurity.isExternalUrlAllowed("data:text/html,<script>alert(1)</script>"))
        assertFalse(WebViewSecurity.isExternalUrlAllowed("intent://evil/#Intent;end"))
        assertFalse(WebViewSecurity.isExternalUrlAllowed("ftp://example.com/x"))
        assertFalse(WebViewSecurity.isExternalUrlAllowed(null))
        assertFalse(WebViewSecurity.isExternalUrlAllowed(""))
    }

    // ------------------------------------------------------------------
    // Filename sanitization
    // ------------------------------------------------------------------

    @Test
    fun `keeps ordinary filenames intact`() {
        assertEquals("notes.json", WebViewSecurity.sanitizeFileName("notes.json"))
        assertEquals("backup-2027-01-02.json", WebViewSecurity.sanitizeFileName("backup-2027-01-02.json"))
        assertEquals("my notes (final).json", WebViewSecurity.sanitizeFileName("my notes (final).json"))
        assertEquals("archive_tar.gz", WebViewSecurity.sanitizeFileName("archive.tar.gz"))
        assertEquals("no-extension", WebViewSecurity.sanitizeFileName("no-extension"))
    }

    @Test
    fun `replaces filesystem-hostile characters`() {
        assertEquals("a_b_c.json", WebViewSecurity.sanitizeFileName("a/b/c.json"))
        assertEquals("______evil.json", WebViewSecurity.sanitizeFileName("..\\..\\evil.json"))
        assertEquals("______evil.json", WebViewSecurity.sanitizeFileName("../../evil.json"))
        assertEquals("what_____.json", WebViewSecurity.sanitizeFileName("what?*|<>.json"))
        assertEquals("note.j_son", WebViewSecurity.sanitizeFileName("note.j\"son"))
        assertEquals("file", WebViewSecurity.sanitizeFileName(""))
        assertEquals("file", WebViewSecurity.sanitizeFileName("   "))
    }

    @Test
    fun `neutralizes path traversal including extension smuggling`() {
        val expectations = mapOf(
            "../../etc/passwd" to "______etc_passwd",
            "..\\..\\..\\windows\\system32" to "_________windows_system32",
            "foo./../../passwd" to "foo________passwd",
            "a.b/c" to "a_b_c",
            "../../../tmp/evil.sh" to "_________tmp_evil.sh",
            "....//....//etc/passwd" to "____________etc_passwd",
            "/abs/path.json" to "_abs_path.json",
            ".hidden" to "_hidden",
            ".." to "__",
            "file." to "file_",
        )
        for ((input, expected) in expectations) {
            assertEquals("sanitizeFileName($input)", expected, WebViewSecurity.sanitizeFileName(input))
        }
    }

    @Test
    fun `sanitized names never escape the target directory`() {
        // The share/export flow builds File(dir, sanitized); the canonical result
        // must stay inside dir for every hostile input.
        val dir = File("/data/user/0/com.substandardnotes/cache/shared")
        val hostile = listOf(
            "../../etc/passwd",
            "..\\..\\evil.json",
            "a.b/c",
            "/abs/path.json",
            "../../../tmp/evil.sh",
            "....//....//etc/passwd",
        )
        for (input in hostile) {
            val sanitized = WebViewSecurity.sanitizeFileName(input)
            assertFalse("sanitized '$input' still contains '/': $sanitized", sanitized.contains('/'))
            assertFalse("sanitized '$input' still contains '\\': $sanitized", sanitized.contains('\\'))
            assertFalse("sanitized '$input' still contains '..': $sanitized", sanitized.contains(".."))
            val resolved = File(dir, sanitized).canonicalPath
            assertTrue(
                "sanitized '$input' escapes the target dir: $resolved",
                resolved.startsWith(dir.canonicalPath + File.separator),
            )
        }
    }

    // ------------------------------------------------------------------
    // Asset path segments (theme identifiers)
    // ------------------------------------------------------------------

    @Test
    fun `asset path segments cannot traverse`() {
        assertTrue(WebViewSecurity.isSafeAssetPathSegment("midnight"))
        assertTrue(WebViewSecurity.isSafeAssetPathSegment("theme-2.json"))
        assertTrue(WebViewSecurity.isSafeAssetPathSegment("a_b.c-d"))
        assertFalse(WebViewSecurity.isSafeAssetPathSegment("../secrets"))
        assertFalse(WebViewSecurity.isSafeAssetPathSegment(".."))
        assertFalse(WebViewSecurity.isSafeAssetPathSegment("a/b"))
        assertFalse(WebViewSecurity.isSafeAssetPathSegment("a\\b"))
        assertFalse(WebViewSecurity.isSafeAssetPathSegment(""))
        assertFalse(WebViewSecurity.isSafeAssetPathSegment("a b"))
    }
}
