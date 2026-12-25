package app.notessearcher.data

import android.content.Context
import android.util.Base64
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.JsonElement
import java.io.IOException
import java.security.MessageDigest
import java.security.SecureRandom

data class Session(val server: String, val name: String, val token: String)

data class SyncStatus(
    val syncing: Boolean = false,
    val pending: Int = 0,
    val lastSyncedAt: Long? = null,
    val offline: Boolean = false,
)

/**
 * Offline-first store. Reads and search come only from the on-device database. Every change is applied
 * locally at once, queued in the outbox, and a sync is started: the outbox is pushed, then only books
 * changed since the last known server revision are pulled. If the device is offline the queue waits
 * and a WorkManager job sends it when the network is back, even if the app is closed.
 */
class Repository(private val context: Context) {
    private val db = LocalDb(context)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val syncLock = Mutex()

    private val _books = MutableStateFlow<List<Book>>(emptyList())
    val books: StateFlow<List<Book>> = _books.asStateFlow()

    private val _session = MutableStateFlow<Session?>(null)
    val session: StateFlow<Session?> = _session.asStateFlow()

    private val _status = MutableStateFlow(SyncStatus())
    val status: StateFlow<SyncStatus> = _status.asStateFlow()

    /** Short messages for the UI (snackbars): sync problems, import results… */
    private val _messages = MutableSharedFlow<String>(extraBufferCapacity = 8)
    val messages: SharedFlow<String> = _messages

    /** True when the server rejected the saved token (expired): the UI shows sign-in again. */
    private val _sessionExpired = MutableStateFlow(false)
    val sessionExpired: StateFlow<Boolean> = _sessionExpired.asStateFlow()

    init {
        // Read the saved sign-in synchronously (one tiny query) so the app opens straight to the library.
        val server = db.getMeta("server")
        val name = db.getMeta("name") ?: db.getMeta("username")
        val token = db.getMeta("token")
        if (server != null && name != null && token != null) _session.value = Session(server, name, token)
        scope.launch { reloadLocal() }
    }

    private fun api() = _session.value?.let { Api(it.server, it.token) }

    private fun reloadLocal() {
        _books.value = db.allBooks().sortedWith(bookOrder)
        _status.update {
            it.copy(pending = db.pendingCount(), lastSyncedAt = db.getMeta("last_sync")?.toLongOrNull())
        }
    }

    // ---------- account ----------

