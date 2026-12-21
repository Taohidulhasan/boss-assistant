package ie.bdtrading.boss.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import ie.bdtrading.boss.Actions
import ie.bdtrading.boss.Api
import ie.bdtrading.boss.arr
import ie.bdtrading.boss.list
import ie.bdtrading.boss.obj
import ie.bdtrading.boss.str

/** WhatsApp Request and Email Request tiles: jobs waiting for the boss, and what was already sent. */
@Composable
fun RequestsScreen(channel: String, back: () -> Unit) {
    val context = LocalContext.current
    val isEmail = channel == "email"
    // Email has an extra first tab, Inbox: every email received, each with a short summary.
    var tabIx by remember { mutableIntStateOf(0) }
    val tab = if (isEmail) tabIx - 1 else tabIx // -1 = Inbox, 0 = Waiting, 1 = Done
    val waiting = rememberLoader(channel) { Api.get("/api/overview").arr("tasks").filter { taskChannel(it) == channel } }
    val history = rememberLoader(channel, tab) {
        if (tab == 1) Api.get("/api/tasks?status=history").list().filter { taskChannel(it) == channel } else emptyList()
    }
    val inbox = rememberLoader(channel, tab) {
        if (tab == -1) Api.get("/api/messages").list().filter { it.str("channel") != "whatsapp" } else emptyList()
    }
    val title = if (channel == "whatsapp") "WhatsApp requests" else "Email requests"

    Screen(title, back, onRefresh = { waiting.reload(); history.reload(); inbox.reload() }) {
        Column(Modifier.fillMaxSize()) {
            Row(Modifier.padding(horizontal = 16.dp, vertical = 6.dp)) {
                val names = listOf("Waiting (${waiting.data?.size ?: 0})", "Done")
                FilterChips(if (isEmail) listOf("Inbox") + names else names, tabIx) { tabIx = it }
            }
            val l = when (tab) { -1 -> inbox; 0 -> waiting; else -> history }
            val items = l.data
            when {
                items == null && l.loading -> Loading()
                items == null -> Column(Modifier.padding(16.dp)) { ErrorLine(l.error); Message("Couldn't load.", "Try again") { l.reload() } }
                items.isEmpty() -> Message(
                    if (tab == -1) "No emails yet. New emails show up here within about 2 minutes."
                    else if (tab == 0) (if (channel == "whatsapp") "No WhatsApp requests waiting. New ones appear here as soon as a customer asks." else "No emails waiting for a reply.")
                    else "Nothing sent yet.",
                )
                else -> LazyColumn(contentPadding = ListPadding, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    if (l.error != null) item { ErrorLine(l.error) }
                    if (tab == -1) {
                        items(items, key = { it.str("id") }) { m -> EmailRow(m) }
                    } else if (tab == 0) {
                        items(items, key = { it.str("id") }) { t ->
                            TaskCard(t) { done -> Actions.toast(context, done); waiting.reload() }
                        }
                    } else {
                        items(items, key = { it.str("id") }) { t -> HistoryRow(t) }
                    }
                }
            }
        }
    }
}

@Composable
private fun HistoryRow(t: kotlinx.serialization.json.JsonElement) {
    WhiteCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(t.str("title"), style = androidx.compose.material3.MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(whenOf(t.str("updated_at").ifBlank { t.str("created_at") }), style = androidx.compose.material3.MaterialTheme.typography.bodySmall)
            }
            Spacer(Modifier.width(8.dp))
            when (t.str("status")) {
                "sent" -> Pill("Sent", C.GreenDark, C.GreenSoft)
                "done" -> Pill("Done", C.PrimaryDark, C.PrimaryTint)
                "dismissed" -> Pill("Dismissed", C.Muted, C.Line)
                "failed" -> Pill("Failed", C.RedDark, C.RedSoft)
                else -> Pill(t.str("status"), C.Muted, C.Line)
            }
        }
    }
}

/** One email in the Inbox: who, when, the AI summary; tap to read the start of the email. */
@Composable
private fun EmailRow(m: kotlinx.serialization.json.JsonElement) {
    var open by remember { mutableStateOf(false) }
    val a = m.obj("analysis")
    val who = m.str("from_name").ifBlank { m.str("from_addr") }
    val summary = a.str("summary").ifBlank { m.str("subject") }
    WhiteCard(onClick = { open = !open }) { Column {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(who, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            Spacer(Modifier.width(8.dp))
            Text(whenOf(m.str("received_at")), style = MaterialTheme.typography.bodySmall)
        }
        if (m.str("subject").isNotBlank()) Text(m.str("subject"), style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Spacer(Modifier.height(4.dp))
        Text(summary, style = MaterialTheme.typography.bodyMedium, color = C.PrimaryDark)
        if (a.str("needs_reply") == "true") { Spacer(Modifier.height(6.dp)); Pill("Needs a reply", C.RedDark, C.RedSoft) }
        if (open) {
            Spacer(Modifier.height(8.dp))
            Text(m.str("body").trim().ifBlank { "(no text)" }, style = MaterialTheme.typography.bodySmall)
        }
    } }
}
