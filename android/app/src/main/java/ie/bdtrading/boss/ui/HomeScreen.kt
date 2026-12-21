package ie.bdtrading.boss.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Alarm
import androidx.compose.material.icons.filled.Call
import androidx.compose.material.icons.filled.Chat
import androidx.compose.material.icons.filled.Euro
import androidx.compose.material.icons.filled.Mail
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.TaskAlt
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ie.bdtrading.boss.Api
import ie.bdtrading.boss.Nav
import ie.bdtrading.boss.int
import ie.bdtrading.boss.str
import kotlinx.coroutines.delay
import java.time.format.DateTimeFormatter
import java.util.Locale

@Composable
fun HomeScreen() {
    val home = rememberLoader { Api.get("/api/home") }
    LaunchedEffect(home) { while (true) { delay(60_000); home.reload() } }
    // Refresh whenever the app comes back to the front.
    val owner = androidx.lifecycle.compose.LocalLifecycleOwner.current
    androidx.compose.runtime.DisposableEffect(owner, home) {
        var first = true
        val obs = androidx.lifecycle.LifecycleEventObserver { _, e ->
            if (e == androidx.lifecycle.Lifecycle.Event.ON_RESUME) { if (first) first = false else home.reload() }
        }
        owner.lifecycle.addObserver(obs)
        onDispose { owner.lifecycle.removeObserver(obs) }
    }
    val d = home.data
    val ctx = androidx.compose.ui.platform.LocalContext.current
    LaunchedEffect(d) { if (d != null) runCatching { ie.bdtrading.boss.Alarms.refresh(ctx) } }
    val now = localNow()
    val greeting = when (now.hour) { in 5..11 -> "Good morning"; in 12..17 -> "Good afternoon"; else -> "Good evening" }

    // The mic sits in its own bar under the tiles, so it never covers a button.
    Column(Modifier.fillMaxSize().background(C.Bg)) {
        Column(Modifier.weight(1f).fillMaxWidth().statusBarsPadding().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(44.dp).clip(CircleShape).background(C.Card), contentAlignment = Alignment.Center) { Mascot(Modifier.size(32.dp)) }
                Spacer(Modifier.width(10.dp))
                Column(Modifier.weight(1f)) {
                    Text(now.format(DateTimeFormatter.ofPattern("EEEE, d MMMM", Locale.UK)), fontSize = 13.sp, color = C.Muted)
                    Text("$greeting, ${d.str("profileName", "Boss")}", style = androidx.compose.material3.MaterialTheme.typography.titleLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                RoundIcon(Icons.Filled.Notifications, "Reminders", { Nav.go("reminders") })
                Spacer(Modifier.width(8.dp))
                RoundIcon(Icons.Filled.Settings, "Settings", { Nav.go("settings") })
            }

            ErrorLine(home.error)

            // Summary card
            Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(24.dp)).background(C.Primary).padding(start = 20.dp, end = 12.dp, top = 14.dp, bottom = 14.dp),
                verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Waiting for you today", color = Color(0xFFE4DCFF), fontSize = 13.sp, fontWeight = FontWeight.Medium)
                    Row { Stat(d.int("whatsapp"), "WhatsApp", Modifier.weight(1f)) { Nav.go("whatsapp") }; Stat(d.int("email"), "Emails", Modifier.weight(1f)) { Nav.go("email") } }
                    Row { Stat(d.int("reminders"), "Reminders", Modifier.weight(1f)) { Nav.go("reminders") }; Stat(d.int("calls"), "To call", Modifier.weight(1f)) { Nav.go("calls") } }
                }
                Mascot(Modifier.size(76.dp, 84.dp), body = Color(0xFF9C80F5), antenna = Color(0xFFC9B8FF))
            }

            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Tile("Task Management", "All your to-dos", Icons.Filled.TaskAlt, C.Primary, C.PrimaryTint, d.int("todos"), Modifier.weight(1f)) { Nav.go("todos") }
                Tile("Voice Assistant", "Just say it", Icons.Filled.Mic, C.Primary, C.PrimaryTint, 0, Modifier.weight(1f)) { Nav.go("voice") }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Tile("Reminder", "Follow-ups and dates", Icons.Filled.Alarm, C.Primary, C.PrimaryTint, d.int("reminders"), Modifier.weight(1f)) { Nav.go("reminders") }
                Tile("WhatsApp Request", "Invoice requests", Icons.Filled.Chat, C.Green, C.GreenSoft, d.int("whatsapp"), Modifier.weight(1f)) { Nav.go("whatsapp") }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Tile("Email Request", "Replies ready", Icons.Filled.Mail, C.Blue, C.BlueSoft, d.int("email"), Modifier.weight(1f)) { Nav.go("email") }
                Tile("Call Customer", "Today's route", Icons.Filled.Call, C.Orange, C.OrangeSoft, d.int("calls"), Modifier.weight(1f)) { Nav.go("calls") }
            }
            Row(Modifier.fillMaxWidth().clip(CardShape).background(C.Card).clickable(role = Role.Button) { Nav.go("payments") }.padding(14.dp),
                verticalAlignment = Alignment.CenterVertically) {
                IconBox(Icons.Filled.Euro, C.Red, C.RedSoft)
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    Text("Ask for Payment", style = androidx.compose.material3.MaterialTheme.typography.titleSmall)
                    Text("Customers who owe money · send statements", style = androidx.compose.material3.MaterialTheme.typography.bodySmall)
                }
            }
            Spacer(Modifier.height(8.dp))
        }

        // Hold the mic, speak, let go: the job is done right here on Home.
        HoldToTalkBar(onDone = { home.reload() })
    }
}

@Composable
private fun Stat(n: Int, label: String, modifier: Modifier, onClick: () -> Unit) {
    Row(modifier.clip(RoundedCornerShape(8.dp)).clickable(role = Role.Button, onClick = onClick).padding(vertical = 2.dp), verticalAlignment = Alignment.Bottom) {
        Text(n.toString(), color = Color.White, fontSize = 20.sp, fontWeight = FontWeight.Bold)
        Spacer(Modifier.width(6.dp))
        Text(label, color = Color.White, fontSize = 14.sp, modifier = Modifier.padding(bottom = 2.dp))
    }
}

@Composable
private fun Tile(name: String, hint: String, icon: ImageVector, fg: Color, bg: Color, badge: Int, modifier: Modifier, onClick: () -> Unit) {
    Box(modifier.heightIn(min = 120.dp).clip(CardShape).background(C.Card).clickable(role = Role.Button, onClick = onClick).padding(16.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            IconBox(icon, fg, bg)
            Text(name, style = androidx.compose.material3.MaterialTheme.typography.titleSmall, maxLines = 2)
            Text(hint, style = androidx.compose.material3.MaterialTheme.typography.bodySmall, maxLines = 2)
        }
        Box(Modifier.align(Alignment.TopEnd)) { Badge(badge) }
    }
}
