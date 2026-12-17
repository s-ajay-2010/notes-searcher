package app.notessearcher.ui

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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import app.notessearcher.BuildConfig
import app.notessearcher.data.ApiException
import app.notessearcher.data.Repository
import kotlinx.coroutines.launch
import java.io.IOException

@Composable
fun LoginScreen(repo: Repository, presetServer: String?, presetUser: String?, expired: Boolean) {
    var server by remember { mutableStateOf(presetServer ?: BuildConfig.DEFAULT_SERVER) }
    var username by remember { mutableStateOf(presetUser ?: "") }
    var password by remember { mutableStateOf("") }
    var showServer by remember { mutableStateOf(false) }
    var signupOpen by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    LaunchedEffect(server) { signupOpen = repo.signupOpen(server) }

    fun submit(register: Boolean) {
        busy = true
        error = null
        scope.launch {
            try {
                repo.signIn(server, username, password, register)
            } catch (e: ApiException) {
                error = e.message
            } catch (e: IOException) {
                error = "Can't reach the server. Check your connection."
            } catch (e: IllegalArgumentException) {
                error = e.message
            } finally {
                busy = false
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
                    when {
                        expired -> "Your session expired. Sign in again; changes made on this phone are kept."
                        signupOpen -> "No account exists on this server yet — the first sign-up becomes the only account."
                        else -> "Sign in with the account you use on the website."
                    },
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                OutlinedTextField(
                    value = username, onValueChange = { username = it }, label = { Text("Username") },
                    singleLine = true, modifier = Modifier.fillMaxWidth(),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next),
                )
                OutlinedTextField(
                    value = password, onValueChange = { password = it }, label = { Text("Password") },
                    singleLine = true, visualTransformation = PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Done),
                    modifier = Modifier.fillMaxWidth(),
                )
                if (showServer) {
                    OutlinedTextField(
                        value = server, onValueChange = { server = it }, label = { Text("Server") },
                        singleLine = true, modifier = Modifier.fillMaxWidth(),
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
                    )
                }
                error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                Button(
                    onClick = { submit(register = false) },
                    enabled = !busy && username.isNotBlank() && password.isNotEmpty(),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    if (busy) CircularProgressIndicator(Modifier.padding(2.dp), strokeWidth = 2.dp) else Text("Sign in")
                }
                if (signupOpen) {
                    TextButton(
                        onClick = { submit(register = true) },
                        enabled = !busy && username.isNotBlank() && password.length >= 8,
                        modifier = Modifier.fillMaxWidth(),
                    ) { Text("Create the account instead (password: 8+ characters)") }
                }
                TextButton(onClick = { showServer = !showServer }, modifier = Modifier.align(Alignment.CenterHorizontally)) {
                    Text(if (showServer) "Hide server" else "Server: ${server.removePrefix("https://")}")
                }
            }
        }
    }
}
