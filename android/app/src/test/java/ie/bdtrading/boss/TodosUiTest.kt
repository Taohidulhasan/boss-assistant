package ie.bdtrading.boss

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import ie.bdtrading.boss.ui.BossTheme
import ie.bdtrading.boss.ui.TodosScreen
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class, qualifiers = "w411dp-h900dp")
class TodosUiTest {
    @get:Rule val compose = createComposeRule()
    private val server = MockWebServer()

    @Before fun start() {
        server.dispatcher = object : Dispatcher() { override fun dispatch(request: RecordedRequest) = MockResponse().setBody("[]") }
        server.start(); Api.baseUrlOverride = server.url("").toString().trimEnd('/'); Api.tokenOverride = "t"
    }
    @After fun stop() { Api.baseUrlOverride = null; Api.tokenOverride = null; server.shutdown() }

    @Test fun addTaskDialogOpens() {
        compose.setContent { BossTheme { TodosScreen {} } }
        compose.waitUntil(10_000) { compose.onAllNodes(androidx.compose.ui.test.hasText("Nothing to do", substring = true)).fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText("Add task").performClick()
        compose.onNodeWithText("New task").assertExists()
        compose.onNodeWithText("What needs doing").performTextInput("Order boxes")
        compose.onNodeWithText("Urgent").assertExists()
        compose.onNodeWithText("Cancel").performClick()
        compose.onNodeWithText("New task").assertDoesNotExist()
    }
}
