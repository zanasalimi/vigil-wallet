package app.vigil.signer.logic

import app.vigil.signer.ui.Copy
import org.junit.Assert.assertEquals
import org.junit.Test

class PhraseDescriptionTest {
  @Test
  fun `a chip is read by its place and its word`() {
    assertEquals("Word 3, apple", Copy.wordNamed(3, "apple"))
  }

  @Test
  fun `a word outside the list is read as such, not by colour alone`() {
    assertEquals("Word 12, nope, not in the list", Copy.wordUnknown(12, "nope"))
  }
}
