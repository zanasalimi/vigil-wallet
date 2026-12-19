package app.vigil.signer.logic

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class HoldsTest {
  @Test
  fun `the first hold switches it on and later ones do not`() {
    val holds = Holds()
    assertTrue(holds.take())
    assertFalse(holds.take())
    assertEquals(2, holds.count)
  }

  @Test
  fun `only the last release switches it off`() {
    val holds = Holds()
    holds.take()
    holds.take()
    assertFalse(holds.release())
    assertTrue(holds.release())
  }

  @Test
  fun `a release with nothing held changes nothing`() {
    val holds = Holds()
    assertFalse(holds.release())
    assertEquals(0, holds.count)
    assertTrue(holds.take())
  }
}
