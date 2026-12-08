package app.vigil.signer.logic

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class DateTextTest {
  @Test
  fun `writes a unix time as a UTC date`() {
    assertEquals("1 Jan 1970, 00:00 UTC", DateText.format(0uL))
    assertEquals("29 Feb 2024, 23:59 UTC", DateText.format(1_709_251_199uL))
    assertEquals("8 Dec 2026, 14:03 UTC", DateText.format(1_796_738_580uL))
  }

  @Test
  fun `a saturated expiry is no date at all`() {
    assertNull(DateText.format(ULong.MAX_VALUE))
  }
}
