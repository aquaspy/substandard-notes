package com.substandardnotes

import android.database.Cursor
import android.database.CursorWindow
import android.database.sqlite.SQLiteCursor
import android.database.sqlite.SQLiteCursorDriver
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteQuery

/**
 * CursorFactory that installs a 10 MiB [CursorWindow] on every cursor.
 *
 * The framework default window is 2 MiB, so reading back a single note
 * payload larger than ~2 MiB throws SQLiteBlobTooBigException ("Row too big
 * to fit into CursorWindow") even though the write succeeded. minSdk is 28,
 * so the public CursorWindow(String, long) constructor (API 28+) and
 * AbstractWindowedCursor.setWindow are available without reflection.
 *
 * The window is installed eagerly in newCursor, before the first move;
 * SQLiteCursor.fillWindow keeps an existing window (clearOrCreateWindow only
 * clears it), so the enlarged window is the one that actually fills. The
 * factory is passed to SQLiteOpenHelper, and SQLiteDatabase.rawQuery falls
 * back to the database's CursorFactory when none is given per-call.
 */
object LargeWindowCursorFactory : SQLiteDatabase.CursorFactory {

    /** 10 MiB — matches the window size the previous React Native shell used. */
    const val CURSOR_WINDOW_SIZE_BYTES = 10L * 1024 * 1024

    override fun newCursor(
        db: SQLiteDatabase,
        masterQuery: SQLiteCursorDriver,
        editTable: String?,
        query: SQLiteQuery,
    ): Cursor {
        return SQLiteCursor(db, masterQuery, editTable, query).apply {
            setWindow(CursorWindow(null, CURSOR_WINDOW_SIZE_BYTES))
        }
    }
}
