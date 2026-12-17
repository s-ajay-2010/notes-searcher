package app.notessearcher.ui

import android.os.Build
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.dynamicDarkColorScheme
import androidx.compose.material3.dynamicLightColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext

private val Light = lightColorScheme(primary = Color(0xFF2F5BEA), secondary = Color(0xFF5A6478))
private val Dark = darkColorScheme(primary = Color(0xFF9DB4FF), secondary = Color(0xFFB9C3D6))

/** Material You colours on Android 12+, the web app's blue elsewhere. */
@Composable
fun NotesTheme(content: @Composable () -> Unit) {
    val dark = isSystemInDarkTheme()
    val ctx = LocalContext.current
    val scheme = when {
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.S -> if (dark) dynamicDarkColorScheme(ctx) else dynamicLightColorScheme(ctx)
        dark -> Dark
        else -> Light
    }
    MaterialTheme(colorScheme = scheme, content = content)
}

/** Accent colour per exam, matching the web app's tags. */
fun examColor(exam: String, dark: Boolean): Color = when (exam) {
    "CBSE" -> if (dark) Color(0xFF4CC99A) else Color(0xFF0F8A5F)
    "JEE Main" -> if (dark) Color(0xFFF0A050) else Color(0xFFB35A00)
    "JEE Advanced" -> if (dark) Color(0xFFB894FF) else Color(0xFF7A3FD1)
    "JEE PYQs" -> if (dark) Color(0xFFFF8DB3) else Color(0xFFB8325F)
    else -> Color.Gray
}
