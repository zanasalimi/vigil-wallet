package app.vigil.signer.logic

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SheetLayoutTest {
  @Test
  fun `the sheet rides above the keyboard when it is taller than the navigation bar`() {
    assertEquals(820, SheetLayout.bottomInset(navigationBar = 48, keyboard = 820))
  }

  @Test
  fun `the sheet clears the navigation bar when the keyboard is closed`() {
    assertEquals(48, SheetLayout.bottomInset(navigationBar = 48, keyboard = 0))
  }

  @Test
  fun `a negative inset never pushes the sheet down`() {
    assertEquals(0, SheetLayout.bottomInset(navigationBar = -4, keyboard = -9))
  }

  @Test
  fun `a tall sheet keeps clear of the status bar`() {
    assertEquals(88, SheetLayout.topClearance(statusBar = 72, gap = 16))
    assertEquals(16, SheetLayout.topClearance(statusBar = -1, gap = 16))
  }

  @Test
  fun `a drag of a third of the sheet or more closes it`() {
    assertTrue(SheetLayout.shouldDismiss(drag = 175f, velocity = 0f, height = 500f))
    assertFalse(SheetLayout.shouldDismiss(drag = 174f, velocity = 0f, height = 500f))
  }

  @Test
  fun `a quick downward flick closes it`() {
    assertTrue(SheetLayout.shouldDismiss(drag = 10f, velocity = 1200f, height = 500f))
    assertFalse(SheetLayout.shouldDismiss(drag = 10f, velocity = 1199f, height = 500f))
  }

  @Test
  fun `an upward or zero drag never closes it`() {
    assertFalse(SheetLayout.shouldDismiss(drag = 0f, velocity = 5000f, height = 500f))
    assertFalse(SheetLayout.shouldDismiss(drag = -300f, velocity = 5000f, height = 500f))
  }
}
