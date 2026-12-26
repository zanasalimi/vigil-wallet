package app.vigil.signer.logic

import org.junit.Assert.assertEquals
import org.junit.Test

class BackupMeterTest {
  private fun score(text: String) = BackupMeter.score(text.toCharArray(), text.length)

  @Test
  fun `nothing typed scores nothing`() {
    assertEquals(0, score(""))
  }

  @Test
  fun `under ten characters never scores past the first bar`() {
    assertEquals(1, score("abc"))
    assertEquals(1, score("Ab1!Ab1!"))
  }

  @Test
  fun `ten lowercase letters are only easy to guess`() {
    assertEquals(2, score("abcdefghij"))
  }

  @Test
  fun `mixing letters with a capital or a digit adds a bar`() {
    assertEquals(3, score("abcdefghiJ"))
    assertEquals(3, score("abcdefghi1"))
  }

  @Test
  fun `a symbol or eighteen characters adds the last bar`() {
    assertEquals(4, score("abcdefghiJ!"))
    assertEquals(2, score("abcdefghijklmnopq"))
    assertEquals(3, score("abcdefghijklmnopqr"))
    assertEquals(4, score("abcdefghijklmnopqR"))
  }
}
