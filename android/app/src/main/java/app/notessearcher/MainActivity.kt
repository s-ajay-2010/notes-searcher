package app.notessearcher

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.runtime.getValue
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.notessearcher.ui.AppViewModel
import app.notessearcher.ui.LibraryScreen
import app.notessearcher.ui.LoginScreen
import app.notessearcher.ui.NotesTheme

class MainActivity : ComponentActivity() {
    private val vm: AppViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (savedInstanceState == null) handleSignIn(intent)
        setContent {
            NotesTheme {
                val session by vm.session.collectAsStateWithLifecycle()
                val expired by vm.sessionExpired.collectAsStateWithLifecycle()
                // Each time the app comes to the foreground: one cheap "what changed since rev N?" request.
                LifecycleEventEffect(Lifecycle.Event.ON_START) { vm.sync() }
                val s = session
                if (s == null || expired) {
                    val busy by vm.signingIn.collectAsStateWithLifecycle()
                    val error by vm.signInError.collectAsStateWithLifecycle()
                    LoginScreen(s?.server, expired, busy, error, vm::beginSignIn)
                } else {
                    LibraryScreen(vm)
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleSignIn(intent)
    }

    /** The browser returning from Hack Club: notessearcher://signin?code=… */
    private fun handleSignIn(intent: Intent) {
        val uri = intent.data ?: return
        if (uri.scheme == "notessearcher" && uri.host == "signin") uri.getQueryParameter("code")?.let(vm::finishSignIn)
    }
}
