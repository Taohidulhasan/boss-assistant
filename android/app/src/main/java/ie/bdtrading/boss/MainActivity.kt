package ie.bdtrading.boss

import android.Manifest
import android.content.Intent
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import ie.bdtrading.boss.ui.BossTheme
import ie.bdtrading.boss.ui.CallsScreen
import ie.bdtrading.boss.ui.HomeScreen
import ie.bdtrading.boss.ui.PaymentsScreen
import ie.bdtrading.boss.ui.RemindersScreen
import ie.bdtrading.boss.ui.RequestsScreen
import ie.bdtrading.boss.ui.SettingsScreen
import ie.bdtrading.boss.ui.SetupScreen
import ie.bdtrading.boss.ui.TodosScreen
import ie.bdtrading.boss.ui.VoiceScreen

/** Simple back-stack navigation between the tile screens. */
object Nav {
    val stack = mutableStateListOf("home")
    val loggedIn = mutableStateOf(false)
    fun go(screen: String) { if (stack.lastOrNull() != screen) stack.add(screen) }
    fun back() { if (stack.size > 1) stack.removeAt(stack.lastIndex) }
    fun home() { stack.clear(); stack.add("home") }
}

class MainActivity : ComponentActivity() {
    private val askNotify = registerForActivityResult(ActivityResultContracts.RequestPermission()) { }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Nav.loggedIn.value = Store.loggedIn
        if (Build.VERSION.SDK_INT >= 33 && !Notify.allowed(this)) askNotify.launch(Manifest.permission.POST_NOTIFICATIONS)
        openFromIntent(intent)
        setContent { BossTheme { App() } }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        openFromIntent(intent)
    }

    private fun openFromIntent(i: Intent?) {
        val s = i?.getStringExtra(Notify.EXTRA_SCREEN) ?: return
        Nav.home(); Nav.go(s)
    }
}

@Composable
fun App() {
    if (!Nav.loggedIn.value) {
        SetupScreen(onDone = { Nav.loggedIn.value = true; Nav.home() })
        return
    }
    BackHandler(enabled = Nav.stack.size > 1) { Nav.back() }
    val back: () -> Unit = { Nav.back() }
    when (Nav.stack.lastOrNull() ?: "home") {
        "voice" -> VoiceScreen(back)
        "whatsapp" -> RequestsScreen("whatsapp", back)
        "email" -> RequestsScreen("email", back)
        "payments" -> PaymentsScreen(back)
        "calls" -> CallsScreen(back)
        "reminders" -> RemindersScreen(back)
        "todos" -> TodosScreen(back)
        "settings" -> SettingsScreen(back, onLogout = { Store.logout(); Nav.loggedIn.value = false })
        else -> HomeScreen()
    }
}
