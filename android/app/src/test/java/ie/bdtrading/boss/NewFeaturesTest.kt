package ie.bdtrading.boss

import android.app.AlarmManager
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import ie.bdtrading.boss.ui.BossTheme
import ie.bdtrading.boss.ui.HoldToTalkBar
import ie.bdtrading.boss.ui.RequestsScreen
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.time.Instant

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class, qualifiers = "w411dp-h900dp")
class NewFeaturesTest {
    @get:Rule val compose = createComposeRule()
    private val server = MockWebServer()
    private val ctx get() = ApplicationProvider.getApplicationContext<android.app.Application>()

    @Before fun start() {
        Store.init(ctx); Store.alarms = emptyMap()
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val p = request.path.orEmpty()
                return when {
                    p.startsWith("/api/messages") -> MockResponse().setBody("""[
                        {"id":7,"channel":"email","from_name":"Info BD","from_addr":"info@bdtrading.ie","subject":"Pay the bill","body":"Please pay the electricity bill today.","received_at":"2026-12-21T15:00:00Z","analysis":{"summary":"Reminder to pay the electricity bill today.","needs_reply":false}},
                        {"id":8,"channel":"whatsapp","from_name":"Tulu","from_addr":"353","subject":"","body":"hi","received_at":"2026-12-21T15:01:00Z","analysis":{}}]""")
                    p.startsWith("/api/overview") -> MockResponse().setBody("""{"tasks":[]}""")
                    else -> MockResponse().setBody("[]")
                }
            }
        }
        server.start(); Api.baseUrlOverride = server.url("").toString().trimEnd('/'); Api.tokenOverride = "t"
    }
    @After fun stop() { Api.baseUrlOverride = null; Api.tokenOverride = null; server.shutdown() }

    private fun rem(id: Int, at: Instant, status: String = "scheduled"): JsonElement =
        Json.parseToJsonElement("""{"id":$id,"text":"Call the bank","due_at":"$at","status":"$status"}""")

    @Test fun remindersBecomePhoneAlarms() {
        val am = shadowOf(ctx.getSystemService(AlarmManager::class.java))
        val soon = Instant.now().plusSeconds(3600)
        Alarms.sync(ctx, listOf(rem(1, soon), rem(2, Instant.now().minusSeconds(3600)), rem(3, soon, "done")))
        assertEquals(setOf(1L), Store.alarms.keys)
        assertEquals(soon.toEpochMilli(), am.nextScheduledAlarm!!.triggerAtTime)
        // Reminder removed on the PC -> alarm cancelled on the phone.
        Alarms.sync(ctx, emptyList())
        assertTrue(Store.alarms.isEmpty())
        assertTrue(am.scheduledAlarms.isEmpty())
    }

    @Test fun inboxShowsEveryEmailWithSummary() {
        compose.setContent { BossTheme { RequestsScreen("email") {} } }
        compose.waitUntil(10_000) { compose.onAllNodes(hasText("Reminder to pay the electricity bill today.")).fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText("Info BD").assertExists()
        compose.onNodeWithText("Tulu").assertDoesNotExist()
        compose.onNodeWithText("Reminder to pay the electricity bill today.").performClick()
        compose.onNodeWithText("Please pay the electricity bill today.").assertExists()
    }

    @Test fun homeMicIsHoldToSpeak() {
        compose.setContent { BossTheme { HoldToTalkBar {} } }
        compose.onNodeWithText("Hold to speak").assertExists()
    }
}
