package com.substandardnotes

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * Native SQLite storage for the web app's items and raw key/value storage.
 *
 * Replaces the React Native shell's per-item AsyncStorage reads with real batch
 * operations:
 *  - getLoadChunks: one query reading only (uuid, content_type, updated_at),
 *    sorted by the same priority rules as GetSortedPayloadsByPriority.
 *  - getEntries: WHERE workspace_id = ? AND uuid IN (...) chunked by 500,
 *    returning a raw JSON array built from the stored payload text (no
 *    per-note JSON.parse + JSON.stringify round trip).
 *  - saveEntries: a single BEGIN IMMEDIATE transaction with INSERT OR REPLACE.
 *
 * All methods must be called from the same single-threaded executor (the bridge
 * worker) so the manual BEGIN IMMEDIATE transaction is never interleaved.
 *
 * Reads go through [LargeWindowCursorFactory] (passed to the helper above), so
 * every cursor gets a 10 MiB CursorWindow and notes larger than the 2 MiB
 * framework default can be read back without SQLiteBlobTooBigException.
 */
class NoteDatabase(context: Context) :
    SQLiteOpenHelper(
        context.applicationContext,
        DATABASE_NAME,
        LargeWindowCursorFactory,
        DATABASE_VERSION,
    ) {

    companion object {
        private const val DATABASE_NAME = "substandard_notes.db"
        private const val DATABASE_VERSION = 1
        private const val IN_QUERY_CHUNK_SIZE = 500

        // ContentType.TYPES from @standardnotes/domain-core.
        private const val CONTENT_TYPE_ITEMS_KEY = "SN|ItemsKey"
        private const val CONTENT_TYPE_KEY_SYSTEM_ROOT_KEY = "SN|KeySystemRootKey"
        private const val CONTENT_TYPE_KEY_SYSTEM_ITEMS_KEY = "SN|KeySystemItemsKey"

        // RawStorageKey from @standardnotes/services.
        private const val RAW_STORAGE_KEY_SNJS_VERSION = "snjs_version"
        private const val RAW_STORAGE_KEY_STORAGE_OBJECT = "storage"

        private val ISO_FORMAT = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply {
            timeZone = TimeZone.getTimeZone("UTC")
        }
    }

    init {
        setWriteAheadLoggingEnabled(true)
    }

    override fun onConfigure(db: SQLiteDatabase) {
        super.onConfigure(db)
        db.execSQL("PRAGMA synchronous=NORMAL")
    }

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS items (
                workspace_id TEXT NOT NULL,
                uuid TEXT NOT NULL,
                content_type TEXT,
                updated_at TEXT,
                payload_json TEXT NOT NULL,
                PRIMARY KEY (workspace_id, uuid)
            )
            """.trimIndent(),
        )
        db.execSQL("CREATE INDEX IF NOT EXISTS items_workspace_content_type ON items (workspace_id, content_type)")
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS kv_store (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            )
            """.trimIndent(),
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        // Version 1: nothing to migrate yet.
    }

    // ---------------------------------------------------------------------
    // Raw key/value storage (kv_store)
    // ---------------------------------------------------------------------

    fun getValue(key: String): String? {
        val db = readableDatabase
        db.rawQuery("SELECT value FROM kv_store WHERE key = ?", arrayOf(key)).use { cursor ->
            if (cursor.moveToFirst()) {
                return cursor.getString(0)
            }
        }
        return null
    }

    fun setValue(key: String, value: String) {
        val db = writableDatabase
        db.execSQL(
            "INSERT OR REPLACE INTO kv_store (key, value) VALUES (?, ?)",
            arrayOf(key, value),
        )
    }

    fun removeValue(key: String) {
        writableDatabase.execSQL("DELETE FROM kv_store WHERE key = ?", arrayOf(key))
    }

    fun removeAllValues() {
        writableDatabase.execSQL("DELETE FROM kv_store")
    }

    /** Mirrors MobileDevice.removeRawStorageValuesForIdentifier (namespacedKey). */
    fun removeValuesForIdentifier(identifier: String) {
        val db = writableDatabase
        db.execSQL(
            "DELETE FROM kv_store WHERE key IN (?, ?)",
            arrayOf("$identifier-$RAW_STORAGE_KEY_SNJS_VERSION", "$identifier-$RAW_STORAGE_KEY_STORAGE_OBJECT"),
        )
    }

    // ---------------------------------------------------------------------
    // Items
    // ---------------------------------------------------------------------

    private data class ItemMetadata(val uuid: String, val contentType: String?, val updatedAt: String)

    /**
     * One query for metadata only, then the same partitioning/sorting as
     * GetSortedPayloadsByPriority in @standardnotes/services.
     */
    fun getLoadChunks(optionsJson: String, identifier: String): String {
        val options = JSONObject(optionsJson)
        val batchSize = options.optInt("batchSize", 250).let { if (it < 1) 1 else it }
        val contentTypePriority = options.optJSONArray("contentTypePriority")?.let { array ->
            List(array.length()) { array.optString(it) }
        } ?: emptyList()
        val uuidPriority = options.optJSONArray("uuidPriority")?.let { array ->
            List(array.length()) { array.optString(it) }
        } ?: emptyList()

        val metadata = loadMetadata(identifier)

        val itemsKeys = mutableListOf<ItemMetadata>()
        val keySystemRootKeys = mutableListOf<ItemMetadata>()
        val keySystemItemsKeys = mutableListOf<ItemMetadata>()
        val contentTypePriorityItems = mutableListOf<ItemMetadata>()
        val remaining = mutableListOf<ItemMetadata>()

        for (item in metadata) {
            when (item.contentType) {
                CONTENT_TYPE_KEY_SYSTEM_ROOT_KEY -> keySystemRootKeys.add(item)
                CONTENT_TYPE_KEY_SYSTEM_ITEMS_KEY -> keySystemItemsKeys.add(item)
                CONTENT_TYPE_ITEMS_KEY -> itemsKeys.add(item)
                else -> {
                    if (item.contentType != null && contentTypePriority.contains(item.contentType)) {
                        contentTypePriorityItems.add(item)
                    } else {
                        remaining.add(item)
                    }
                }
            }
        }

        val sortedContentTypePriority = contentTypePriorityItems.sortedWith(
            compareBy<ItemMetadata> { contentTypePriority.indexOf(it.contentType).let { index -> if (index == -1) contentTypePriority.size else index } }
                .thenByDescending { it.updatedAt },
        )
        val sortedRemaining = remaining.sortedWith(
            compareBy<ItemMetadata> { uuidPriority.indexOf(it.uuid).let { index -> if (index == -1) uuidPriority.size else index } }
                .thenByDescending { it.updatedAt },
        )

        val response = JSONObject()
        val keys = JSONObject()
        keys.put("itemsKeys", JSONObject().put("keys", JSONArray(itemsKeys.map { it.uuid })))
        keys.put("keySystemRootKeys", JSONObject().put("keys", JSONArray(keySystemRootKeys.map { it.uuid })))
        keys.put("keySystemItemsKeys", JSONObject().put("keys", JSONArray(keySystemItemsKeys.map { it.uuid })))

        val remainingChunks = JSONArray()
        // The content-type priority chunk is always present (even when empty),
        // exactly like the React Native implementation.
        remainingChunks.put(JSONObject().put("keys", JSONArray(sortedContentTypePriority.map { it.uuid })))
        val remainingUuids = sortedRemaining.map { it.uuid }
        var index = 0
        while (index < remainingUuids.size) {
            val chunk = remainingUuids.subList(index, minOf(index + batchSize, remainingUuids.size))
            remainingChunks.put(JSONObject().put("keys", JSONArray(chunk)))
            index += batchSize
        }
        keys.put("remainingChunks", remainingChunks)
        response.put("keys", keys)
        response.put("remainingChunksItemCount", sortedContentTypePriority.size + sortedRemaining.size)
        return response.toString()
    }

    private fun loadMetadata(identifier: String): List<ItemMetadata> {
        val result = mutableListOf<ItemMetadata>()
        readableDatabase.rawQuery(
            "SELECT uuid, content_type, updated_at FROM items WHERE workspace_id = ?",
            arrayOf(identifier),
        ).use { cursor ->
            while (cursor.moveToNext()) {
                result.add(
                    ItemMetadata(
                        uuid = cursor.getString(0),
                        contentType = if (cursor.isNull(1)) null else cursor.getString(1),
                        updatedAt = if (cursor.isNull(2)) "" else cursor.getString(2),
                    ),
                )
            }
        }
        return result
    }

    /**
     * Returns a raw JSON array of the stored payload texts, in the order of the
     * requested keys. Keys may be raw uuids or the legacy "<identifier>-Item-<uuid>"
     * / "Item-<uuid>" prefixed keys; both are normalized here.
     */
    fun getEntries(identifier: String, keysJson: String): String {
        val keys = JSONArray(keysJson)
        val uuids = List(keys.length()) { normalizeKey(keys.optString(it), identifier) }
        if (uuids.isEmpty()) {
            return "[]"
        }

        val payloadsByUuid = HashMap<String, String>(uuids.size)
        val db = readableDatabase
        var index = 0
        while (index < uuids.size) {
            val chunk = uuids.subList(index, minOf(index + IN_QUERY_CHUNK_SIZE, uuids.size))
            val placeholders = chunk.joinToString(",") { "?" }
            val args = arrayOfNulls<String>(chunk.size + 1)
            args[0] = identifier
            for (i in chunk.indices) {
                args[i + 1] = chunk[i]
            }
            db.rawQuery(
                "SELECT uuid, payload_json FROM items WHERE workspace_id = ? AND uuid IN ($placeholders)",
                args,
            ).use { cursor ->
                while (cursor.moveToNext()) {
                    payloadsByUuid[cursor.getString(0)] = cursor.getString(1)
                }
            }
            index += IN_QUERY_CHUNK_SIZE
        }

        val builder = StringBuilder("[")
        var first = true
        for (uuid in uuids) {
            val payload = payloadsByUuid[uuid] ?: continue
            if (!first) {
                builder.append(',')
            }
            builder.append(payload)
            first = false
        }
        builder.append(']')
        return builder.toString()
    }

    /** Returns every stored payload of a workspace as a raw JSON array. */
    fun getAllEntries(identifier: String): String {
        val builder = StringBuilder("[")
        var first = true
        readableDatabase.rawQuery(
            "SELECT payload_json FROM items WHERE workspace_id = ?",
            arrayOf(identifier),
        ).use { cursor ->
            while (cursor.moveToNext()) {
                if (!first) {
                    builder.append(',')
                }
                builder.append(cursor.getString(0))
                first = false
            }
        }
        builder.append(']')
        return builder.toString()
    }

    /**
     * Saves payloads in a single BEGIN IMMEDIATE transaction. [payloadsJson] is
     * the raw JSON array text; each element is stored byte-exact.
     */
    fun saveEntries(payloadsJson: String, identifier: String) {
        val elements = JsonRawArray.splitArray(payloadsJson)
        if (elements.isEmpty()) {
            return
        }
        val db = writableDatabase
        db.execSQL("BEGIN IMMEDIATE")
        try {
            for (element in elements) {
                val payload = JSONObject(element)
                val uuid = payload.optString("uuid", "").ifEmpty {
                    throw IllegalArgumentException("Payload without uuid cannot be stored")
                }
                val contentType = payload.optString("content_type", "").ifEmpty { null }
                val updatedAt = normalizeUpdatedAt(payload.opt("updated_at"))
                db.execSQL(
                    "INSERT OR REPLACE INTO items (workspace_id, uuid, content_type, updated_at, payload_json) VALUES (?, ?, ?, ?, ?)",
                    arrayOf(identifier, uuid, contentType, updatedAt, element),
                )
            }
            db.execSQL("COMMIT")
        } catch (error: Throwable) {
            try {
                db.execSQL("ROLLBACK")
            } catch (_: Exception) {
                // Preserve the original failure.
            }
            throw error
        }
    }

    fun removeEntry(id: String, identifier: String) {
        writableDatabase.execSQL(
            "DELETE FROM items WHERE workspace_id = ? AND uuid = ?",
            arrayOf(identifier, normalizeKey(id, identifier)),
        )
    }

    fun removeAllEntries(identifier: String) {
        writableDatabase.execSQL("DELETE FROM items WHERE workspace_id = ?", arrayOf(identifier))
    }

    fun clearAllData() {
        val db = writableDatabase
        db.execSQL("BEGIN IMMEDIATE")
        try {
            db.execSQL("DELETE FROM items")
            db.execSQL("DELETE FROM kv_store")
            db.execSQL("COMMIT")
        } catch (error: Throwable) {
            try {
                db.execSQL("ROLLBACK")
            } catch (_: Exception) {
            }
            throw error
        }
    }

    /**
     * Accepts raw uuids and the prefixed keys the previous React Native shell
     * used ("<identifier>-Item-<uuid>", or "Item-<uuid>" for the legacy
     * 'standardnotes' identifier).
     */
    private fun normalizeKey(key: String, identifier: String): String {
        val prefixed = "$identifier-Item-"
        return when {
            key.startsWith(prefixed) -> key.substring(prefixed.length)
            key.startsWith("Item-") -> key.substring("Item-".length)
            else -> key
        }
    }

    /** Normalizes updated_at to a sortable ISO-8601 UTC string. */
    private fun normalizeUpdatedAt(value: Any?): String {
        return when (value) {
            null, JSONObject.NULL -> ""
            is Number -> ISO_FORMAT.format(Date(value.toLong()))
            is String -> value
            else -> value.toString()
        }
    }
}
