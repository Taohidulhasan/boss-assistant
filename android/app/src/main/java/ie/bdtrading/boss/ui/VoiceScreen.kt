package ie.bdtrading.boss.ui

import android.app.Activity
import android.content.Intent
import android.speech.RecognizerIntent
import android.speech.tts.TextToSpeech
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Call
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ie.bdtrading.boss.Actions
import ie.bdtrading.boss.Api
import ie.bdtrading.boss.Nav
import ie.bdtrading.boss.arr
import ie.bdtrading.boss.has
import ie.bdtrading.boss.int
import ie.bdtrading.boss.num
import ie.bdtrading.boss.obj
import ie.bdtrading.boss.str
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.util.Locale

/** One exchange: what the boss said and what came back. */
class Turn(val said: String) {
    var result by mutableStateOf<JsonElement?>(null)
    var error by mutableStateOf<String?>(null)
    var task by mutableStateOf<JsonElement?>(null)
    var preparing by mutableStateOf(false)
    var finished by mutableStateOf<String?>(null)
}

/** What the assistant says back, worked out from the server's answer. */
fun spokenReply(r: JsonElement?): String {
    val p = r.obj("parsed")
    val said = p.str("reply_to_boss")
    if (r.has("error")) return r.str("error")
    return when {
        r.has("needs") -> said.ifBlank { "When should I remind you?" }
        r.has("reminder") -> "Reminder set for ${whenOf(r.obj("reminder").str("due_at"))}."
        r.has("todo") -> "Added to your tasks: ${r.obj("todo").str("text")}."
        r.has("todos") -> r.arr("todos").size.let { if (it == 0) "Nothing on your list for today." else "You have $it task${if (it > 1) "s" else ""} for today." }
        r.has("calls") -> r.obj("calls").let { c -> if (c.int("total") == 0) "No route customers to call today." else "${c.int("toCall")} customers still to call today, ${c.int("done")} done." }
        r.has("phones") -> r.arr("phones").let { if (it.isEmpty()) "I couldn't find a number for that customer." else if (it.size == 1) "Calling ${it[0].str("name")}?" else "Which one should I call?" }
        r.has("debtors") -> r.obj("debtors").let { d -> "${d.int("count")} customers owe ${euro(d.num("total"))} in total." }
        r.has("report") -> r.obj("report").let { rep -> rep.arr("customers").size.let { n -> if (n == 0) "No statements or payment messages found in the last ${rep.int("days")} days." else "$n customers got statements or payment messages in the last ${rep.int("days")} days." } }
        r.has("insurance") -> r.obj("insurance").let { i -> val n = i.arr("items").count { it.str("status") == "action_needed" }; if (n == 0) "Nothing pending on insurance in the last ${i.int("days")} days of email." else "$n insurance item${if (n > 1) "s" else ""} need attention." }
        r.has("tasks") -> r.arr("tasks").size.let { if (it == 0) "Nothing waiting." else "$it waiting for you." }
        r.has("candidates") -> r.arr("candidates").let { if (it.isEmpty()) "I couldn't find that contact. Add them on the office PC under Contacts." else said.ifBlank { "Who should I send it to?" } }
        else -> said.ifBlank { "Sorry, I didn't get that. Try “send last invoice to Tulu bhai” or “who owes us money”." }
    }
}

