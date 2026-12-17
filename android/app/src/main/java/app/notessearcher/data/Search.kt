package app.notessearcher.data

/** One book in the results: the chapters whose titles matched, or none when only the book itself matched. */
data class SearchHit(val book: Book, val matches: List<Chapter>, val bookOnly: Boolean)

data class SearchResult(val hits: List<SearchHit>, val fuzzy: Boolean)

private val WORD = Regex("[\\p{L}\\p{N}]+")

fun tokenize(text: String): List<String> = WORD.findAll(text.lowercase()).map { it.value }.toList()

/**
 * Runs entirely on the device, like the server's search:
 *  1. every query word must start a word somewhere in the chapter title or its book's title, subject,
 *     exam or publisher ("thermo physics" → Thermodynamics in a Physics book);
 *  2. if nothing matches, a typo-tolerant pass ("elipse" → Ellipse).
 */
fun search(books: List<Book>, query: String, exam: String?, subject: String?): SearchResult {
    val tokens = tokenize(query).take(12)
    if (tokens.isEmpty()) return SearchResult(emptyList(), false)
    val scoped = books.filter { (exam == null || it.exam == exam) && (subject == null || it.subject.equals(subject, true)) }

    val exact = run(scoped, tokens) { t, words -> words.any { it.startsWith(t) } }
    if (exact.isNotEmpty()) return SearchResult(exact, false)
    val fuzzy = run(scoped, tokens) { t, words -> words.any { fuzzyMatch(t, it) } }
    return SearchResult(fuzzy, fuzzy.isNotEmpty())
}

private fun run(books: List<Book>, tokens: List<String>, matches: (String, List<String>) -> Boolean): List<SearchHit> {
    data class Scored(val hit: SearchHit, val score: Int)
    val out = mutableListOf<Scored>()
    for (book in books) {
        val bookWords = tokenize("${book.title} ${book.subject} ${book.exam} ${book.publisher}")
        var bookMatchesAll = true
        var bestChapterScore = 0
        val chapterHits = mutableListOf<Chapter>()
        for (ch in book.chapters) {
            val titleWords = tokenize(ch.title)
            // every word must match somewhere; at least one must match the chapter title itself
            if (tokens.all { matches(it, titleWords) || matches(it, bookWords) } && tokens.any { matches(it, titleWords) }) {
                chapterHits += ch
                val s = tokens.count { matches(it, titleWords) } * 10 + if (titleWords.joinToString(" ") == tokens.joinToString(" ")) 50 else 0
                if (s > bestChapterScore) bestChapterScore = s
            }
        }
        if (chapterHits.isEmpty()) bookMatchesAll = tokens.all { matches(it, bookWords) }
        when {
            chapterHits.isNotEmpty() -> out += Scored(SearchHit(book, chapterHits, false), 100 + bestChapterScore)
            bookMatchesAll -> out += Scored(SearchHit(book, emptyList(), true), 0)
        }
    }
    return out.sortedWith(compareByDescending<Scored> { it.score }.thenBy(bookOrder) { it.hit.book }).map { it.hit }
}

private fun fuzzyMatch(t: String, word: String): Boolean {
    val budget = when {
        t.length <= 3 -> 0
        t.length <= 6 -> 1
        else -> 2
    }
    if (word.startsWith(t)) return true
    if (budget == 0) return false
    return editDistance(t, word) <= budget || (word.length > t.length && editDistance(t, word.take(t.length)) <= budget)
}

private fun editDistance(a: String, b: String): Int {
    val dp = IntArray(b.length + 1) { it }
    for (i in 1..a.length) {
        var prev = dp[0]
        dp[0] = i
        for (j in 1..b.length) {
            val tmp = dp[j]
            dp[j] = minOf(dp[j] + 1, dp[j - 1] + 1, prev + if (a[i - 1] == b[j - 1]) 0 else 1)
            prev = tmp
        }
    }
    return dp[b.length]
}
