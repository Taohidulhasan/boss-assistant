package ie.bdtrading.boss.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Alarm
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.OutlinedTextField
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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import ie.bdtrading.boss.Api
import ie.bdtrading.boss.list
import ie.bdtrading.boss.str
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Instant
import java.time.ZonedDateTime

@Composable
fun RemindersScreen(back: () -> Unit) {
    val scope = rememberCoroutineScope()
    val l = rememberLoader { Api.get("/api/reminders").list() }
    val ctx = androidx.compose.ui.platform.LocalContext.current
    // Every time the list changes, line up the phone alarms to match it.
    androidx.compose.runtime.LaunchedEffect(l.data) { l.data?.let { runCatching { ie.bdtrading.boss.Alarms.sync(ctx, it) } } }
    var adding by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    fun act(block: suspend () -> Unit) {
        error = null
        scope.launch { attempt({ error = it }, block); l.reload() }
    }

    Screen("Reminders", back, onRefresh = { l.reload() }) {
        val items = l.data
        when {
            items == null && l.loading -> Loading()
            items == null -> Column(Modifier.padding(16.dp)) { ErrorLine(l.error); Message("Couldn't load reminders.", "Try again") { l.reload() } }
            items.isEmpty() -> Message("No reminders. Tap “New reminder” or just say “remind me to call Tulu bhai at 3”.")
            else -> LazyColumn(contentPadding = ListPadding, verticalArrangement = Arrangement.spacedBy(10.dp)) {
                item { ErrorLine(l.error ?: error) }
                items(items, key = { it.str("id") }) { r -> ReminderCard(r,
                    onDone = { act { Api.post("/api/reminders/${r.str("id")}/done") } },
                    onSnooze = { act { Api.post("/api/reminders/${r.str("id")}/snooze", buildJsonObject { put("minutes", 60) }) } },
                    onDelete = { act { Api.delete("/api/reminders/${r.str("id")}") } })
                }
            }
        }
        Box(Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(16.dp)) {
            PrimaryButton("New reminder", Modifier.fillMaxWidth()) { adding = true }
        }
        if (adding) {
            var text by remember { mutableStateOf("") }
            var due by remember { mutableStateOf<ZonedDateTime?>(localNow().withSecond(0).withNano(0).plusHours(1)) }
            FormSheet("New reminder", { adding = false }) {
                OutlinedTextField(text, { text = it }, Modifier.fillMaxWidth(), label = { Text("Remind me to…") })
                WhenPicker(due, allowNone = false) { due = it }
                ButtonRow {
                    SoftButton("Cancel", Modifier.weight(1f), bg = C.Line, fg = C.Muted) { adding = false }
                    PrimaryButton("Save", Modifier.weight(1f), enabled = text.isNotBlank() && due != null) {
                        val t = text.trim(); val d = due!!.toInstant().toString()
                        adding = false
                        act { Api.post("/api/reminders", buildJsonObject { put("text", t); put("due_at", d) }) }
                    }
                }
            }
        }
    }

}

@Composable
private fun ReminderCard(r: JsonElement, onDone: () -> Unit, onSnooze: () -> Unit, onDelete: () -> Unit) {
    val due = parseInstant(r.str("due_at"))
    val overdue = due != null && due.isBefore(Instant.now())
    WhiteCard(highlight = overdue, borderColor = C.Orange) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconBox(Icons.Filled.Alarm, if (overdue) C.OrangeDark else C.Primary, if (overdue) C.OrangeSoft else C.PrimaryTint)
                Spacer(Modifier.width(10.dp))
                Column(Modifier.weight(1f)) {
                    Text(r.str("text"), style = androidx.compose.material3.MaterialTheme.typography.titleSmall, maxLines = 3, overflow = TextOverflow.Ellipsis)
                    Text(whenOf(r.str("due_at")), style = androidx.compose.material3.MaterialTheme.typography.bodySmall)
                }
                if (overdue) Pill("Due", C.OrangeDark, C.OrangeSoft)
            }
            ButtonRow {
                SoftButton("Done", Modifier.weight(1f), bg = C.GreenSoft, fg = C.GreenDark, onClick = onDone)
                SoftButton("+1 hour", Modifier.weight(1f), onClick = onSnooze)
                SoftButton("Delete", Modifier.weight(1f), bg = C.Line, fg = C.Muted, onClick = onDelete)
            }
        }
    }
}