@Composable
fun VoiceScreen(back: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val turns = remember { mutableStateListOf<Turn>() }
    var typed by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    val listState = rememberLazyListState()

    // Speak replies out loud.
    val tts = remember { mutableStateOf<TextToSpeech?>(null) }
    DisposableEffect(Unit) {
        var engine: TextToSpeech? = null
        engine = TextToSpeech(context) { status -> if (status == TextToSpeech.SUCCESS) { engine?.language = Locale.UK; tts.value = engine } }
        onDispose { engine?.stop(); engine?.shutdown(); tts.value = null }
    }
    fun say(text: String) { tts.value?.speak(text, TextToSpeech.QUEUE_FLUSH, null, "reply") }

    fun send(text: String) {
        val t = text.trim()
        if (t.isEmpty() || busy) return
        val turn = Turn(t)
        turns.add(turn)
        busy = true
        scope.launch {
            attempt({ turn.error = it; say(it) }) {
                val r = Api.post("/api/command", buildJsonObject { put("text", t) })
                turn.result = r
                say(spokenReply(r))
                if (r.has("reminder")) runCatching { ie.bdtrading.boss.Alarms.refresh(context) }
            }
            busy = false
        }
    }

    val speech = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { res ->
        if (res.resultCode == Activity.RESULT_OK) {
            val heard = res.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull().orEmpty()
            if (heard.isNotBlank()) send(heard)
        }
    }
    fun listen() {
        tts.value?.stop()
        val i = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-IE")
            .putExtra(RecognizerIntent.EXTRA_PROMPT, "Say what you need")
        try { speech.launch(i) } catch (e: android.content.ActivityNotFoundException) {
            Actions.toast(context, "Speech isn't available on this phone. Type the command instead.")
        }
    }

    LaunchedEffect(turns.size) { if (turns.isNotEmpty()) listState.animateScrollToItem(turns.size) }

    Screen("Voice assistant", back) {
        Column(Modifier.fillMaxSize().imePadding()) {
            LazyColumn(Modifier.weight(1f), state = listState, contentPadding = androidx.compose.foundation.layout.PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                item {
                    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Mascot(Modifier.size(84.dp), mouthOpen = busy)
                        Text(if (turns.isEmpty()) "Hi! What do you need?" else "", style = androidx.compose.material3.MaterialTheme.typography.titleMedium)
                        if (turns.isEmpty()) {
                            listOf("Send last invoice to Tulu bhai", "Who owes us money?", "Who do I call today?", "Is any insurance pending?",
                                "Remind me to call the bank at 3", "Who got statements in the last 4 weeks?").forEach { ex ->
                                Text("“$ex”", color = C.PrimaryDark, fontSize = 14.sp, modifier = Modifier.clip(RoundedCornerShape(14.dp)).background(C.PrimaryTint)
                                    .clickable(role = Role.Button) { send(ex) }.padding(horizontal = 12.dp, vertical = 8.dp))
                            }
                        }
                    }
                }
                itemsIndexed(turns) { _, turn -> TurnView(turn, ::say) }
            }

            Row(Modifier.fillMaxWidth().background(C.Card).navigationBarsPadding().padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                OutlinedTextField(typed, { typed = it }, Modifier.weight(1f), singleLine = true, placeholder = { Text("Or type here") },
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send), keyboardActions = KeyboardActions(onSend = { send(typed); typed = "" }))
                Spacer(Modifier.width(8.dp))
                if (typed.isNotBlank()) RoundIcon(Icons.AutoMirrored.Filled.Send, "Send", { send(typed); typed = "" }, bg = C.Primary, tint = Color.White, size = 52.dp)
                else Box(Modifier.size(56.dp).clip(CircleShape).background(C.Gradient).clickable(enabled = !busy, role = Role.Button, onClickLabel = "Speak") { listen() }, contentAlignment = Alignment.Center) {
                    Icon(Icons.Filled.Mic, "Speak", tint = Color.White, modifier = Modifier.size(28.dp))
                }
            }
        }
    }
}

