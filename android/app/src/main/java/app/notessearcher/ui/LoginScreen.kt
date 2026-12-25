package app.notessearcher.ui

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import app.notessearcher.BuildConfig
import kotlinx.coroutines.launch

/** Signing in happens in the browser with Hack Club; [busy] and [error] are about the return from it. */
@Composable
fun LoginScreen(presetServer: String?, expired: Boolean, busy: Boolean, error: String?, begin: suspend (String) -> String) {
    var server by remember { mutableStateOf(presetServer ?: BuildConfig.DEFAULT_SERVER) }
    var showServer by remember { mutableStateOf(false) }
    var startError by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current

    fun signIn() {
        startError = null
        scope.launch {
            try {
                context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(begin(server))))
            } catch (e: IllegalArgumentException) {
                startError = e.message
            } catch (e: ActivityNotFoundException) {
                startError = "No browser found to sign in with."
            }
        }
    }

    Surface(Modifier.fillMaxSize()) {
        Column(
            Modifier
                .fillMaxSize()
                .imePadding()
                .verticalScroll(rememberScrollState())
                .padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
        ) {
            Column(Modifier.widthIn(max = 420.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("Notes Searcher", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
                Text(
                    if (expired) "Your session ended. Sign in again with the same account and changes made on this phone are kept."
                    else "Sign in with Hack Club. Your browser opens, then brings you back here.",
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                if (showServer) {
                    OutlinedTextField(
                        value = server, onValueChange = { server = it }, label = { Text("Server") },
                        singleLine = true, modifier = Modifier.fillMaxWidth(),
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
                    )
                }
                (startError ?: error)?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                Button(onClick = ::signIn, enabled = !busy, modifier = Modifier.fillMaxWidth()) {
                    if (busy) CircularProgressIndicator(Modifier.padding(2.dp), strokeWidth = 2.dp) else Text("Sign in with Hack Club")
                }
                TextButton(onClick = { showServer = !showServer }, modifier = Modifier.align(Alignment.CenterHorizontally)) {
                    Text(if (showServer) "Hide server" else "Server: ${server.removePrefix("https://")}")
                }
            }
        }
    }
}