    /**
     * Sign-in happens in the browser: returns the page to open. The server gets only a hash of a secret that
     * stays here, and the code it sends back is worthless without that secret. Both are saved, because Android
     * may close the app while the browser is in front.
     */
    suspend fun beginSignIn(server: String): String = withContext(Dispatchers.IO) {
        val base = server.trim().trimEnd('/')
        require(base.startsWith("https://")) { "Enter the server address, starting with https://" }
        val verifier = base64Url(ByteArray(32).also { SecureRandom().nextBytes(it) })
        db.setMeta("signin_server", base)
        db.setMeta("signin_verifier", verifier)
        "$base/api/auth/hackclub?app=" + base64Url(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray()))
    }

    private fun base64Url(bytes: ByteArray) = Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)

    /** The browser came back with a code. Without a sign-in started here, there is no secret and it is ignored. */
    suspend fun finishSignIn(code: String) = withContext(Dispatchers.IO) {
        val base = db.getMeta("signin_server") ?: return@withContext
        val verifier = db.getMeta("signin_verifier") ?: return@withContext
        db.setMeta("signin_server", null)
        db.setMeta("signin_verifier", null)
        val res = Api(base, null).redeem(code, verifier)
        val token = res.token ?: throw IOException("Unexpected response from server")
        val user = res.user ?: throw IOException("Unexpected response from server")
        syncLock.withLock { // never in the middle of a sync, which could write the previous account's books back
            // Another server or account: start from an empty copy.
            if (db.getMeta("server") != base || db.getMeta("username") != user.username) db.clearAll()
            db.setMeta("server", base)
            db.setMeta("username", user.username)
            db.setMeta("name", user.name)
            db.setMeta("token", token)
            _session.value = Session(base, user.name, token)
            _sessionExpired.value = false
            reloadLocal()
        }
        sync()
    }

    /** Signing out removes the local copy and any unsent changes. */
    fun signOut() {
        scope.launch {
            WorkManager.getInstance(context).cancelUniqueWork(SyncWorker.NAME)
            val api = api()
            syncLock.withLock {
                db.clearAll()
                _session.value = null
                _sessionExpired.value = false
                reloadLocal()
            }
            runCatching { api?.logout() } // best effort: signing out must also work offline
        }
    }

    // ---------- local changes ----------

    fun createBook(input: BookInput) = change {
        db.transaction { tx ->
            val tempId = db.nextTempId(tx)
            db.upsertBook(input.toBook(tempId), tx)
            db.addOp(PendingOp.Kind.CREATE, tempId, input, tx)
        }
    }

    fun updateBook(id: Long, input: BookInput) = change {
        db.transaction { tx ->
            db.upsertBook(input.toBook(id), tx)
            when {
                // Not on the server yet: fold the edit into the pending create.
                id < 0 -> db.setOpPayload(PendingOp.Kind.CREATE, id, input, tx)
                // Already an unsent edit: replace it with the latest one.
                !db.setOpPayload(PendingOp.Kind.UPDATE, id, input, tx) -> db.addOp(PendingOp.Kind.UPDATE, id, input, tx)
            }
        }
    }

    fun deleteBook(id: Long) = change {
        db.transaction { tx ->
            db.deleteBook(id, tx)
            db.removeOps(id, tx) // drops a pending create (never reached the server) or pending edits
            if (id > 0) db.addOp(PendingOp.Kind.DELETE, id, null, tx)
        }
    }

    private fun change(block: () -> Unit) {
        scope.launch {
            block()
            reloadLocal()
            sync()
        }
    }

    /** Import needs the server (it validates and merges); afterwards the new books arrive by sync. */
    suspend fun importFiles(files: List<Pair<String, String>>) = withContext(Dispatchers.IO) {
        val api = api() ?: return@withContext
        var created = 0
        var updated = 0
        val problems = mutableListOf<String>()
        for ((name, text) in files) {
            try {
                val parsed = json.parseToJsonElement(text)
                val books: List<JsonElement> = when {
                    parsed is JsonArray -> parsed
                    parsed is JsonObject && "books" in parsed -> parsed.jsonObject.getValue("books").jsonArray
                    else -> listOf(parsed)
                }
                for (chunk in books.chunked(400)) {
                    val r = api.import(JsonObject(mapOf("books" to JsonArray(chunk))).toString())
                    created += r.created
                    updated += r.updated
                    if (r.errors.isNotEmpty()) problems += "$name: ${r.errors.size} skipped (${r.errors.first().message})"
                }
            } catch (e: ApiException) {
                problems += "$name: ${e.message}"
            } catch (e: IOException) {
                problems += "$name: ${if (e.cause != null) e.message else "no connection"}"
            } catch (e: Exception) {
                problems += "$name: not valid JSON"
            }
        }
        _messages.tryEmit(
            buildString {
                append("Imported: $created added, $updated updated")
                if (problems.isNotEmpty()) append(". ").append(problems.joinToString("; "))
            },
        )
        sync()
    }

    // ---------- sync ----------

    fun requestSync() {
        scope.launch { sync() }
    }

    /** Push the outbox, then pull changes. Returns true when everything is up to date. */
    suspend fun sync(): Boolean = syncLock.withLock {
        val api = api() ?: return false
        if (_sessionExpired.value) return false
        _status.update { it.copy(syncing = true) }
        try {
            push(api)
            pull(api)
            db.setMeta("last_sync", System.currentTimeMillis().toString())
            _status.update { it.copy(offline = false) }
            true
        } catch (e: ApiException) {
            if (e.status == 401) {
                _sessionExpired.value = true
                _messages.tryEmit("Your session expired. Sign in again to sync; local changes are kept.")
            } else {
                scheduleBackgroundSync()
                _messages.tryEmit("Sync failed: ${e.message}")
            }
            false
        } catch (e: IOException) {
            // Offline or server unreachable: keep the outbox and retry when the network is back.
            _status.update { it.copy(offline = true) }
            scheduleBackgroundSync()
            false
        } finally {
            reloadLocal()
            _status.update { it.copy(syncing = false) }
        }
    }

    private suspend fun push(api: Api) {
        for (op in db.pendingOps()) {
            try {
                when (op.kind) {
                    PendingOp.Kind.CREATE -> {
                        val book = api.createBook(op.payload!!)
                        db.transaction { tx ->
                            db.deleteBook(op.bookId, tx)
                            db.upsertBook(book, tx)
                        }
                    }
                    PendingOp.Kind.UPDATE -> db.upsertBook(api.updateBook(op.bookId, op.payload!!))
                    PendingOp.Kind.DELETE -> api.deleteBook(op.bookId)
                }
                db.removeOp(op.seq)
            } catch (e: ApiException) {
                if (e.status == 401 || e.status >= 500) throw e
                // The server refused this change (invalid, duplicate, book gone): drop it and say so.
                // Forgetting the revision makes the pull that follows a full one, which restores the server's
                // version of the book; a normal pull would skip it, because nothing changed on the server.
                db.removeOp(op.seq)
                db.setMeta("rev", null)
                if (op.kind == PendingOp.Kind.CREATE) db.deleteBook(op.bookId)
                val what = op.payload?.let { it.title ?: "${it.subject} (${it.exam})" } ?: "a deleted book"
                _messages.tryEmit("Couldn't save $what: ${e.message}")
            }
        }
    }

    private suspend fun pull(api: Api) {
        val since = db.getMeta("rev")?.toLongOrNull()
        val res = api.sync(since)
        val pendingIds = db.pendingOps().map { it.bookId }.toSet()
        db.applySync(res, pendingIds)
    }

    private fun scheduleBackgroundSync() {
        if (db.pendingCount() == 0) return
        val request = OneTimeWorkRequestBuilder<SyncWorker>()
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .build()
        WorkManager.getInstance(context).enqueueUniqueWork(SyncWorker.NAME, ExistingWorkPolicy.KEEP, request)
    }
}
