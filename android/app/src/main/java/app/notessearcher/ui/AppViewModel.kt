package app.notessearcher.ui

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import app.notessearcher.NotesApp
import app.notessearcher.data.Book
import app.notessearcher.data.BookInput
import app.notessearcher.data.SearchResult
import app.notessearcher.data.search
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn

data class Filter(val exam: String? = null, val subject: String? = null)

class AppViewModel(app: Application) : AndroidViewModel(app) {
    val repo = (app as NotesApp).repository

    val books = repo.books
    val session = repo.session
    val status = repo.status
    val sessionExpired = repo.sessionExpired
    val messages = repo.messages

    val query = MutableStateFlow("")
    val filter = MutableStateFlow(Filter())

    /** Search runs on the local copy only: no network round trip per keystroke. */
    val results: StateFlow<SearchResult?> = combine(books, query, filter) { b, q, f ->
        if (q.isBlank()) null else search(b, q, f.exam, f.subject)
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), null)

    fun create(input: BookInput) = repo.createBook(input)
    fun update(book: Book, input: BookInput) = repo.updateBook(book.id, input)
    fun delete(book: Book) = repo.deleteBook(book.id)
    fun sync() = repo.requestSync()
    fun signOut() = repo.signOut()
}
