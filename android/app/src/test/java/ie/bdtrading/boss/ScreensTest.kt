package ie.bdtrading.boss

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.printToString
import androidx.compose.ui.semantics.getOrNull
import androidx.test.core.app.ApplicationProvider
import ie.bdtrading.boss.ui.BossTheme
import kotlinx.coroutines.runBlocking
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Opens every screen of the real app UI (Robolectric) against the real server + fake dashboard,
 * and checks each one loads data without crashing. Runs only with e2e/run.sh.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class, qualifiers = "w411dp-h2400dp")
class ScreensTest {
    @get:Rule val compose = createComposeRule()
    private val url = System.getenv("BOSS_E2E_URL")

    @Before fun login() {
        assumeTrue("set BOSS_E2E_URL to run", !url.isNullOrBlank())
        Store.init(ApplicationProvider.getApplicationContext())
        val token = runBlocking { Api.login(url!!, System.getenv("BOSS_E2E_PASSWORD")) }
        Store.serverUrl = url!!; Store.token = token
        Api.baseUrlOverride = null; Api.tokenOverride = null
        runBlocking {
            Api.post("/api/settings/sage", kotlinx.serialization.json.buildJsonObject {
                put("url", kotlinx.serialization.json.JsonPrimitive(System.getenv("BOSS_E2E_DASH"))); put("username", kotlinx.serialization.json.JsonPrimitive("assistant")); put("password", kotlinx.serialization.json.JsonPrimitive("pw"))
            })
        }
        Nav.loggedIn.value = true; Nav.home()
    }

    private fun waitFor(text: String, substring: Boolean = true) {
        try {
            compose.waitUntil(20_000) { compose.onAllNodesWithText(text, substring = substring).fetchSemanticsNodes().isNotEmpty() }
        } catch (e: Throwable) {
            val tree = runCatching { compose.onAllNodes(androidx.compose.ui.test.isRoot()).fetchSemanticsNodes().joinToString("\n----\n") { n -> n.config.toString().take(300) + " children=" + n.children.size } + "\n" + compose.onAllNodes(androidx.compose.ui.test.hasText("", substring = true)).fetchSemanticsNodes().take(80).joinToString(" | ") { n -> n.config.getOrNull(androidx.compose.ui.semantics.SemanticsProperties.Text)?.joinToString().orEmpty() } }.getOrElse { "no tree: $it" }
            throw AssertionError("Didn't find \"$text\" on screen ${Nav.stack.lastOrNull()}. Screen shows:\n$tree", e)
        }
    }

    private fun open(screen: String) = compose.runOnIdle { Nav.home(); Nav.go(screen) }

    @Test fun allScreensOpen() {
        compose.setContent { BossTheme { App() } }
        waitFor("Ask for Payment")
        compose.onNodeWithText("Call Customer").assertExists()

        open("payments"); waitFor("Royal Spice, Indian"); waitFor("A1 Asian Foods")
        compose.onAllNodesWithText("Statement")[0].performClick()
        waitFor("Send on WhatsApp") // statement fetched from the dashboard, ready for the boss to check
        compose.onNodeWithText("Send on WhatsApp").performClick()
        waitFor("Send on WhatsApp?") // confirm step before anything goes out
        compose.onNodeWithText("Cancel").performClick()

        open("calls"); waitFor("to call")
        compose.onAllNodesWithText("Log")[0].performClick(); waitFor("How did the call with")
        compose.onNodeWithText("No answer").performClick(); waitFor("No answer, try again soon")
        open("todos"); waitFor("Add task"); compose.onNodeWithText("Add task").performClick(); waitFor("New task"); compose.onNodeWithText("Cancel").performClick()
        open("reminders"); waitFor("New reminder")
        compose.onNodeWithText("New reminder").performClick(); waitFor("Remind me to")
        compose.onNodeWithText("Remind me to…").performTextInput("Ring the bank")
        compose.onNodeWithText("Save").performClick(); waitFor("Ring the bank")
        open("whatsapp"); waitFor("A1 Asian Foods"); waitFor("Waiting (1)")
        compose.onNodeWithText("Rewrite").performClick(); waitFor("How should I change it")
        open("email"); waitFor("Email requests")
        open("settings"); waitFor("Connections"); waitFor("Claude API key")
        open("voice"); waitFor("What do you need?")
        compose.onNodeWithText("“Who owes us money?”").performClick()
        waitFor("customers owe")
    }
}
