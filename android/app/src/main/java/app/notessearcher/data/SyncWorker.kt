package app.notessearcher.data

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import app.notessearcher.NotesApp

/** Sends queued changes once the device is back online, even if the app was closed meanwhile. */
class SyncWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val repo = (applicationContext as NotesApp).repository
        return when {
            repo.sync() -> Result.success()
            // Needs the user to sign in again; the queue is sent on the next sync after that.
            repo.sessionExpired.value -> Result.failure()
            runAttemptCount < 10 -> Result.retry()
            else -> Result.failure()
        }
    }

    companion object {
        const val NAME = "notes-sync"
    }
}
