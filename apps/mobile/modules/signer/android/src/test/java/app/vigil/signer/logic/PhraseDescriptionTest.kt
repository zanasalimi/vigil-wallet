package app.vigil.signer.logic

import app.vigil.signer.ui.Copy
import org.junit.Assert.assertEquals
import org.junit.Test

class PhraseDescriptionTest {
  @Test
  fun `a word is described by its place and state, not its text`() {
    assertEquals("Word 3, filled", Copy.wordFilled(3))
    assertEquals("Word 12, typing", Copy.wordTyping(12))
  }
}
