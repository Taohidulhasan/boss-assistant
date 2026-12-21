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
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import ie.bdtrading.boss.Api
import ie.bdtrading.boss.list
import ie.bdtrading.boss.str
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Instant
import java.time.ZonedDateTime

private val FILTERS = listOf("today" to "Today", "week" to "This week", "all" to "All", "done" to "Done")

@Composable
fun TodosScreen(back: () -> Unit) {
    val scope = rememberCoroutineScope()
    var filter by remember { mutableIntStateOf(0) }
    val l = rememberLoader(filter) { Api.get("/api/todos?filter=" + FILTERS[filter].first).list() }
    var editing by remember { mutableStateOf<JsonElement?>(null) }
    var adding by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    fun act(block: suspend () -> Unit) {
        error = null
        scope.launch { attempt({ error = it }, block); l.reload() }
    }

    Screen("Tasks", back, onRefresh = { l.reload() }) {
        Column(Modifier.fillMaxSize()) {
            Row(Modifier.padding(horizontal = 16.dp, vertical = 6.dp)) { FilterChips(FILTERS.map { it.second }, filter) { filter = it } }
            val items = l.data
            when {
                items == null && l.loading -> Loading()
                items == null -> Column(Modifier.padding(16.dp)) { ErrorLine(l.error); Message("Couldn't load tasks.", "Try again") { l.reload() } }
                items.isEmpty() -> Message(if (filter == 3) "Nothing finished yet." else "Nothing to do here. Add a task, or say “add a task: order boxes”.")
                else -> LazyColumn(contentPadding = ListPadding, verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    item { ErrorLine(l.error ?: error) }
                    items(items, key = { it.str("id") }) { t ->
                        TodoRow(t,
                            onToggle = { done -> act { Api.patch("/api/todos/${t.str("id")}", buildJsonObject { put("status", if (done) "done" else "open") }) } },
                            onOpen = { editing = t })
                    }
                }
            }
        }
        if (filter != 3) Box(Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(16.dp)) {
            PrimaryButton("Add task", Modifier.fillMaxWidth()) { adding = true }
        }
        if (adding || editing != null) {
            val t = editing
            var text by remember(t) { mutableStateOf(t.str("text")) }
            var urgent by remember(t) { mutableStateOf(t.str("priority") == "urgent") }
            var due by remember(t) { mutableStateOf<ZonedDateTime?>(parseInstant(t.str("due_at"))?.atZone(localNow().zone)) }
            val close = { adding = false; editing = null }
            FormSheet(if (t == null) "New task" else "Edit task", close) {
                OutlinedTextField(text, { text = it }, Modifier.fillMaxWidth(), label = { Text("What needs doing") })
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Urgent", Modifier.weight(1f))
                    Switch(urgent, { urgent = it })
                }
                WhenPicker(due, allowNone = true) { due = it }
                if (t != null) TextAction("Delete this task", color = C.RedDark) {
                    close(); act { Api.delete("/api/todos/${t.str("id")}") }
                }
                ButtonRow {
                    SoftButton("Cancel", Modifier.weight(1f), bg = C.Line, fg = C.Muted, onClick = close)
                    PrimaryButton("Save", Modifier.weight(1f), enabled = text.isNotBlank()) {
                        val body = buildJsonObject {
                            put("text", text.trim()); put("priority", if (urgent) "urgent" else "normal")
                            val d = due
                            if (d != null) put("dueLocal", localStamp(d)) else put("dueLocal", JsonNull)
                        }
                        close()
                        act { if (t == null) Api.post("/api/todos", body) else Api.patch("/api/todos/${t.str("id")}", body) }
                    }
                }
            }
        }
    }

}

@Composable
private fun TodoRow(t: JsonElement, onToggle: (Boolean) -> Unit, onOpen: () -> Unit) {
    val done = t.str("status") == "done"
    val due = parseInstant(t.str("due_at"))
    val late = !done && due != null && due.isBefore(Instant.now())
    val urgent = t.str("priority") == "urgent"
    WhiteCard(highlight = urgent && !done, borderColor = C.Red, onClick = onOpen) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Checkbox(done, onToggle, colors = CheckboxDefaults.colors(checkedColor = C.Primary))
            Spacer(Modifier.width(6.dp))
            Column(Modifier.weight(1f)) {
                Text(t.str("text"), style = androidx.compose.material3.MaterialTheme.typography.titleSmall, maxLines = 3, overflow = TextOverflow.Ellipsis,
                    textDecoration = if (done) TextDecoration.LineThrough else null, color = if (done) C.Muted else C.Ink)
                val sub = listOfNotNull(
                    if (due != null) whenOf(t.str("due_at")) else null,
                    t.str("customer").ifBlank { null },
                    if (t.str("source") == "voice") "by voice" else null,
                ).joinToString(" · ")
                if (sub.isNotBlank()) Text(sub, style = androidx.compose.material3.MaterialTheme.typography.bodySmall, color = if (late) C.RedDark else C.Muted)
            }
            if (urgent && !done) Pill("Urgent", C.RedDark, C.RedSoft)
        }
    }
}
