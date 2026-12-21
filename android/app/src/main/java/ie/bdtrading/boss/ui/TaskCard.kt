package ie.bdtrading.boss.ui

import android.content.Context
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Chat
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.Mail
import androidx.compose.material.icons.filled.Share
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import ie.bdtrading.boss.Actions
import ie.bdtrading.boss.Api
import ie.bdtrading.boss.arr
import ie.bdtrading.boss.bool
import ie.bdtrading.boss.long
import ie.bdtrading.boss.obj
import ie.bdtrading.boss.str
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.io.File

/** Which channel a task goes out on: "whatsapp", "email", or "" for tasks that send nothing (like reminders). */
fun taskChannel(t: JsonElement?): String {
    val ch = t.obj("message").str("channel").ifBlank { t.obj("payload").str("channel") }
    return when { ch == "whatsapp" -> "whatsapp"; ch.isBlank() -> ""; else -> "email" }
}

/** Who the task is for, in words. */
fun taskWho(t: JsonElement?): String =
    t.obj("contact").str("name").ifBlank { t.obj("message").str("from_name") }.ifBlank { t.obj("message").str("from_addr") }

private suspend fun fetchFile(context: Context, f: JsonElement): File =
    Api.download(f.long("fileId"), f.str("name", "document.pdf"), File(context.cacheDir, "docs"))

/**
 * One job waiting for the boss: what was asked, the drafted reply, the PDFs, and the buttons.
 * Nothing is sent until the boss presses Send and confirms.
 */
