package app.vigil.signer.logic

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PasswordRulesTest {
  private fun check(text: String, settable: Boolean = true, score: Int = 4) =
    PasswordRules.check(text.toCharArray(), text.length, settable, score)

  @Test
  fun `characters are counted as code points, not UTF-16 units`() {
    val text = "ab🔒c"
    assertEquals(4, PasswordRules.characters(text.toCharArray(), text.length))
  }

  @Test
  fun `only the typed part of the buffer is counted`() {
    assertEquals(3, PasswordRules.characters("abcdef".toCharArray(), 3))
  }

  @Test
  fun `the length rule needs ten to sixty four characters`() {
    assertFalse(check("a".repeat(9)).longEnough)
    assertTrue(check("a".repeat(10)).longEnough)
    assertTrue(check("a".repeat(64)).longEnough)
    assertFalse(check("a".repeat(65)).longEnough)
  }

  @Test
  fun `the common rule follows the core's answer`() {
    assertTrue(check("correct horse", settable = true).notCommon)
    assertFalse(check("password1234", settable = false).notCommon)
  }

  @Test
  fun `a password is acceptable only when both rules are met`() {
    assertTrue(check("correct horse").acceptable)
    assertFalse(check("short").acceptable)
    assertFalse(check("password1234", settable = false).acceptable)
  }

  @Test
  fun `too short comes first, then a refused password reads weak`() {
    assertEquals(PasswordStrength.TooShort, check("abc").strength)
    assertEquals(PasswordStrength.TooShort, check("abc", settable = false).strength)
    assertEquals(PasswordStrength.Weak, check("password1234", settable = false).strength)
  }

  @Test
  fun `accepted passwords are weak, okay or strong by the core's score`() {
    assertEquals(PasswordStrength.Weak, check("password1234x", score = 0).strength)
    assertEquals(PasswordStrength.Weak, check("abcdefghijklmno", score = 2).strength)
    assertEquals(PasswordStrength.Okay, check("abcdefghijklmno", score = 3).strength)
    assertEquals(PasswordStrength.Strong, check("abcdefghijklmno", score = 4).strength)
  }

  @Test
  fun `a refused password reads weak whatever its score`() {
    assertEquals(PasswordStrength.Weak, check("aaaaaaaaaaaa", settable = false, score = 4).strength)
  }
}
