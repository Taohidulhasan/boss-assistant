package ie.bdtrading.boss

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.printToString
import androidx.compose.ui.test.performSemanticsAction
import ie.bdtrading.boss.ui.BossTheme
import ie.bdtrading.boss.ui.CallsScreen
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.util.concurrent.CopyOnWriteArrayList

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class, qualifiers = "w411dp-h900dp")
class CallsUiTest {
    @get:Rule val compose = createComposeRule()
    private val server = MockWebServer()
    private val posts = CopyOnWriteArrayList<String>()

    @Before fun start() {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                if (request.method == "POST") { posts.add(request.path + " " + request.body.readUtf8()); return MockResponse().setBody("""{"ok":true}""") }
                val state = if (posts.isEmpty()) "to_call" else "waiting"
                return MockResponse().setBody("""{"routes":[{"id":"d1","name":"Dublin Monday","done":0,"customers":[{"key":"a:NABAEXP","name":"Fultoli Express","phone":"0871112021","state":"$state","blink":${state == "to_call"},"last":${if (posts.isEmpty()) "null" else """{"outcome":"no_answer"}"""}}]}],"toCall":1,"done":0,"total":1}""")
            }
        }
        server.start(); Api.baseUrlOverride = server.url("").toString().trimEnd('/'); Api.tokenOverride = "t"
    }
    @After fun stop() { Api.baseUrlOverride = null; Api.tokenOverride = null; server.shutdown() }

    @Test fun logNoAnswer() {
        compose.setContent { BossTheme { CallsScreen {} } }
        compose.waitUntil(10_000) { compose.onAllNodesWithText("Fultoli Express").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText("Log").performClick()
        compose.onNodeWithText("How did the call", substring = true).assertExists()
        compose.onNodeWithText("No answer").performClick()
        compose.waitForIdle()
        val stillOpen = compose.onAllNodesWithText("How did the call", substring = true).fetchSemanticsNodes().isNotEmpty()
        assert(!stillOpen) { "sheet still open after tap" }
        compose.waitUntil(10_000) { posts.isNotEmpty() }
        assertEquals(1, posts.size)
        assert(posts[0].startsWith("/api/calls/a%3ANABAEXP ")) { posts[0] }
        assert(posts[0].contains("no_answer")) { posts[0] }
        compose.waitUntil(10_000) { compose.onAllNodesWithText("No answer, try again soon").fetchSemanticsNodes().isNotEmpty() }
    }
}
