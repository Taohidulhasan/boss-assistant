package ie.bdtrading.boss.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.background
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import ie.bdtrading.boss.Api
import ie.bdtrading.boss.BuildConfig
import ie.bdtrading.boss.Notify
import ie.bdtrading.boss.Store
import ie.bdtrading.boss.arr
import ie.bdtrading.boss.bool
import ie.bdtrading.boss.num
import ie.bdtrading.boss.obj
import ie.bdtrading.boss.str
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

@Composable
fun SettingsScreen(back: () -> Unit, onLogout: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val overview = rememberLoader { Api.get("/api/overview") }
    val settings = rememberLoader { Api.get("/api/settings") }
    var info by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf<String?>(null) }

    fun run(label: String, block: suspend () -> String?) {
        if (busy != null) return
        busy = label; info = null; error = null
        scope.launch {
            attempt({ error = it }) { info = block() }
            busy = null
            overview.reload(); settings.reload()
        }
    }

    Screen("Settings", back, onRefresh = { overview.reload(); settings.reload() }) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            ErrorLine(error ?: overview.error ?: settings.error)
            info?.let { Text(it, color = C.GreenDark, modifier = Modifier.fillMaxWidth().clip(CardShape).background(C.GreenSoft).padding(12.dp)) }

            // ---- connections ----
            Section("Connections") {
                val con = overview.data.obj("connections")
                val mailboxes = overview.data.arr("accounts")
                StatusRow("Sage 50 (sales dashboard)", con.bool("sage"))
                StatusRow("Claude AI", con.bool("ai"))
                StatusRow("WhatsApp Business", con.bool("whatsapp"), if (con.bool("whatsapp")) null else "Needs the Meta WhatsApp number set up")
                if (mailboxes.isEmpty()) StatusRow("Email", false, "No mailbox connected")
                mailboxes.forEach { a -> StatusRow(a.str("address").ifBlank { a.str("label") }, a.str("status") == "connected", a.str("error").ifBlank { null }) }
                ButtonRow {
                    SoftButton(if (busy == "sage") "Testing…" else "Test Sage", Modifier.weight(1f), enabled = busy == null) { run("sage") { Api.post("/api/test/sage").str("result") } }
                    SoftButton(if (busy == "email") "Checking…" else "Check email", Modifier.weight(1f), enabled = busy == null) { run("email") { Api.post("/api/test/email").str("result") } }
                }
            }

            // ---- Claude ----
            Section("Claude AI") {
                val ai = settings.data.obj("ai")
                var key by remember { mutableStateOf("") }
                Text(if (ai.str("key").isNotBlank()) "Key saved (${ai.str("key")})" else "No key yet. Paste your Claude API key from console.anthropic.com.", style = androidx.compose.material3.MaterialTheme.typography.bodySmall)
                OutlinedTextField(key, { key = it }, Modifier.fillMaxWidth(), singleLine = true, label = { Text("Claude API key") },
                    visualTransformation = PasswordVisualTransformation(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password))
                val models = (ai.obj("models") as? JsonObject)?.entries?.toList().orEmpty()
                if (models.isNotEmpty()) {
                    val current = models.indexOfFirst { it.key == ai.str("model") }.coerceAtLeast(0)
                    Text("Quality", style = androidx.compose.material3.MaterialTheme.typography.bodySmall)
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        models.forEachIndexed { i, m ->
                            SoftButton(m.value.str("label", m.key) + if (i == current) "  ✓" else "", Modifier.fillMaxWidth(),
                                bg = if (i == current) C.Primary else C.PrimaryTint, fg = if (i == current) Color.White else C.PrimaryDark, enabled = busy == null) {
                                run("model") { Api.post("/api/settings/ai", buildJsonObject { put("model", m.key) }); "Switched to ${m.value.str("label", m.key)}." }
                            }
                        }
                    }
                }
                val usage = overview.data.obj("usage").obj("month")
                if (usage != null) Text("This month: ${usage.num("n").toInt()} AI jobs, about $" + "%.2f".format(usage.num("cost")), style = androidx.compose.material3.MaterialTheme.typography.bodySmall)
                ButtonRow {
                    PrimaryButton("Save key", Modifier.weight(1f), enabled = key.isNotBlank(), busy = busy == "key") {
                        val k = key.trim()
                        run("key") { Api.post("/api/settings/ai", buildJsonObject { put("key", k) }); key = ""; "Key saved." }
                    }
                    SoftButton(if (busy == "ai") "Testing…" else "Test AI", Modifier.weight(1f), enabled = busy == null) { run("ai") { Api.post("/api/test/ai").str("result") } }
                }
            }

            // ---- mailbox ----
            Section("Connect a mailbox") {
                var user by remember { mutableStateOf("") }
                var pass by remember { mutableStateOf("") }
                var host by remember { mutableStateOf("") }
                OutlinedTextField(user, { user = it }, Modifier.fillMaxWidth(), singleLine = true, label = { Text("Email address") }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email))
                OutlinedTextField(pass, { pass = it }, Modifier.fillMaxWidth(), singleLine = true, label = { Text("Email password") }, visualTransformation = PasswordVisualTransformation(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password))
                OutlinedTextField(host, { host = it }, Modifier.fillMaxWidth(), singleLine = true, label = { Text("Mail server (blank = mail.yourdomain)") })
                PrimaryButton("Connect mailbox", Modifier.fillMaxWidth(), enabled = user.contains("@") && pass.isNotBlank(), busy = busy == "imap") {
                    val body = buildJsonObject { put("user", user.trim()); put("pass", pass); if (host.isNotBlank()) put("imapHost", host.trim()) }
                    run("imap") { val r = Api.post("/api/accounts/imap", body).str("result"); pass = ""; r }
                }
            }

            // ---- morning brief + notifications ----
            Section("Morning brief and alerts") {
                var brief by remember(settings.data) { mutableStateOf(settings.data.str("morningBrief", "08:30")) }
                OutlinedTextField(brief, { brief = it }, Modifier.fillMaxWidth(), singleLine = true, label = { Text("Morning brief time (HH:MM, blank = off)") })
                ButtonRow {
                    SoftButton("Save time", Modifier.weight(1f), enabled = busy == null && (brief.isBlank() || Regex("^([01]?\\d|2[0-3]):[0-5]\\d$").matches(brief.trim()))) {
                        val b = brief.trim()
                        run("brief") { Api.post("/api/settings/general", buildJsonObject { put("morningBrief", b) }); if (b.isBlank()) "Morning brief turned off." else "Morning brief at $b." }
                    }
                    SoftButton("Test alert", Modifier.weight(1f)) {
                        if (!Notify.allowed(context)) error = "Notifications are off for this app. Turn them on in the phone's Settings > Apps > Boss Assistant."
                        else { Notify.show(context, 9001, "Boss Assistant", "Notifications are working.", "home"); info = "Sent a test alert." }
                    }
                }
            }

            Section("This phone") {
                Text("Server: ${Store.serverUrl}", style = androidx.compose.material3.MaterialTheme.typography.bodyMedium)
                Text("App version ${BuildConfig.VERSION_NAME}", style = androidx.compose.material3.MaterialTheme.typography.bodySmall)
                SoftButton("Log out", Modifier.fillMaxWidth(), bg = C.RedSoft, fg = C.RedDark, onClick = onLogout)
            }
            Spacer(Modifier.height(40.dp))
        }
    }
}

@Composable
private fun Section(title: String, content: @Composable () -> Unit) {
    WhiteCard {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(title, style = androidx.compose.material3.MaterialTheme.typography.titleMedium)
            content()
        }
    }
}

@Composable
private fun StatusRow(name: String, ok: Boolean, note: String? = null) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        androidx.compose.foundation.layout.Box(Modifier.size(10.dp).clip(CircleShape).background(if (ok) C.Green else C.Orange))
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
            Text(name, style = androidx.compose.material3.MaterialTheme.typography.bodyMedium)
            Text(note ?: if (ok) "Connected" else "Not set up", style = androidx.compose.material3.MaterialTheme.typography.bodySmall)
        }
    }
}
