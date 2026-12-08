package app.vigil.signer.logic

import android.view.MotionEvent
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class OverlayTest {
  @Test
  fun `a touch through a covering window is obscured`() {
    assertTrue(Overlay.isObscured(MotionEvent.FLAG_WINDOW_IS_OBSCURED))
  }

  @Test
  fun `a touch through a partly covering window is obscured`() {
    assertTrue(Overlay.isObscured(MotionEvent.FLAG_WINDOW_IS_PARTIALLY_OBSCURED))
    assertTrue(Overlay.isObscured(MotionEvent.FLAG_WINDOW_IS_PARTIALLY_OBSCURED or 0x8))
  }

  @Test
  fun `a clean touch is not`() {
    assertFalse(Overlay.isObscured(0))
    assertFalse(Overlay.isObscured(0x8))
  }
}
