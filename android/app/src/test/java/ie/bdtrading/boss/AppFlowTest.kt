package ie.bdtrading.boss

import ie.bdtrading.boss.ui.spokenReply
import ie.bdtrading.boss.ui.taskChannel
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.net.URLEncoder
import java.nio.file.Files
import java.time.LocalDate
import java.time.ZoneId

/**
 * End-to-end: the app's own API code against the real assistant server and a fake sales dashboard.
 * Runs only when BOSS_E2E_URL is set (see e2e/run.sh); skipped in normal builds.
 */
class AppFlowTest {
    private val url = System.getenv("BOSS_E2E_URL")

    private fun cmd(text: String) = runBlocking { Api.post("/api/command", buildJsonObject { put("text", text) }) }

    @Test fun everyScreenWorksAgainstTheRealServer() = runBlocking {
        assumeTrue("set BOSS_E2E_URL to run", !url.isNullOrBlank())
        val token = Api.login(url!!, System.getenv("BOSS_E2E_PASSWORD"))
        Api.baseUrlOverride = url; Api.tokenOverride = token
        try {
            // Settings: point Sage at the fake dashboard (what the boss does once on the PC).
            Api.post("/api/settings/sage", buildJsonObject { put("url", System.getenv("BOSS_E2E_DASH")); put("username", "assistant"); put("password", "pw") })
            val settings = Api.get("/api/settings")
            assertTrue("models listed", settings.obj("ai").obj("models")!!.isNotEmpty())

            // Home
            val home = Api.get("/api/home")
            assertTrue(home.has("whatsapp") && home.has("calls"))

            // Tasks (to-dos)
            val today = LocalDate.now(ZoneId.of("Europe/Dublin"))
            val todo = Api.post("/api/todos", buildJsonObject { put("text", "Order boxes"); put("priority", "urgent"); put("dueLocal", "${today}T17:00") })
            val tid = todo.str("id")
            assertTrue(Api.get("/api/todos?filter=today").list().any { it.str("id") == tid })
            Api.patch("/api/todos/$tid", buildJsonObject { put("dueLocal", JsonNull) })
            Api.patch("/api/todos/$tid", buildJsonObject { put("status", "done") })
            assertTrue(Api.get("/api/todos?filter=done").list().any { it.str("id") == tid })
            Api.delete("/api/todos/$tid")

            // Reminders
            Api.post("/api/reminders", buildJsonObject { put("text", "Ring the bank"); put("due_at", java.time.Instant.now().plusSeconds(3600).toString()) })
            val rem = Api.get("/api/reminders").list().first { it.str("text") == "Ring the bank" }
            Api.post("/api/reminders/${rem.str("id")}/snooze", buildJsonObject { put("minutes", 60) })
            Api.post("/api/reminders/${rem.str("id")}/done")
            assertFalse(Api.get("/api/reminders").list().any { it.str("id") == rem.str("id") })

            // Call customers on a Tuesday route, from the dashboard DB
            var nextTue = today.plusDays(1); while (nextTue.dayOfWeek.value != 2) nextTue = nextTue.plusDays(1)
            val calls = Api.get("/api/calls?date=$nextTue")
            val route = calls.arr("routes").single()
            assertEquals("Carlow Tuesday", route.str("name"))
            val first = route.arr("customers").first()
            assertEquals("Royal Spice", first.str("name"))
            assertTrue(first.bool("blink"))
            val r = Api.post("/api/calls/" + URLEncoder.encode(first.str("key"), "UTF-8"), buildJsonObject { put("outcome", "call_back"); put("callbackLocal", "${today}T23:30") })
            assertNotNull(r.obj("reminder"))

            // Ask for payment: debtors from the CSV, then a statement ready to send
            val debtors = Api.get("/api/debtors")
            assertEquals(2, debtors.int("count"))
            val top = debtors.arr("items").first()
            assertEquals("A1ASIAN", top.str("ref")) // oldest first
            val royal = debtors.arr("items").first { it.str("ref") == "ROYAN2" }
            assertEquals(20104.5, royal.num("balance"), 0.001)
            val task = Api.post("/api/debtors/request", buildJsonObject {
                put("ref", royal.str("ref")); put("name", royal.str("name")); put("phone", royal.str("phone")); put("email", royal.str("email")); put("balance", royal.num("balance"))
            })
            assertEquals("whatsapp", taskChannel(task))
            val files = task.obj("payload").arr("files")
            assertEquals("statement fetched: " + task.obj("payload").str("error"), 1, files.size)
            val pdf = Api.download(files[0].long("fileId"), files[0].str("name"), Files.createTempDirectory("docs").toFile())
            assertTrue(pdf.readText().startsWith("%PDF"))
            // Sending fails cleanly because WhatsApp isn't set up yet, and the task shows as failed.
            val send = runCatching { Api.post("/api/tasks/${task.str("id")}/approve", buildJsonObject { put("text", "test") }) }
            assertTrue(send.exceptionOrNull() is ApiException)
            val waiting = Api.get("/api/overview").arr("tasks").first { it.str("id") == task.str("id") }
            assertEquals("failed", waiting.str("status"))
            Api.post("/api/tasks/${task.str("id")}/status", buildJsonObject { put("status", "dismissed") })

            // Voice (rule-based, no Claude key in the test)
            val v1 = cmd("remind me to call the bank tomorrow at 3pm")
            assertTrue(spokenReply(v1), v1.has("reminder"))
            val v2 = cmd("who owes us money")
            assertTrue(spokenReply(v2), spokenReply(v2).startsWith("2 customers owe"))
            val v3 = cmd("who do I call today")
            assertTrue(v3.has("calls"))
            val v4 = cmd("add a task order more ice")
            assertTrue(spokenReply(v4), v4.has("todo"))
            val v5 = cmd("is any insurance pending")
            assertTrue(spokenReply(v5).contains("mailbox", ignoreCase = true))
            val v6 = cmd("call royal spice")
            assertTrue(spokenReply(v6), v6.arr("phones").isNotEmpty())
            for (t in listOf(v1, v2, v3, v4, v5, v6)) assertTrue(spokenReply(t).isNotBlank())
        } finally {
            Api.baseUrlOverride = null; Api.tokenOverride = null
        }
    }
}