@Composable
fun TaskCard(initial: JsonElement, onFinished: (String) -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var task by remember(initial.str("id")) { mutableStateOf(initial) }
    val id = task.str("id")
    val payload = task.obj("payload")
    val channel = taskChannel(task)
    val isWa = channel == "whatsapp"
    var text by remember(id) { mutableStateOf(payload.str("draft").ifBlank { payload.str("text") }) }
    var busy by remember { mutableStateOf<String?>(null) }
    var error by remember(id) { mutableStateOf<String?>(null) }
    var confirm by remember { mutableStateOf(false) }
    var rewriteOpen by remember { mutableStateOf(false) }
    var how by remember { mutableStateOf("") }
    var search by remember { mutableStateOf("") }
    var results by remember { mutableStateOf<List<JsonElement>>(emptyList()) }

    val files = payload.arr("files")
    val msg = task.obj("message")
    val who = taskWho(task)
    val failed = task.str("status") == "failed"

    fun run(label: String, block: suspend () -> Unit) {
        if (busy != null) return
        busy = label; error = null
        scope.launch {
            attempt({ error = it }) { block() }
            busy = null
        }
    }

    WhiteCard(highlight = failed, borderColor = C.Red) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconBox(if (isWa) Icons.Filled.Chat else Icons.Filled.Mail, if (isWa) C.Green else C.Blue, if (isWa) C.GreenSoft else C.BlueSoft)
                Spacer(Modifier.width(10.dp))
                Column(Modifier.weight(1f)) {
                    Text(task.str("title", "Request"), style = androidx.compose.material3.MaterialTheme.typography.titleSmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    val sub = listOfNotNull(who.ifBlank { null }, whenOf(msg.str("received_at").ifBlank { task.str("created_at") }).ifBlank { null }).joinToString(" · ")
                    if (sub.isNotBlank()) Text(sub, style = androidx.compose.material3.MaterialTheme.typography.bodySmall)
                }
                if (failed) Pill("Failed", C.RedDark, C.RedSoft)
            }

            val asked = msg.str("body").ifBlank { payload.str("summary") }
            if (asked.isNotBlank()) {
                Text("“" + asked.take(400) + (if (asked.length > 400) "…" else "") + "”", style = androidx.compose.material3.MaterialTheme.typography.bodyMedium, color = C.Muted)
            }
            if (failed && task.str("result").isNotBlank()) ErrorLine(task.str("result"))
            ErrorLine(payload.str("error"))

            // Pick the Sage customer when the assistant wasn't sure.
            if (payload.bool("needsCustomer")) {
                val cands = payload.arr("candidates")
                if (cands.isNotEmpty()) Text("Which customer in Sage?", style = androidx.compose.material3.MaterialTheme.typography.titleSmall)
                (cands + results).distinctBy { it.str("ref") }.take(8).forEach { c ->
                    SoftButton("${c.str("name")} (${c.str("ref")})", Modifier.fillMaxWidth(), enabled = busy == null) {
                        run("customer") {
                            task = Api.post("/api/tasks/$id/customer", buildJsonObject { put("ref", c.str("ref")); put("name", c.str("name")) })
                        }
                    }
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    OutlinedTextField(search, { search = it }, Modifier.weight(1f), singleLine = true, label = { Text("Search Sage by name") })
                    Spacer(Modifier.width(8.dp))
                    SoftButton("Find", enabled = search.trim().length >= 2 && busy == null) {
                        run("search") {
                            results = Api.get("/api/sage/customers?q=" + java.net.URLEncoder.encode(search.trim(), "UTF-8")).let { r -> (r as? kotlinx.serialization.json.JsonArray)?.toList() ?: emptyList() }
                            if (results.isEmpty()) error = "No Sage customer found for \"${search.trim()}\"."
                        }
                    }
                }
            }

            files.forEach { f ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    IconBox(Icons.Filled.Description, C.Red, C.RedSoft, 36.dp)
                    Spacer(Modifier.width(10.dp))
                    Text(f.str("label").ifBlank { f.str("name") }, Modifier.weight(1f), style = androidx.compose.material3.MaterialTheme.typography.bodyMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    TextAction("Open") { run("open") { Actions.openPdf(context, fetchFile(context, f)) } }
                    RoundIcon(Icons.Filled.Share, "Forward it yourself", { run("share") { Actions.sharePdf(context, fetchFile(context, f), text) } }, bg = C.PrimaryTint, tint = C.PrimaryDark, size = 40.dp)
                }
            }

            OutlinedTextField(text, { text = it }, Modifier.fillMaxWidth().heightIn(min = 96.dp), label = { Text(if (isWa) "WhatsApp message" else "Email reply") })

            if (rewriteOpen) {
                OutlinedTextField(how, { how = it }, Modifier.fillMaxWidth(), label = { Text("How should I change it? e.g. shorter, more polite") })
                ButtonRow {
                    SoftButton("Cancel", Modifier.weight(1f), bg = C.Line, fg = C.Muted) { rewriteOpen = false }
                    SoftButton("Rewrite now", Modifier.weight(1f), enabled = how.isNotBlank() && busy == null) {
                        rewriteOpen = false
                        val instruction = how
                        run("rewrite") {
                            val r = Api.post("/api/tasks/$id/redraft", buildJsonObject { put("instruction", instruction); put("current", text) })
                            val t = r.str("draft_reply").ifBlank { r.str("draft") }
                            if (t.isNotBlank()) { text = t; how = "" } else error = "The assistant didn't return a new draft."
                        }
                    }
                }
            }

            ErrorLine(error)

            PrimaryButton(if (isWa) "Send on WhatsApp" else "Send email", Modifier.fillMaxWidth(), enabled = text.isNotBlank() || files.isNotEmpty(), busy = busy == "send") { confirm = true }
            ButtonRow {
                if (!isWa) SoftButton("Save draft", Modifier.weight(1f), enabled = busy == null) {
                    run("draft") {
                        Api.post("/api/tasks/$id/approve", buildJsonObject { put("text", text); put("draftOnly", true) })
                        onFinished("Saved in your email drafts.")
                    }
                }
                SoftButton(if (busy == "rewrite") "Rewriting…" else "Rewrite", Modifier.weight(1f), enabled = busy == null) { rewriteOpen = true }
                SoftButton("Dismiss", Modifier.weight(1f), bg = C.Line, fg = C.Muted, enabled = busy == null) {
                    run("dismiss") {
                        Api.post("/api/tasks/$id/status", buildJsonObject { put("status", "dismissed") })
                        onFinished("Dismissed.")
                    }
                }
            }
            if (failed || (payload.bool("needsCustomer") && payload.arr("candidates").isEmpty() && files.isEmpty())) {
                TextAction("Try finding it in Sage again") { run("retry") { task = Api.post("/api/tasks/$id/retry") } }
            }
        }
    }

    if (confirm) {
        val to = if (isWa) task.obj("contact").str("whatsapp").ifBlank { msg.str("from_addr") } else msg.str("from_addr").ifBlank { task.obj("contact").str("email") }
        AlertDialog(
            onDismissRequest = { confirm = false },
            title = { Text(if (isWa) "Send on WhatsApp?" else "Send this email?") },
            text = { Text("To ${who.ifBlank { "this customer" }}${if (to.isNotBlank()) " ($to)" else ""}" + if (files.isNotEmpty()) " with ${files.size} PDF${if (files.size > 1) "s" else ""}." else ".") },
            confirmButton = {
                TextButton(onClick = {
                    confirm = false
                    run("send") {
                        Api.post("/api/tasks/$id/approve", buildJsonObject { put("text", text) })
                        onFinished("Sent to ${who.ifBlank { "the customer" }}.")
                    }
                }) { Text("Send") }
            },
            dismissButton = { TextButton(onClick = { confirm = false }) { Text("Cancel") } },
        )
    }

}
