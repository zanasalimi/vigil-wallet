package app.vigil.signer.logic

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class HoldGestureTest {
  private val hold = HoldGesture()

  @Test
  fun `completes only after the full hold`() {
    hold.press(1_000)
    assertFalse(hold.completed(2_199))
    assertTrue(hold.completed(2_200))
  }

  @Test
  fun `completion is reported once`() {
    hold.press(0)
    assertTrue(hold.completed(1_200))
    assertFalse(hold.completed(1_300))
  }

  @Test
  fun `an early release abandons the hold`() {
    hold.press(0)
    hold.release()
    assertFalse(hold.completed(5_000))
    assertEquals(0f, hold.progress(5_000), 0f)
  }

  @Test
  fun `progress is a fraction of the duration`() {
    hold.press(100)
    assertEquals(0.5f, hold.progress(700), 0.001f)
    assertEquals(1f, hold.progress(9_000), 0f)
  }
}
