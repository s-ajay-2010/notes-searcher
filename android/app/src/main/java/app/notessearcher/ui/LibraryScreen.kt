package app.notessearcher.ui

import android.net.Uri
import android.provider.OpenableColumns
import android.text.format.DateUtils
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ExitToApp
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Clear
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.notessearcher.data.Book
import app.notessearcher.data.Exams
import app.notessearcher.data.SearchHit
import app.notessearcher.data.meta
import app.notessearcher.data.shortTitle
import app.notessearcher.data.tokenize
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LibraryScreen(vm: AppViewModel) {
    val books by vm.books.collectAsStateWithLifecycle()
    val status by vm.status.collectAsStateWithLifecycle()
    val session by vm.session.collectAsStateWithLifecycle()
    val query by vm.query.collectAsStateWithLifecycle()
    val filter by vm.filter.collectAsStateWithLifecycle()
    val results by vm.results.collectAsStateWithLifecycle()

    val snackbar = remember { SnackbarHostState() }
    var editing by remember { mutableStateOf<Book?>(null) }
    var adding by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf<Book?>(null) }
    var menuOpen by remember { mutableStateOf(false) }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val focus = LocalFocusManager.current

    LaunchedEffect(Unit) { vm.messages.collect { snackbar.showSnackbar(it) } }

    val importLauncher = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris: List<Uri> ->
        if (uris.isEmpty()) return@rememberLauncherForActivityResult
        scope.launch {
            val files = uris.mapNotNull { uri ->
                val name = context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
                    ?.use { c -> if (c.moveToFirst()) c.getString(0) else null } ?: "file"
                context.contentResolver.openInputStream(uri)?.use { name to it.readBytes().decodeToString() }
            }
            vm.repo.importFiles(files)
        }
    }

    val visible = books.filter { (filter.exam == null || it.exam == filter.exam) && (filter.subject == null || it.subject == filter.subject) }

    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    TextField(
                        value = query,
                        onValueChange = { vm.query.value = it },
                        placeholder = { Text("Search chapters, books…") },
                        leadingIcon = { Icon(Icons.Default.Search, null) },
                        trailingIcon = {
                            if (query.isNotEmpty()) IconButton(onClick = { vm.query.value = "" }) { Icon(Icons.Default.Clear, "Clear search") }
                        },
                        singleLine = true,
                        shape = RoundedCornerShape(28.dp),
                        colors = TextFieldDefaults.colors(
                            focusedIndicatorColor = Color.Transparent,
                            unfocusedIndicatorColor = Color.Transparent,
                        ),
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                        keyboardActions = KeyboardActions(onSearch = { focus.clearFocus() }),
                        modifier = Modifier.fillMaxWidth().padding(end = 4.dp),
                    )
                },
                actions = {
                    IconButton(onClick = { vm.sync() }, enabled = !status.syncing) { Icon(Icons.Default.Refresh, "Sync now") }
                    IconButton(onClick = { menuOpen = true }) { Icon(Icons.Default.MoreVert, "More") }
                    DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                        DropdownMenuItem(
                            text = { Text("Import JSON files") },
                            onClick = { menuOpen = false; importLauncher.launch(arrayOf("application/json", "text/plain", "application/octet-stream")) },
                        )
                        DropdownMenuItem(
                            text = { Text("Sign out ${session?.username ?: ""}") },
                            leadingIcon = { Icon(Icons.AutoMirrored.Filled.ExitToApp, null) },
                            onClick = { menuOpen = false; vm.signOut() },
                        )
                    }
                },
            )
        },
        floatingActionButton = {
            FloatingActionButton(onClick = { adding = true }) { Icon(Icons.Default.Add, "Add book") }
        },
        snackbarHost = { SnackbarHost(snackbar) },
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            StatusLine(status.syncing, status.pending, status.offline, status.lastSyncedAt)
            FilterChips(books, filter) { vm.filter.value = it }
            PullToRefreshBox(isRefreshing = status.syncing, onRefresh = { vm.sync() }, modifier = Modifier.fillMaxSize()) {
                val r = results
                LazyColumn(contentPadding = PaddingValues(16.dp, 8.dp, 16.dp, 96.dp), verticalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxSize()) {
                    when {
                        r != null && r.hits.isEmpty() -> item { Empty("Nothing found for “${query.trim()}”") }
                        r != null -> {
                            item {
                                val n = r.hits.sumOf { it.matches.size }
                                Text(
                                    (if (r.fuzzy) "Closest matches · " else "") +
                                        if (n > 0) "$n chapter${if (n == 1) "" else "s"} in ${r.hits.count { !it.bookOnly }} book(s)" else "${r.hits.size} book(s)",
                                    style = MaterialTheme.typography.labelLarge,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                            items(r.hits, key = { it.book.id }) { ResultCard(it, query) }
                        }
                        visible.isEmpty() -> item { Empty(if (books.isEmpty() && status.syncing) "Downloading your books…" else "No books here yet. Tap + to add one.") }
                        else -> libraryItems(visible, onEdit = { editing = it }, onDelete = { deleting = it })
                    }
                }
            }
        }
    }

    if (adding) BookEditor(null, filter, books.map { it.subject }.distinct().sorted(), onDismiss = { adding = false }) { vm.create(it); adding = false }
    editing?.let { b -> BookEditor(b, filter, books.map { it.subject }.distinct().sorted(), onDismiss = { editing = null }) { vm.update(b, it); editing = null } }
    deleting?.let { b ->
        AlertDialog(
            onDismissRequest = { deleting = null },
            title = { Text("Delete book?") },
            text = { Text("“${b.title}” and its ${b.chapters.size} chapters will be deleted everywhere.") },
            confirmButton = { TextButton(onClick = { vm.delete(b); deleting = null }) { Text("Delete", color = MaterialTheme.colorScheme.error) } },
            dismissButton = { TextButton(onClick = { deleting = null }) { Text("Cancel") } },
        )
    }
}