@Composable
internal fun TurnView(turn: Turn, say: (String) -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        // The boss's words, right aligned.
        Row(Modifier.fillMaxWidth()) {
            Spacer(Modifier.weight(1f))
            Text(turn.said, color = Color.White, modifier = Modifier.clip(RoundedCornerShape(18.dp)).background(C.Primary).padding(horizontal = 14.dp, vertical = 10.dp))
        }
        val r = turn.result
        if (r == null && turn.error == null) { Text("Thinking…", color = C.Muted); return@Column }
        if (turn.error != null) { ErrorLine(turn.error); return@Column }
        Text(spokenReply(r), style = androidx.compose.material3.MaterialTheme.typography.bodyLarge,
            modifier = Modifier.clip(RoundedCornerShape(18.dp)).background(C.Card).padding(horizontal = 14.dp, vertical = 10.dp))

        turn.finished?.let { Pill(it, C.GreenDark, C.GreenSoft); return@Column }
        turn.task?.let { t -> TaskCard(t) { msg -> turn.finished = msg; turn.task = null; say(msg) }; return@Column }

        when {
            r.has("calls") -> SoftButton("Open today's calls", onClick = { Nav.go("calls") })
            r.has("todos") || r.has("todo") -> { r.arr("todos").take(6).forEach { Bullet(it.str("text")) }; SoftButton("Open tasks", onClick = { Nav.go("todos") }) }
            r.has("reminder") -> SoftButton("Open reminders", onClick = { Nav.go("reminders") })
            r.has("phones") -> r.arr("phones").forEach { p ->
                SoftButton("Call ${p.str("name")}  ${p.str("phone")}", Modifier.fillMaxWidth(), icon = Icons.Filled.Call, bg = C.OrangeSoft, fg = C.OrangeDark) { Actions.dial(context, p.str("phone")) }
            }
            r.has("debtors") -> {
                r.obj("debtors").arr("items").take(5).forEach { d -> Bullet("${d.str("name")}: ${euro(d.num("balance"))}" + if (d.int("oldestDays") > 0) " (${d.int("oldestDays")} days)" else "") }
                SoftButton("Open Ask for Payment", onClick = { Nav.go("payments") })
            }
            r.has("report") -> {
                val rep = r.obj("report")
                rep.strOrError()?.let { ErrorLine(it) }
                rep.arr("customers").forEach { c ->
                    Bullet("${c.str("customer").ifBlank { c.str("address") }}: ${c.int("count")}× · last ${dayOf(c.str("last"))} · ${c.arr("channels").joinToString("/") { (it as? JsonPrimitive)?.content.orEmpty() }}")
                }
            }
            r.has("insurance") -> {
                val i = r.obj("insurance")
                Text("Checked ${i.int("scanned")} emails from the last ${i.int("days")} days.", style = androidx.compose.material3.MaterialTheme.typography.bodySmall)
                i.arr("items").forEach { it2 ->
                    WhiteCard(highlight = it2.str("status") == "action_needed", borderColor = C.Orange) {
                        Column {
                            Text(it2.str("what"), style = androidx.compose.material3.MaterialTheme.typography.titleSmall)
                            Text(listOf(it2.str("insurer"), it2.str("amount"), it2.str("due_date").let { d -> if (d.isBlank()) "" else "due $d" }).filter { s -> s.isNotBlank() }.joinToString(" · "),
                                style = androidx.compose.material3.MaterialTheme.typography.bodySmall)
                            Text("From ${it2.obj("email").str("from")}: ${it2.obj("email").str("subject")}", style = androidx.compose.material3.MaterialTheme.typography.bodySmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        }
                    }
                }
            }
            r.has("tasks") -> {
                r.arr("tasks").take(5).forEach { Bullet(it.str("title")) }
                val ch = r.obj("parsed").str("action")
                SoftButton(if (ch == "whatsapp_pending") "Open WhatsApp requests" else "Open email requests", onClick = { Nav.go(if (ch == "whatsapp_pending") "whatsapp" else "email") })
            }
            r.has("candidates") -> r.arr("candidates").take(5).forEach { c ->
                SoftButton(if (turn.preparing) "Getting it ready…" else c.str("name"), Modifier.fillMaxWidth(), enabled = !turn.preparing) {
                    turn.preparing = true
                    scope.launch {
                        attempt({ turn.error = it }) {
                            turn.task = Api.post("/api/command/prepare", buildJsonObject { put("parsed", r.obj("parsed") ?: buildJsonObject {}); put("contactId", c.str("id")) })
                        }
                        turn.preparing = false
                    }
                }
            }
        }
    }
}

private fun JsonElement?.strOrError(): String? = str("emailError").ifBlank { null }

@Composable
private fun Bullet(text: String) {
    Row {
        Text("•", color = C.Primary, fontWeight = FontWeight.Bold, modifier = Modifier.padding(end = 8.dp))
        Text(text, style = androidx.compose.material3.MaterialTheme.typography.bodyMedium)
    }
}
