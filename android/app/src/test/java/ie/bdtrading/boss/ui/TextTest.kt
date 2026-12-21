package ie.bdtrading.boss.ui

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class TextTest {
    private fun j(s: String) = Json.parseToJsonElement(s)

    @Test fun paymentMessageUsesFirstName() {
        val t = paymentText("Tulu Ahmed", 1234.5)
        assertTrue(t, t.startsWith("Hi Tulu,"))
        assertTrue(t, t.contains("1,234.50"))
    }

    @Test fun paymentMessageWithoutAmount() = assertTrue(paymentText("", 0.0).startsWith("Hi there, just a friendly reminder that your account has an outstanding balance."))

    @Test fun channelOfTask() {
        assertEquals("whatsapp", taskChannel(j("""{"message":{"channel":"whatsapp"},"payload":{}}""")))
        assertEquals("email", taskChannel(j("""{"message":{"channel":"imap"},"payload":{}}""")))
        assertEquals("whatsapp", taskChannel(j("""{"message":null,"payload":{"channel":"whatsapp"}}""")))
        assertEquals("", taskChannel(j("""{"message":null,"payload":{}}""")))
    }

    @Test fun repliesForEachAnswer() {
        assertEquals("2 customers owe €1,500 in total.", spokenReply(j("""{"parsed":{},"debtors":{"count":2,"total":1500}}""")))
        assertEquals("Couldn't search", spokenReply(j("""{"parsed":{},"error":"Couldn't search"}""")))
        assertEquals("Calling Tulu?", spokenReply(j("""{"parsed":{},"phones":[{"name":"Tulu","phone":"087"}]}""")))
        assertTrue(spokenReply(j("""{"parsed":{"action":"unknown","reply_to_boss":""}}""")).startsWith("Sorry"))
        assertEquals("Nothing pending on insurance in the last 15 days of email.", spokenReply(j("""{"parsed":{},"insurance":{"days":15,"items":[{"status":"info_only"}]}}""")))
    }

    @Test fun parsesServerTimes() {
        assertTrue(parseInstant("2026-12-21T10:00:00.000Z") != null)
        assertTrue(parseInstant("2026-12-21 10:00:00") != null)
    }
}
