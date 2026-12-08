package app.vigil.signer.logic

import org.junit.Assert.assertEquals
import org.junit.Test

class PinRulesTest {
  private fun digits(text: String) = PinRules.check(PinKind.Digits, text.toByteArray())

  private fun passcode(text: String) = PinRules.check(PinKind.Passcode, text.toByteArray())

  @Test
  fun `a plain six digit PIN is valid`() {
    assertEquals(PinCheck.Valid, digits("482915"))
  }

  @Test
  fun `weak PINs are refused`() {
    listOf("111111", "000000", "123456", "234567", "654321", "987654", "123123", "121212", "112233", "445566")
      .forEach { assertEquals(it, PinCheck.Weak, digits(it)) }
  }

  @Test
  fun `near misses of the weak shapes are accepted`() {
    listOf("123457", "112234", "123124", "135792").forEach { assertEquals(it, PinCheck.Valid, digits(it)) }
  }

  @Test
  fun `wrong length or non digits are not a PIN`() {
    listOf("12345", "1234567", "12345a", "").forEach { assertEquals(it, PinCheck.BadCharacters, digits(it)) }
  }

  @Test
  fun `passcodes need eight to sixty four printable ASCII characters`() {
    assertEquals(PinCheck.Valid, passcode("correct horse 9!"))
    assertEquals(PinCheck.TooShort, passcode("short1!"))
    assertEquals(PinCheck.Valid, passcode("a".repeat(64)))
    assertEquals(PinCheck.BadCharacters, passcode("a".repeat(65)))
    assertEquals(PinCheck.BadCharacters, passcode("passéword1"))
    assertEquals(PinCheck.BadCharacters, passcode("tab\tseparated"))
  }
}
