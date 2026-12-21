package ie.bdtrading.boss

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class JsonTest {
    private val j = Json.parseToJsonElement("""{"a":"x","n":"1,234.5","i":3,"b":true,"z":null,"o":{"k":"v"},"l":[1,2]}""")

    @Test fun reads() {
        assertEquals("x", j.str("a"))
        assertEquals(1234.5, j.num("n"), 0.001)
        assertEquals(3, j.int("i"))
        assertTrue(j.bool("b"))
        assertEquals("v", j.obj("o").str("k"))
        assertEquals(2, j.arr("l").size)
    }

    @Test fun missingOrNullNeverCrashes() {
        assertEquals("d", j.str("z", "d"))
        assertEquals("", j.str("nope"))
        assertEquals(0, j.int("a"))
        assertFalse(j.has("z"))
        assertEquals(0, j.arr("a").size)
        assertEquals("", null.str("x"))
        assertEquals("", j.obj("missing").str("k"))
    }
}
