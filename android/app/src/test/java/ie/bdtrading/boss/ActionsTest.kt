package ie.bdtrading.boss

import org.junit.Assert.assertEquals
import org.junit.Test

class ActionsTest {
    @Test fun irishMobileBecomesInternational() = assertEquals("353871234567", Actions.whatsappNumber("087 123 4567"))
    @Test fun plusNumberKept() = assertEquals("353871234567", Actions.whatsappNumber("+353 87 123 4567"))
    @Test fun doubleZeroPrefix() = assertEquals("+447700900123", Actions.cleanPhone("0044 7700 900123"))
    @Test fun ukNumberWithPlus() = assertEquals("447700900123", Actions.whatsappNumber("+44 7700 900123"))
    @Test fun dialKeepsLocal() = assertEquals("0871234567", Actions.cleanPhone("(087) 123-4567"))
}
