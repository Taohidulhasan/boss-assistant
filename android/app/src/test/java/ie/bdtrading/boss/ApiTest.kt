package ie.bdtrading.boss

import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test

class ApiTest {
    private lateinit var server: MockWebServer

    @Before fun start() { server = MockWebServer(); server.start(); Api.baseUrlOverride = server.url("").toString().trimEnd('/') }
    @After fun stop() { Api.baseUrlOverride = null; server.shutdown() }

    @Test fun getParsesJson() = runTest {
        server.enqueue(MockResponse().setBody("""{"whatsapp":2,"profileName":"Syed"}"""))
        val r = Api.get("/api/home")
        assertEquals(2, r.int("whatsapp"))
        assertEquals("/api/home", server.takeRequest().path)
    }

    @Test fun postSendsBody() = runTest {
        server.enqueue(MockResponse().setBody("""{"ok":true}"""))
        Api.post("/api/command", buildJsonObject { put("text", "who owes us money") })
        val req = server.takeRequest()
        assertEquals("POST", req.method)
        assertTrue(req.body.readUtf8().contains("who owes us money"))
    }

    @Test fun serverErrorMessageShown() = runTest {
        server.enqueue(MockResponse().setResponseCode(400).setBody("""{"error":"No email account connected."}"""))
        try { Api.post("/api/tasks/1/approve"); fail("should throw") } catch (e: ApiException) {
            assertEquals("No email account connected.", e.message); assertEquals(400, e.status)
        }
    }

    @Test fun loggedOutMessage() = runTest {
        server.enqueue(MockResponse().setResponseCode(401).setBody("nope"))
        try { Api.get("/api/home"); fail("should throw") } catch (e: ApiException) { assertEquals("Please log in again.", e.message) }
    }

    @Test fun droppedConnectionIsRetried() = runTest {
        server.enqueue(MockResponse().setSocketPolicy(okhttp3.mockwebserver.SocketPolicy.DISCONNECT_AT_START))
        server.enqueue(MockResponse().setBody("""{"calls":82}"""))
        assertEquals(82, Api.get("/api/home").int("calls"))
    }

    @Test fun unreachableServerIsFriendly() = runTest {
        server.shutdown()
        try { Api.get("/api/home"); fail("should throw") } catch (e: ApiException) { assertTrue(e.message!!.startsWith("Can't reach the assistant")) }
    }
}
