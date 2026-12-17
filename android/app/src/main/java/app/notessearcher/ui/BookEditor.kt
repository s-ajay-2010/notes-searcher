package app.notessearcher.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenuAnchorType
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import app.notessearcher.data.Book
import app.notessearcher.data.BookInput
import app.notessearcher.data.Exams
import app.notessearcher.data.customTitle

private val NUMBERING = Regex("^\\s*(\\d+[.)]|[-•*])\\s*")

/** Full-screen form to add or edit a book. Chapters are one per line; "1." / "-" prefixes are stripped. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BookEditor(book: Book?, defaults: Filter, subjects: List<String>, onDismiss: () -> Unit, onSave: (BookInput) -> Unit) {
    var exam by remember { mutableStateOf(book?.exam ?: defaults.exam ?: "JEE Advanced") }
    var subject by remember { mutableStateOf(book?.subject ?: defaults.subject ?: "") }
    var grade by remember { mutableStateOf(book?.grade ?: "XI") }
    var volume by remember { mutableStateOf(book?.volume ?: "") }
    var publisher by remember { mutableStateOf(book?.publisher ?: "") }
    var title by remember { mutableStateOf(book?.customTitle() ?: "") }
    var chapters by remember { mutableStateOf(book?.chapters?.joinToString("\n") { it.title } ?: "") }
    var examMenu by remember { mutableStateOf(false) }
    var subjectMenu by remember { mutableStateOf(false) }

    val chapterList = chapters.lines().map { it.replace(NUMBERING, "").trim() }.filter { it.isNotEmpty() }

    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Scaffold(
            topBar = {
                TopAppBar(
                    title = { Text(if (book == null) "Add book" else "Edit book") },
                    navigationIcon = { IconButton(onClick = onDismiss) { Icon(Icons.Default.Close, "Cancel") } },
                    actions = {
                        TextButton(
                            enabled = subject.isNotBlank(),
                            onClick = {
                                onSave(
                                    BookInput(
                                        exam = exam,
                                        subject = subject.trim(),
                                        grade = grade.trim(),
                                        volume = volume.trim(),
                                        title = title.trim().ifEmpty { null },
                                        publisher = publisher.trim(),
                                        chapters = chapterList,
                                    ),
                                )
                            },
                        ) { Text("Save") }
                    },
                )
            },
        ) { padding ->
            Column(
                Modifier
                    .padding(padding)
                    .fillMaxSize()
                    .imePadding()
                    .verticalScroll(rememberScrollState())
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                ExposedDropdownMenuBox(expanded = examMenu, onExpandedChange = { examMenu = it }) {
                    OutlinedTextField(
                        value = exam, onValueChange = {}, readOnly = true, label = { Text("Exam") },
                        modifier = Modifier.fillMaxWidth().menuAnchor(ExposedDropdownMenuAnchorType.PrimaryNotEditable),
                    )
                    DropdownMenu(expanded = examMenu, onDismissRequest = { examMenu = false }) {
                        Exams.ALL.forEach { e -> DropdownMenuItem(text = { Text(e) }, onClick = { exam = e; examMenu = false }) }
                    }
                }
                val suggestions = subjects.filter { it.contains(subject, ignoreCase = true) && !it.equals(subject, ignoreCase = true) }
                ExposedDropdownMenuBox(expanded = subjectMenu && suggestions.isNotEmpty(), onExpandedChange = { subjectMenu = it }) {
                    OutlinedTextField(
                        value = subject, onValueChange = { subject = it; subjectMenu = true }, label = { Text("Subject") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth().menuAnchor(ExposedDropdownMenuAnchorType.PrimaryEditable),
                    )
                    DropdownMenu(expanded = subjectMenu && suggestions.isNotEmpty(), onDismissRequest = { subjectMenu = false }) {
                        suggestions.forEach { s -> DropdownMenuItem(text = { Text(s) }, onClick = { subject = s; subjectMenu = false }) }
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    OutlinedTextField(grade, { grade = it }, label = { Text("Class / grade") }, singleLine = true, modifier = Modifier.weight(1f))
                    OutlinedTextField(volume, { volume = it }, label = { Text("Volume") }, singleLine = true, modifier = Modifier.weight(1f))
                }
                OutlinedTextField(publisher, { publisher = it }, label = { Text("Publisher") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(
                    title, { title = it }, label = { Text("Title (optional)") }, singleLine = true, modifier = Modifier.fillMaxWidth(),
                    supportingText = { Text("Left empty, it's made from the fields above") },
                )
                OutlinedTextField(
                    chapters, { chapters = it },
                    label = { Text("Chapters, one per line") },
                    supportingText = { Text("${chapterList.size} chapter${if (chapterList.size == 1) "" else "s"}") },
                    modifier = Modifier.fillMaxWidth().heightIn(min = 200.dp),
                )
                Text(
                    "Saved on this phone right away and uploaded when online.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}
