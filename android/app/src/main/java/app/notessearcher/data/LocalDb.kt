package app.notessearcher.data

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper

/** A queued change waiting to be sent to the server. */
data class PendingOp(val seq: Long, val kind: Kind, val bookId: Long, val payload: BookInput?) {
    enum class Kind { CREATE, UPDATE, DELETE }
}

/**
 * The on-device copy of the library (Android's built-in SQLite, no extra libraries).
 *  - books:  every book as JSON, keyed by server id. Books created offline get a negative id until synced.
 *  - outbox: local changes not yet sent to the server, in order.
 *  - meta:   sync revision, server address, sign-in token, last sync time.
 */
class LocalDb(context: Context) : SQLiteOpenHelper(context, "notes.db", null, 1) {

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE books (id INTEGER PRIMARY KEY, json TEXT NOT NULL)")
        db.execSQL("CREATE TABLE outbox (seq INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, book_id INTEGER NOT NULL, payload TEXT)")
        db.execSQL("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) = Unit

    // ---------- books ----------

    fun allBooks(): List<Book> = readableDatabase.rawQuery("SELECT json FROM books", null).use { c ->
        buildList { while (c.moveToNext()) add(json.decodeFromString(Book.serializer(), c.getString(0))) }
    }

    fun upsertBook(book: Book, db: SQLiteDatabase = writableDatabase) {
        db.insertWithOnConflict(
            "books", null,
            ContentValues().apply {
                put("id", book.id)
                put("json", json.encodeToString(Book.serializer(), book))
            },
            SQLiteDatabase.CONFLICT_REPLACE,
        )
    }

    fun deleteBook(id: Long, db: SQLiteDatabase = writableDatabase) {
        db.delete("books", "id = ?", arrayOf(id.toString()))
    }

    /**
     * Apply a sync response. Books with changes still waiting in the outbox keep their local version;
     * the outbox will overwrite the server copy on the next push.
     */
    fun applySync(res: SyncResponse, pendingIds: Set<Long>) = transaction { db ->
        if (res.full) {
            // Replace every synced book (positive id) except ones with unsent changes.
            // Offline-created books (negative ids) are untouched.
            val keep = pendingIds.filter { it > 0 }
            val where = if (keep.isEmpty()) "id > 0" else "id > 0 AND id NOT IN (${keep.joinToString(",")})"
            db.delete("books", where, null)
        }
        for (b in res.books) if (b.id !in pendingIds) upsertBook(b, db)
        for (id in res.deleted) if (id !in pendingIds) deleteBook(id, db)
        setMeta("rev", res.rev.toString(), db)
    }

    // ---------- outbox ----------

    fun pendingOps(): List<PendingOp> =
        readableDatabase.rawQuery("SELECT seq, kind, book_id, payload FROM outbox ORDER BY seq", null).use { c ->
            buildList {
                while (c.moveToNext()) {
                    add(
                        PendingOp(
                            seq = c.getLong(0),
                            kind = PendingOp.Kind.valueOf(c.getString(1)),
                            bookId = c.getLong(2),
                            payload = c.getString(3)?.let { json.decodeFromString(BookInput.serializer(), it) },
                        ),
                    )
                }
            }
        }

    fun addOp(kind: PendingOp.Kind, bookId: Long, payload: BookInput?, db: SQLiteDatabase = writableDatabase) {
        db.insert(
            "outbox", null,
            ContentValues().apply {
                put("kind", kind.name)
                put("book_id", bookId)
                put("payload", payload?.let { json.encodeToString(BookInput.serializer(), it) })
            },
        )
    }

    fun setOpPayload(kind: PendingOp.Kind, bookId: Long, payload: BookInput, db: SQLiteDatabase = writableDatabase): Boolean =
        db.update(
            "outbox",
            ContentValues().apply { put("payload", json.encodeToString(BookInput.serializer(), payload)) },
            "kind = ? AND book_id = ?",
            arrayOf(kind.name, bookId.toString()),
        ) > 0

    fun removeOps(bookId: Long, db: SQLiteDatabase = writableDatabase) {
        db.delete("outbox", "book_id = ?", arrayOf(bookId.toString()))
    }

    fun removeOp(seq: Long) {
        writableDatabase.delete("outbox", "seq = ?", arrayOf(seq.toString()))
    }

    fun pendingCount(): Int =
        readableDatabase.rawQuery("SELECT count(*) FROM outbox", null).use { c -> if (c.moveToFirst()) c.getInt(0) else 0 }

    // ---------- meta ----------

    fun getMeta(key: String): String? =
        readableDatabase.rawQuery("SELECT value FROM meta WHERE key = ?", arrayOf(key)).use { c ->
            if (c.moveToFirst()) c.getString(0) else null
        }

    fun setMeta(key: String, value: String?, db: SQLiteDatabase = writableDatabase) {
        if (value == null) {
            db.delete("meta", "key = ?", arrayOf(key))
        } else {
            db.insertWithOnConflict(
                "meta", null,
                ContentValues().apply { put("key", key); put("value", value) },
                SQLiteDatabase.CONFLICT_REPLACE,
            )
        }
    }

    /** Next id for a book created offline: -1, -2, … */
    fun nextTempId(db: SQLiteDatabase = writableDatabase): Long {
        val next = (getMeta("temp_id")?.toLongOrNull() ?: 0L) - 1
        setMeta("temp_id", next.toString(), db)
        return next
    }

    /** Everything goes: used on sign-out or when switching to another server or account. */
    fun clearAll() = transaction { db ->
        db.delete("books", null, null)
        db.delete("outbox", null, null)
        db.delete("meta", null, null)
    }

    fun <T> transaction(block: (SQLiteDatabase) -> T): T {
        val db = writableDatabase
        db.beginTransaction()
        try {
            val r = block(db)
            db.setTransactionSuccessful()
            return r
        } finally {
            db.endTransaction()
        }
    }
}
