package app.vigil.signer.logic

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class TwoStepConfirmTest {
  private val step = TwoStepConfirm(windowMillis = 5_000)

  @Test
  fun `the first activation only arms`() {
    assertFalse(step.activate(0))
    assertTrue(step.armed)
  }

  @Test
  fun `a second activation inside the window confirms once`() {
    step.activate(0)
    assertTrue(step.activate(5_000))
    assertFalse(step.armed)
    assertFalse("the next one starts over", step.activate(5_001))
  }

  @Test
  fun `a second activation after the window arms again instead of confirming`() {
    step.activate(0)
    assertFalse(step.activate(5_001))
    assertTrue(step.armed)
    assertTrue(step.activate(6_000))
  }

  @Test
  fun `disarming returns to the first step`() {
    step.activate(0)
    step.disarm()
    assertFalse(step.armed)
    assertFalse(step.activate(100))
  }

  @Test
  fun `the default window is the signing sheet's`() {
    assertTrue(TwoStepConfirm().activate(0).not())
    assertTrue(TwoStepConfirm.WINDOW_MILLIS == SheetController.ARM_WINDOW_MILLIS)
  }
}
