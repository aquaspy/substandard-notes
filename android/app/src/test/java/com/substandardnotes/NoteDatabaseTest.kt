package com.substandardnotes

import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class NoteDatabaseTest {

    private lateinit var db: NoteDatabase

    companion object {
        private const val WS = "ws-1"
        private const val WS_OTHER = "ws-2"
    }

    @Before
    fun setUp() {
        db = NoteDatabase(RuntimeEnvironment.getApplication())
    }

    @After
    fun tearDown() {
        db.close()
    }

    private fun JSONArray.stringList(): List<String> = List(length()) { getString(it) }

    private fun payload(uuid: String, contentType: String?, updatedAt: String): String {
        val obj = JSONObject()
        obj.put("uuid", uuid)
        if (contentType != null) {
            obj.put("content_type", contentType)
        }
        obj.put("updated_at", updatedAt)
        obj.put("content", JSONObject().put("text", "note $uuid"))
        return obj.toString()
    }

    private fun save(vararg payloads: String, identifier: String = WS) {
        db.saveEntries(payloads.joinToString(",", "[", "]"), identifier)
    }

    // ------------------------------------------------------------------
    // saveEntries / getEntries
    // ------------------------------------------------------------------

    @Test
    fun `saved payloads are stored byte-exact and returned in requested order`() {
        val rawA =
            "{ \"uuid\" : \"a\" , \"content_type\" : \"SN|Note\" , \"updated_at\" : \"2027-01-02T00:00:00.000Z\" , " +
                "\"content\" : { \"nested\" : [1 , 2 , { \"x\" : \"y\" }] } }"
        val rawB =
            "{\"uuid\":\"b\",\"content_type\":\"SN|Note\",\"updated_at\":\"2027-01-02T00:00:00.000Z\"," +
                "\"content\":{\"text\":\"plain\"}}"
        // Whitespace around the top-level comma is not part of either element.
        db.saveEntries("[$rawA , $rawB]", WS)

        assertEquals("[$rawA,$rawB]", db.getEntries(WS, "[\"a\",\"b\"]"))
        assertEquals("[$rawB,$rawA]", db.getEntries(WS, "[\"b\",\"a\"]"))
        // Missing keys are skipped, present keys keep their requested order.
        assertEquals("[$rawA,$rawB]", db.getEntries(WS, "[\"a\",\"missing\",\"b\"]"))
        assertEquals("[]", db.getEntries(WS, "[\"missing\"]"))
        assertEquals("[]", db.getEntries(WS, "[]"))
    }

    @Test
    fun `getEntries accepts legacy prefixed keys`() {
        save(payload("u1", "SN|Note", "2027-01-02T00:00:00.000Z"))
        val raw = db.getAllEntries(WS)
        assertEquals(raw, db.getEntries(WS, "[\"$WS-Item-u1\"]"))
        assertEquals(raw, db.getEntries(WS, "[\"Item-u1\"]"))
        assertEquals(raw, db.getEntries(WS, "[\"u1\"]"))
    }

    @Test
    fun `getEntries chunks IN queries beyond 500 keys`() {
        val count = 1200
        val elements = List(count) { i ->
            "{\"uuid\":\"uuid-$i\",\"content_type\":\"SN|Note\",\"updated_at\":\"2027-01-02T00:00:00.000Z\",\"marker\":\"m$i\"}"
        }
        db.saveEntries(elements.joinToString(",", "[", "]"), WS)

        // Request in reverse order to prove the result follows the request, not DB order.
        val keys = JSONArray()
        for (i in count - 1 downTo 0) {
            keys.put("uuid-$i")
        }
        val result = JSONArray(db.getEntries(WS, keys.toString()))
        assertEquals(count, result.length())
        for (i in 0 until count) {
            assertEquals("uuid-${count - 1 - i}", result.getJSONObject(i).getString("uuid"))
        }
        assertEquals("m0", result.getJSONObject(count - 1).getString("marker"))

        // Missing keys interleaved with real ones are skipped without breaking chunks.
        val mixed = JSONArray()
        mixed.put("uuid-0")
        mixed.put("missing-1")
        mixed.put("uuid-1")
        val mixedResult = JSONArray(db.getEntries(WS, mixed.toString()))
        assertEquals(2, mixedResult.length())
        assertEquals("uuid-0", mixedResult.getJSONObject(0).getString("uuid"))
        assertEquals("uuid-1", mixedResult.getJSONObject(1).getString("uuid"))
    }

    @Test
    fun `workspaces are isolated even for the same uuid`() {
        save(payload("shared", "SN|Note", "2027-01-02T00:00:00.000Z"), identifier = WS)
        val other = JSONObject(payload("shared", "SN|Note", "2027-01-02T00:00:00.000Z"))
        other.put("content", JSONObject().put("text", "other workspace"))
        save(other.toString(), identifier = WS_OTHER)

        val first = JSONArray(db.getEntries(WS, "[\"shared\"]"))
        val second = JSONArray(db.getEntries(WS_OTHER, "[\"shared\"]"))
        assertEquals(1, first.length())
        assertEquals(1, second.length())
        assertEquals("note shared", first.getJSONObject(0).getJSONObject("content").getString("text"))
        assertEquals("other workspace", second.getJSONObject(0).getJSONObject("content").getString("text"))
    }

    // ------------------------------------------------------------------
    // Transactions
    // ------------------------------------------------------------------

    @Test
    fun `saveEntries is transactional - a bad payload rolls back the whole batch`() {
        save(payload("keep", "SN|Note", "2027-01-02T00:00:00.000Z"))
        val failing =
            "[${payload("new-1", "SN|Note", "2027-01-02T00:00:00.000Z")}," +
                "{\"content_type\":\"SN|Note\",\"updated_at\":\"2027-01-02T00:00:00.000Z\"}]"
        assertThrows(IllegalArgumentException::class.java) {
            db.saveEntries(failing, WS)
        }
        val all = JSONArray(db.getAllEntries(WS))
        assertEquals(1, all.length())
        assertEquals("keep", all.getJSONObject(0).getString("uuid"))
    }

    @Test
    fun `saveEntries rejects payloads without uuid`() {
        assertThrows(IllegalArgumentException::class.java) {
            db.saveEntries("[{\"content_type\":\"SN|Note\"}]", WS)
        }
        assertEquals("[]", db.getAllEntries(WS))
    }

    // ------------------------------------------------------------------
    // getLoadChunks priority ordering
    // ------------------------------------------------------------------

    @Test
    fun `getLoadChunks partitions by priority and chunks by batchSize`() {
        save(
            payload("ik-1", "SN|ItemsKey", "2027-01-01T00:00:00.000Z"),
            payload("rk-1", "SN|KeySystemRootKey", "2027-01-01T00:00:00.000Z"),
            payload("sk-1", "SN|KeySystemItemsKey", "2027-01-01T00:00:00.000Z"),
            payload("n1", "SN|Note", "2027-01-01T00:00:00.000Z"),
            payload("n2", "SN|Note", "2027-01-03T00:00:00.000Z"),
            payload("n3", "SN|Tag", "2027-01-02T00:00:00.000Z"),
            payload("r1", "SN|Preview", "2027-01-01T00:00:00.000Z"),
            payload("r2", "SN|Preview", "2027-01-02T00:00:00.000Z"),
            payload("r3", "SN|Preview", "2027-01-03T00:00:00.000Z"),
            payload("r4", "SN|Preview", "2027-01-04T00:00:00.000Z"),
            payload("r5", "SN|Preview", "2027-01-05T00:00:00.000Z"),
        )
        val options =
            JSONObject()
                .put("batchSize", 2)
                .put("contentTypePriority", JSONArray().put("SN|Note").put("SN|Tag"))
                .put("uuidPriority", JSONArray().put("r3").put("r1"))
                .toString()

        val response = JSONObject(db.getLoadChunks(options, WS))
        val keys = response.getJSONObject("keys")
        assertEquals(listOf("ik-1"), keys.getJSONObject("itemsKeys").getJSONArray("keys").stringList())
        assertEquals(listOf("rk-1"), keys.getJSONObject("keySystemRootKeys").getJSONArray("keys").stringList())
        assertEquals(listOf("sk-1"), keys.getJSONObject("keySystemItemsKeys").getJSONArray("keys").stringList())

        val chunks = keys.getJSONArray("remainingChunks")
        assertEquals(4, chunks.length())
        // Chunk 0 is always the content-type priority chunk: Notes before Tags,
        // newest first within the same content type.
        assertEquals(listOf("n2", "n1", "n3"), chunks.getJSONObject(0).getJSONArray("keys").stringList())
        // Then the remaining items: uuid priority first (r3, r1), then newest first.
        assertEquals(listOf("r3", "r1"), chunks.getJSONObject(1).getJSONArray("keys").stringList())
        assertEquals(listOf("r5", "r4"), chunks.getJSONObject(2).getJSONArray("keys").stringList())
        assertEquals(listOf("r2"), chunks.getJSONObject(3).getJSONArray("keys").stringList())
        assertEquals(8, response.getInt("remainingChunksItemCount"))
    }

    @Test
    fun `getLoadChunks on an empty workspace returns one empty priority chunk`() {
        val options =
            JSONObject()
                .put("batchSize", 250)
                .put("contentTypePriority", JSONArray())
                .put("uuidPriority", JSONArray())
                .toString()
        val response = JSONObject(db.getLoadChunks(options, WS))
        val keys = response.getJSONObject("keys")
        assertEquals(0, keys.getJSONObject("itemsKeys").getJSONArray("keys").length())
        assertEquals(0, keys.getJSONObject("keySystemRootKeys").getJSONArray("keys").length())
        assertEquals(0, keys.getJSONObject("keySystemItemsKeys").getJSONArray("keys").length())
        val chunks = keys.getJSONArray("remainingChunks")
        assertEquals(1, chunks.length())
        assertEquals(0, chunks.getJSONObject(0).getJSONArray("keys").length())
        assertEquals(0, response.getInt("remainingChunksItemCount"))
    }

    @Test
    fun `getLoadChunks only sees the requested workspace`() {
        save(payload("a", "SN|Note", "2027-01-02T00:00:00.000Z"), identifier = WS)
        save(payload("b", "SN|Note", "2027-01-02T00:00:00.000Z"), identifier = WS_OTHER)
        val options =
            JSONObject()
                .put("batchSize", 250)
                .put("contentTypePriority", JSONArray().put("SN|Note"))
                .put("uuidPriority", JSONArray())
                .toString()
        val response = JSONObject(db.getLoadChunks(options, WS))
        val chunks = response.getJSONObject("keys").getJSONArray("remainingChunks")
        assertEquals(listOf("a"), chunks.getJSONObject(0).getJSONArray("keys").stringList())
        assertEquals(1, response.getInt("remainingChunksItemCount"))
    }

    // ------------------------------------------------------------------
    // Deletes
    // ------------------------------------------------------------------

    @Test
    fun `removeEntry deletes one item and normalizes legacy keys`() {
        save(
            payload("a", "SN|Note", "2027-01-02T00:00:00.000Z"),
            payload("b", "SN|Note", "2027-01-02T00:00:00.000Z"),
            payload("c", "SN|Note", "2027-01-02T00:00:00.000Z"),
        )
        db.removeEntry("a", WS)
        assertEquals(listOf("b", "c"), JSONArray(db.getEntries(WS, "[\"a\",\"b\",\"c\"]")).let { arr ->
            List(arr.length()) { arr.getJSONObject(it).getString("uuid") }
        })
        db.removeEntry("$WS-Item-b", WS)
        assertEquals(listOf("c"), JSONArray(db.getEntries(WS, "[\"b\",\"c\"]")).let { arr ->
            List(arr.length()) { arr.getJSONObject(it).getString("uuid") }
        })
        db.removeEntry("Item-c", WS)
        assertEquals("[]", db.getEntries(WS, "[\"c\"]"))
    }

    @Test
    fun `removeAllEntries only clears the given workspace`() {
        save(payload("shared", "SN|Note", "2027-01-02T00:00:00.000Z"), identifier = WS)
        save(payload("shared", "SN|Note", "2027-01-02T00:00:00.000Z"), identifier = WS_OTHER)
        db.removeAllEntries(WS)
        assertEquals("[]", db.getAllEntries(WS))
        assertEquals(1, JSONArray(db.getAllEntries(WS_OTHER)).length())
    }

    @Test
    fun `clearAllData wipes items and kv store`() {
        save(payload("a", "SN|Note", "2027-01-02T00:00:00.000Z"))
        db.setValue("k", "v")
        db.clearAllData()
        assertEquals("[]", db.getAllEntries(WS))
        assertNull(db.getValue("k"))
    }

    // ------------------------------------------------------------------
    // Raw key/value storage
    // ------------------------------------------------------------------

    @Test
    fun `kv store round trip, overwrite and remove`() {
        assertNull(db.getValue("missing"))
        db.setValue("k1", "v1")
        db.setValue("k2", "v2")
        assertEquals("v1", db.getValue("k1"))
        db.setValue("k1", "v1b")
        assertEquals("v1b", db.getValue("k1"))
        db.removeValue("k1")
        assertNull(db.getValue("k1"))
        assertEquals("v2", db.getValue("k2"))
        db.removeAllValues()
        assertNull(db.getValue("k2"))
    }

    @Test
    fun `removeValuesForIdentifier only removes that identifier's keys`() {
        db.setValue("ws1-snjs_version", "1")
        db.setValue("ws1-storage", "{}")
        db.setValue("ws2-snjs_version", "2")
        db.setValue("unrelated", "x")
        db.removeValuesForIdentifier("ws1")
        assertNull(db.getValue("ws1-snjs_version"))
        assertNull(db.getValue("ws1-storage"))
        assertEquals("2", db.getValue("ws2-snjs_version"))
        assertEquals("x", db.getValue("unrelated"))
    }

    @Test
    fun `values persist across reopen`() {
        save(payload("a", "SN|Note", "2027-01-02T00:00:00.000Z"))
        db.setValue("k", "v")
        db.close()
        db = NoteDatabase(RuntimeEnvironment.getApplication())
        assertEquals("v", db.getValue("k"))
        assertEquals(1, JSONArray(db.getAllEntries(WS)).length())
        assertTrue(db.getEntries(WS, "[\"a\"]").contains("\"uuid\":\"a\""))
    }

    // ------------------------------------------------------------------
    // Large payloads / CursorWindow size
    // ------------------------------------------------------------------

    @Test
    fun `a note larger than 2_5 MiB writes and reads back cleanly`() {
        // The framework default CursorWindow is 2 MiB; on a real device a row
        // bigger than that throws SQLiteBlobTooBigException when read. The
        // helper's LargeWindowCursorFactory raises the window to 10 MiB.
        val bigText = "x".repeat(3 * 1024 * 1024) // 3 MiB of note content
        val bigPayload =
            "{\"uuid\":\"big-note\",\"content_type\":\"SN|Note\"," +
                "\"updated_at\":\"2027-01-02T00:00:00.000Z\"," +
                "\"content\":{\"text\":\"$bigText\"}}"
        assertTrue(bigPayload.toByteArray(Charsets.UTF_8).size > 2.5 * 1024 * 1024)

        db.saveEntries("[$bigPayload]", WS)

        val readBack = db.getEntries(WS, "[\"big-note\"]")
        assertEquals("[$bigPayload]", readBack)
        assertEquals(bigText, JSONArray(readBack).getJSONObject(0).getJSONObject("content").getString("text"))
        assertEquals("[$bigPayload]", db.getAllEntries(WS))

        // And after a reopen, so the read path is exercised fresh.
        db.close()
        db = NoteDatabase(RuntimeEnvironment.getApplication())
        assertEquals("[$bigPayload]", db.getEntries(WS, "[\"big-note\"]"))
    }

    @Test
    fun `raw queries are created through the large-window cursor factory`() {
        db.setValue("k", "v")
        // AbstractWindowedCursor only creates its (2 MiB default) window on the
        // first fill; a cursor straight from rawQuery has no window yet unless
        // our factory installed the enlarged one eagerly in newCursor.
        val cursor = db.readableDatabase.rawQuery("SELECT value FROM kv_store WHERE key = ?", arrayOf("k"))
        try {
            assertTrue(
                "cursor must already carry the factory-installed window before the first move",
                (cursor as android.database.AbstractWindowedCursor).hasWindow(),
            )
            assertTrue(cursor.moveToFirst())
            assertEquals("v", cursor.getString(0))
        } finally {
            cursor.close()
        }
    }
}
