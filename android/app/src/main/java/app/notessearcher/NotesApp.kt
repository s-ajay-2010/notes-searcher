package app.notessearcher

import android.app.Application
import app.notessearcher.data.Repository

class NotesApp : Application() {
    val repository by lazy { Repository(this) }
}
