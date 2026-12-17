package app.notessearcher.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** Same shapes as the web API (shared/model.ts on the server). */
@Serializable
data class Chapter(val id: Long = 0, val position: Int = 0, val title: String)

@Serializable
data class Book(
    val id: Long,
    val exam: String,
    val subject: String,
    val grade: String = "",
    val volume: String = "",
    val title: String,
    val publisher: String = "",
    val chapters: List<Chapter> = emptyList(),
    val updatedAt: String = "",
)

/** What we send to create or update a book. A null title lets the server generate one. */
@Serializable
data class BookInput(
    val exam: String,
    val subject: String,
    val grade: String = "",
    val volume: String = "",
    val title: String? = null,
    val publisher: String = "",
    val chapters: List<String> = emptyList(),
)

@Serializable
data class User(val id: Long, val username: String)

@Serializable
data class AuthResponse(val user: User? = null, val token: String? = null)

@Serializable
data class MeResponse(val user: User? = null, val signupOpen: Boolean = false, val persistent: Boolean = true)

@Serializable
data class SyncResponse(val rev: Long, val full: Boolean, val books: List<Book>, val deleted: List<Long> = emptyList())

@Serializable
data class ImportError(val index: Int, val message: String)

@Serializable
data class ImportResult(val created: Int, val updated: Int, val errors: List<ImportError> = emptyList())

@Serializable
data class ErrorBody(val error: String? = null)

val json = Json {
    ignoreUnknownKeys = true
    explicitNulls = false
    encodeDefaults = true
}

object Exams {
    val ALL = listOf("CBSE", "JEE Main", "JEE Advanced", "JEE PYQs")

    /** CBSE stands alone; JEE has Main, Advanced and PYQs. */
    val GROUPS = listOf("CBSE" to listOf("CBSE"), "JEE" to listOf("JEE Main", "JEE Advanced", "JEE PYQs"))

    fun short(exam: String) = exam.removePrefix("JEE ")
}

fun defaultTitle(subject: String, exam: String, grade: String, volume: String): String =
    listOf(subject, "·", exam, grade, if (volume.isNotBlank()) "Vol $volume" else "")
        .filter { it.isNotBlank() }
        .joinToString(" ")

fun BookInput.toBook(id: Long): Book = Book(
    id = id,
    exam = exam,
    subject = subject,
    grade = grade,
    volume = volume,
    title = title?.takeIf { it.isNotBlank() } ?: defaultTitle(subject, exam, grade, volume),
    publisher = publisher,
    chapters = chapters.mapIndexed { i, t -> Chapter(id = 0, position = i + 1, title = t) },
)

/** The title the user typed, or "" when it is the generated one (so edits keep it generated). */
fun Book.customTitle(): String = if (title == defaultTitle(subject, exam, grade, volume)) "" else title

/** "Volume II" inside its subject section when the title is the generated one. */
fun Book.shortTitle(): String =
    if (customTitle().isEmpty() && volume.isNotBlank()) "Volume $volume" else title

fun Book.meta(): String =
    listOf(exam, grade.takeIf { it.isNotBlank() }?.let { "Class $it" }, volume.takeIf { it.isNotBlank() }?.let { "Vol $it" }, publisher)
        .filter { !it.isNullOrBlank() }
        .joinToString(" · ")

/** Volumes sort as roman or arabic numerals, so Vol II comes before Vol X. */
fun volumeOrder(v: String): Int {
    val s = v.trim().uppercase()
    s.toIntOrNull()?.let { return it }
    val map = mapOf('I' to 1, 'V' to 5, 'X' to 10, 'L' to 50, 'C' to 100)
    if (s.isEmpty() || s.any { it !in map }) return 1_000_000
    var total = 0
    for (i in s.indices) {
        val cur = map.getValue(s[i])
        val next = if (i + 1 < s.length) map.getValue(s[i + 1]) else 0
        total += if (cur < next) -cur else cur
    }
    return total
}

val bookOrder: Comparator<Book> = compareBy<Book>(
    { Exams.ALL.indexOf(it.exam).let { i -> if (i < 0) 99 else i } },
    { it.subject.lowercase() },
    { it.grade },
    { volumeOrder(it.volume) },
    { it.title.lowercase() },
)