@Composable
private fun StatusLine(syncing: Boolean, pending: Int, offline: Boolean, lastSyncedAt: Long?) {
    val text = buildString {
        append(
            when {
                syncing -> "Syncing…"
                offline -> "Offline — showing saved copy"
                lastSyncedAt != null -> "Synced " + DateUtils.getRelativeTimeSpanString(lastSyncedAt, System.currentTimeMillis(), DateUtils.MINUTE_IN_MILLIS)
                else -> "Not synced yet"
            },
        )
        if (pending > 0) append(" · $pending change${if (pending == 1) "" else "s"} waiting to upload")
    }
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
        if (offline) {
            Icon(Icons.Default.Warning, null, Modifier.size(14.dp), tint = MaterialTheme.colorScheme.error)
            Spacer(Modifier.width(6.dp))
        }
        Text(text, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun FilterChips(books: List<Book>, filter: Filter, onChange: (Filter) -> Unit) {
    val exams = Exams.ALL.filter { e -> books.any { it.exam == e } || filter.exam == e }
    LazyRow(contentPadding = PaddingValues(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        item { FilterChip(selected = filter.exam == null, onClick = { onChange(Filter()) }, label = { Text("All ${books.size}") }) }
        items(exams) { e ->
            FilterChip(
                selected = filter.exam == e,
                onClick = { onChange(if (filter.exam == e) Filter() else Filter(exam = e)) },
                label = { Text("$e ${books.count { it.exam == e }}") },
            )
        }
    }
    if (filter.exam != null) {
        val subjects = books.filter { it.exam == filter.exam }.map { it.subject }.distinct().sorted()
        LazyRow(contentPadding = PaddingValues(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            items(subjects) { s ->
                FilterChip(
                    selected = filter.subject == s,
                    onClick = { onChange(filter.copy(subject = if (filter.subject == s) null else s)) },
                    label = { Text(s) },
                )
            }
        }
    }
}

/** CBSE / JEE (Main, Advanced, PYQs) → subject → books. */
private fun androidx.compose.foundation.lazy.LazyListScope.libraryItems(
    books: List<Book>,
    onEdit: (Book) -> Unit,
    onDelete: (Book) -> Unit,
) {
    for ((group, exams) in Exams.GROUPS) {
        for (exam in exams) {
            val inExam = books.filter { it.exam == exam }
            if (inExam.isEmpty()) continue
            item(key = "exam-$exam") {
                Text(
                    if (exams.size > 1) "$group · ${Exams.short(exam)}" else exam,
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.padding(top = 12.dp),
                )
            }
            for ((subject, list) in inExam.groupBy { it.subject }.toSortedMap(String.CASE_INSENSITIVE_ORDER)) {
                item(key = "subject-$exam-$subject") {
                    Text(
                        "$subject  ·  ${list.size} book${if (list.size == 1) "" else "s"}",
                        style = MaterialTheme.typography.titleSmall,
                        color = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.padding(top = 4.dp),
                    )
                }
                items(list, key = { it.id }) { BookCard(it, onEdit, onDelete) }
            }
        }
    }
}

private const val PREVIEW = 6

@Composable
private fun BookCard(book: Book, onEdit: (Book) -> Unit, onDelete: (Book) -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    var menu by remember { mutableStateOf(false) }
    Card(Modifier.fillMaxWidth().clickable { expanded = !expanded }) {
        Column(Modifier.padding(start = 16.dp, top = 8.dp, end = 4.dp, bottom = 12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f).padding(top = 4.dp)) {
                    Text(book.shortTitle(), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                    Text(book.meta(), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    if (book.id < 0) Text("Not uploaded yet", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.tertiary)
                }
                Column {
                    IconButton(onClick = { menu = true }) { Icon(Icons.Default.MoreVert, "Book options") }
                    DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                        DropdownMenuItem(text = { Text("Edit") }, leadingIcon = { Icon(Icons.Default.Edit, null) }, onClick = { menu = false; onEdit(book) })
                        DropdownMenuItem(text = { Text("Delete") }, leadingIcon = { Icon(Icons.Default.Delete, null) }, onClick = { menu = false; onDelete(book) })
                    }
                }
            }
            val shown = if (expanded) book.chapters else book.chapters.take(PREVIEW)
            if (book.chapters.isEmpty()) {
                Text("No chapters listed", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            shown.forEach { ch ->
                Row(Modifier.padding(top = 3.dp, end = 12.dp)) {
                    Text("${ch.position}.", Modifier.width(26.dp), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Text(ch.title, style = MaterialTheme.typography.bodyMedium)
                }
            }
            if (book.chapters.size > PREVIEW) {
                Text(
                    if (expanded) "Show fewer" else "Show all ${book.chapters.size} chapters",
                    style = MaterialTheme.typography.labelLarge,
                    color = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.padding(top = 6.dp),
                )
            }
        }
    }
}

@Composable
private fun ResultCard(hit: SearchHit, query: String) {
    val dark = isSystemInDarkTheme()
    val b = hit.book
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Tag(b.exam, examColor(b.exam, dark))
                Tag(b.subject, MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Text(highlight(b.title, query), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
            Text(b.meta(), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            if (hit.bookOnly) {
                Text(
                    "Whole book matches · ${b.chapters.joinToString(", ") { it.title }}",
                    style = MaterialTheme.typography.bodySmall,
                    maxLines = 3,
                    overflow = TextOverflow.Ellipsis,
                )
            } else {
                hit.matches.forEach { ch ->
                    Surface(color = MaterialTheme.colorScheme.surfaceVariant, shape = RoundedCornerShape(8.dp), modifier = Modifier.fillMaxWidth()) {
                        Row(Modifier.padding(horizontal = 10.dp, vertical = 6.dp)) {
                            Text("Ch ${ch.position}  ", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            Text(highlight(ch.title, query), style = MaterialTheme.typography.bodyMedium)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun Tag(text: String, color: Color) {
    Surface(shape = RoundedCornerShape(50), color = color.copy(alpha = 0.12f)) {
        Text(text, color = color, style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp))
    }
}

@Composable
private fun Empty(text: String) {
    Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.fillMaxWidth().padding(top = 48.dp), style = MaterialTheme.typography.bodyLarge)
}

/** Bold + tint every word start that a query word matches. */
@Composable
private fun highlight(text: String, query: String): AnnotatedString {
    val words = tokenize(query)
    val style = SpanStyle(background = MaterialTheme.colorScheme.tertiaryContainer, fontWeight = FontWeight.SemiBold)
    return buildAnnotatedString {
        append(text)
        if (words.isEmpty()) return@buildAnnotatedString
        Regex("[\\p{L}\\p{N}]+").findAll(text).forEach { m ->
            val w = m.value.lowercase()
            val q = words.filter { w.startsWith(it) }.maxByOrNull { it.length } ?: return@forEach
            addStyle(style, m.range.first, m.range.first + q.length)
        }
    }
}
