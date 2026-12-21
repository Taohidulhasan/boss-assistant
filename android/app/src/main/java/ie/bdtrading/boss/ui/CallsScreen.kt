package ie.bdtrading.boss.ui

import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Call
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.OutlinedTextField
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import ie.bdtrading.boss.Actions
import ie.bdtrading.boss.Api
import ie.bdtrading.boss.arr
import ie.bdtrading.boss.bool
import ie.bdtrading.boss.int
import ie.bdtrading.boss.obj
import ie.bdtrading.boss.str
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.net.URLEncoder
import java.time.format.DateTimeFormatter
import java.util.Locale

private val OUTCOMES = listOf("ordered" to "Ordered", "no_order" to "No order today", "no_answer" to "No answer", "call_back" to "Call back later")

/** Call Customer: today's delivery route customers, the ones still to call blink. */
@Composable
fun CallsScreen(back: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val today = localNow().toLocalDate()
    val days = (0..5).map { today.plusDays(it.toLong()) }
    var dayIdx by remember { mutableIntStateOf(0) }
    val date = days[dayIdx]
    val l = rememberLoader(date) { Api.get("/api/calls?date=$date") }
    var logFor by remember { mutableStateOf<JsonElement?>(null) }
    var actionError by remember { mutableStateOf<String?>(null) }

    Screen("Call customers", back, onRefresh = { l.reload() }) {
        Column(Modifier.fillMaxSize()) {
            Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 6.dp)) {
                FilterChips(days.mapIndexed { i, d -> when (i) { 0 -> "Today"; 1 -> "Tomorrow"; else -> d.format(DateTimeFormatter.ofPattern("EEE d", Locale.UK)) } }, dayIdx) { dayIdx = it }
            }
            val d = l.data
            when {
                d == null && l.loading -> Loading()
                d == null -> Column(Modifier.padding(16.dp)) { ErrorLine(l.error); Message("Couldn't load the routes.", "Try again") { l.reload() } }
                d.arr("routes").isEmpty() -> Message("No delivery route on this day in the sales dashboard.")
                else -> LazyColumn(contentPadding = ListPadding, verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    item {
                        Text("${d.int("toCall")} to call · ${d.int("done")} of ${d.int("total")} done",
                            style = androidx.compose.material3.MaterialTheme.typography.bodyMedium, color = C.Muted)
                    }
                    item { ErrorLine(l.error ?: actionError) }
                    d.arr("routes").forEach { r ->
                        item(key = "route-" + r.str("id")) {
                            Text("${r.str("name")}  ·  ${r.int("done")}/${r.arr("customers").size}", style = androidx.compose.material3.MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 8.dp))
                        }
                        items(r.arr("customers"), key = { r.str("id") + "/" + it.str("key") }) { c ->
                            CallCard(c, onCall = {
                                if (c.str("phone").isBlank()) Actions.toast(context, "No phone number in the dashboard for ${c.str("name")}.")
                                else { Actions.dial(context, c.str("phone")); logFor = c }
                            }, onLog = { logFor = c })
                        }
                    }
                }
            }
        }
        logFor?.let { c ->
            var note by remember(c.str("key")) { mutableStateOf("") }
            var later by remember(c.str("key")) { mutableIntStateOf(1) }
            FormSheet("How did the call with ${c.str("name")} go?", { logFor = null }) {
                OutlinedTextField(note, { note = it }, Modifier.fillMaxWidth(), label = { Text("Note (optional)") })
                Text("If they want a call back, remind me in", style = androidx.compose.material3.MaterialTheme.typography.bodySmall)
                FilterChips(listOf("30 min", "1 hour", "2 hours"), later) { later = it }
                OUTCOMES.forEach { (code, label) ->
                    SoftButton(label, Modifier.fillMaxWidth(), bg = if (code == "ordered") C.GreenSoft else C.PrimaryTint, fg = if (code == "ordered") C.GreenDark else C.PrimaryDark) {
                        logFor = null; actionError = null
                        val mins = listOf(30L, 60L, 120L)[later]
                        val cb = if (code == "call_back") localNow().plusMinutes(mins).format(DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm")) else ""
                        val n = note
                        scope.launch {
                            attempt({ actionError = it }) {
                                Api.post("/api/calls/" + URLEncoder.encode(c.str("key"), "UTF-8"), buildJsonObject {
                                    put("outcome", code); put("note", n); if (cb.isNotEmpty()) put("callbackLocal", cb)
                                })
                                if (code == "call_back") { Actions.toast(context, "I'll remind you to call ${c.str("name")}."); runCatching { ie.bdtrading.boss.Alarms.refresh(context) } }
                            }
                            l.reload()
                        }
                    }
                }
                SoftButton("Cancel", Modifier.fillMaxWidth(), bg = C.Line, fg = C.Muted) { logFor = null }
            }
        }
    }

}

@Composable
private fun CallCard(c: JsonElement, onCall: () -> Unit, onLog: () -> Unit) {
    val blink = c.bool("blink")
    val state = c.str("state")
    val pulse = rememberInfiniteTransition(label = "blink")
    val a by pulse.animateFloat(0.25f, 1f, infiniteRepeatable(tween(650), RepeatMode.Reverse), label = "alpha")
    val shape = CardShape
    var m = Modifier.fillMaxWidth().clip(shape).background(if (state == "done") C.Line else C.Card)
    if (blink) m = m.border(2.5.dp, C.Orange.copy(alpha = a), shape)
    Row(m.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(10.dp).clip(CircleShape).background(when (state) { "done" -> C.Green; "waiting" -> C.Muted; else -> C.Orange.copy(alpha = if (blink) a else 1f) }))
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
            Text(c.str("name"), style = androidx.compose.material3.MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis,
                fontWeight = if (blink) FontWeight.Bold else FontWeight.SemiBold)
            val last = c.obj("last")
            val sub = when (state) {
                "done" -> OUTCOMES.firstOrNull { it.first == last.str("outcome") }?.second ?: "Called"
                "waiting" -> if (last.str("outcome") == "call_back") "Call back later" else "No answer, try again soon"
                else -> c.str("phone").ifBlank { "No phone number" }
            }
            Text(sub, style = androidx.compose.material3.MaterialTheme.typography.bodySmall, maxLines = 1)
        }
        TextAction("Log", onClick = onLog)
        Spacer(Modifier.width(6.dp))
        RoundIcon(Icons.Filled.Call, "Call ${c.str("name")}", onCall, bg = if (state == "done") C.Card else C.OrangeSoft, tint = C.OrangeDark, size = 42.dp)
    }
}
