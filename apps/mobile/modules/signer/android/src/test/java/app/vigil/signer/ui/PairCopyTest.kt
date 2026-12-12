package app.vigil.signer.ui

import org.junit.Assert.assertEquals
import org.junit.Test

class PairCopyTest {
  @Test
  fun `the digits are shown in two groups of three`() {
    assertEquals("042 917", Copy.groupedCode("042917"))
  }

  @Test
  fun `a screen reader reads each digit on its own with a pause between the groups`() {
    assertEquals("0 4 2 , 9 1 7", Copy.spokenCode("042917"))
  }

  @Test
  fun `anything that is not six digits is shown as it is`() {
    assertEquals("12", Copy.groupedCode("12"))
  }
}
