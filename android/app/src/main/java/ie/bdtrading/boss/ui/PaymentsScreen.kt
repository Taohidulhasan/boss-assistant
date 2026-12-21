package ie.bdtrading.boss.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Call
import androidx.compose.material.icons.filled.Chat
import androidx.compose.material.icons.filled.Description
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ie.bdtrading.boss.Actions
import ie.bdtrading.boss.Api
import ie.bdtrading.boss.arr
import ie.bdtrading.boss.has
import ie.bdtrading.boss.int
import ie.bdtrading.boss.num
import ie.bdtrading.boss.str
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** The WhatsApp text the boss can send from their own phone. */
fun paymentText(name: String, balance: Double): String {
    val first = name.trim().split(" ").firstOrNull().orEmpty().ifBlank { "there" }
    val owed = if (balance > 0) "your account balance of ${euroExact(balance)} is now due" else "your account has an outstanding balance"
    return "Hi $first, just a friendly reminder that $owed. Please arrange payment at your earliest convenience. I can send the statement if you need it. Thank you!"
}

fun euroExact(v: Double): String = java.text.NumberFormat.getCurrencyInstance(java.util.Locale("en", "IE")).format(v)

/** Ask for Payment: customers who owe money, oldest first, with Call, WhatsApp and Send statement. */
@Composable
fun PaymentsScreen(back: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val l = rememberLoader { Api.get("/api/debtors") }
    var filter by remember { mutableIntStateOf(0) }
    var query by remember { mutableStateOf("") }
    val prepared = remember { mutableStateMapOf<String, JsonElement>() }
    val busy = remember { mutableStateMapOf<String, Boolean>() }
    val errors = remember { mutableStateMapOf<String, String>() }

    Screen("Ask for payment", back, onRefresh = { l.reload() }) {
        val d = l.data
        when {
            d == null && l.loading -> Loading()
            d == null -> Column(Modifier.padding(16.dp)) { ErrorLine(l.error); Message("Couldn't get the list from Sage.", "Try again") { l.reload() } }
            else -> {
                val minDays = listOf(0, 30, 60, 90)[filter]
                val q = query.trim().lowercase()
                val items = d.arr("items").filter { it.int("oldestDays") >= minDays }
                    .filter { q.isEmpty() || it.str("name").lowercase().contains(q) || it.str("ref").lowercase().contains(q) }
                LazyColumn(contentPadding = ListPadding, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    item {
                        Row(Modifier.fillMaxWidth().padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) {
                                Text("Total overdue", style = androidx.compose.material3.MaterialTheme.typography.bodySmall)
                                Text(euro(d.num("total")), fontSize = 26.sp, fontWeight = FontWeight.Bold, color = C.Ink)
                            }
                            Text("${d.int("count")} customers", style = androidx.compose.material3.MaterialTheme.typography.bodyMedium, color = C.Muted)
                        }
                    }
                    item { ErrorLine(l.error) }
                    item { FilterChips(listOf("All", "30+ days", "60+", "90+"), filter) { filter = it } }
                    item { OutlinedTextField(query, { query = it }, Modifier.fillMaxWidth(), singleLine = true, label = { Text("Search customer") }) }
                    if (items.isEmpty()) item { Message(if (d.arr("items").isEmpty()) "Nobody owes money right now." else "No customers match.") }
                    items(items, key = { it.str("ref").ifBlank { it.str("name") } }) { c ->
                        val key = c.str("ref").ifBlank { c.str("name") }
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            DebtorCard(
                                c, busy[key] == true, errors[key],
                                onCall = { Actions.dial(context, c.str("phone")) },
                                onWhatsapp = { Actions.whatsapp(context, c.str("phone"), paymentText(c.str("name"), c.num("balance"))) },
                                onStatement = {
                                    busy[key] = true; errors.remove(key)
                                    scope.launch {
                                        attempt({ errors[key] = it }) {
                                            prepared[key] = Api.post("/api/debtors/request", buildJsonObject {
                                                put("ref", c.str("ref")); put("name", c.str("name")); put("phone", c.str("phone"))
                                                put("email", c.str("email")); put("balance", c.num("balance"))
                                            })
                                        }
                                        busy[key] = false
                                    }
                                },
                            )
                            prepared[key]?.let { t ->
                                TaskCard(t) { msg -> Actions.toast(context, msg); prepared.remove(key); l.reload() }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun DebtorCard(c: JsonElement, busy: Boolean, error: String?, onCall: () -> Unit, onWhatsapp: () -> Unit, onStatement: () -> Unit) {
    val days = c.int("oldestDays")
    val (fg, bg) = when { days >= 90 -> C.RedDark to C.RedSoft; days >= 60 -> C.OrangeDark to C.OrangeSoft; else -> C.PrimaryDark to C.PrimaryTint }
    WhiteCard(highlight = days >= 90, borderColor = C.Red) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Avatar(c.str("name"), fg, bg)
                Spacer(Modifier.width(10.dp))
                Column(Modifier.weight(1f)) {
                    Text(c.str("name").ifBlank { c.str("ref") }, style = androidx.compose.material3.MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    val bits = listOfNotNull(
                        c.str("ref").ifBlank { null },
                        if (c.has("lastChased")) "chased " + dayOf(c.str("lastChased")) else null,
                    )
                    Text(bits.joinToString(" · "), style = androidx.compose.material3.MaterialTheme.typography.bodySmall, maxLines = 1)
                }
                Column(horizontalAlignment = Alignment.End) {
                    Text(euro(c.num("balance")), fontWeight = FontWeight.Bold, fontSize = 16.sp, color = C.Ink)
                    if (days > 0) Pill("$days days", fg, bg)
                }
            }
            ErrorLine(error)
            ButtonRow {
                SoftButton("Call", Modifier.weight(1f), icon = Icons.Filled.Call, bg = C.OrangeSoft, fg = C.OrangeDark, onClick = onCall)
                SoftButton("WhatsApp", Modifier.weight(1f), icon = Icons.Filled.Chat, bg = C.GreenSoft, fg = C.GreenDark, onClick = onWhatsapp)
                SoftButton(if (busy) "Getting…" else "Statement", Modifier.weight(1.1f), icon = Icons.Filled.Description, enabled = !busy, onClick = onStatement)
            }
        }
    }
}
