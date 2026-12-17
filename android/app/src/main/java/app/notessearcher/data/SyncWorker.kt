package app.notessearcher.data

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import app.notessearcher.NotesApp

/** Sends queued changes once the device is back online, even if the app was closed meanwhile. */
class SyncWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val repo = (applicationContext as NotesApp).repository
        return if (repo.sync()) Result.success() else if (runAttemptCount < 10) Result.retry() else Result.failure()
    }

    companion object {
        const val NAME = "notes-sync"
    }
}
