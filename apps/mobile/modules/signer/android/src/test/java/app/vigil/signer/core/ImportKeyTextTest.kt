package app.vigil.signer.core

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ImportKeyTextTest {
  private val digits = "0123456789abcdefABCDEF00112233445566778899aabbccddeeff0011223344".take(64)
  private val expected = ByteArray(32) { i -> digits.substring(2 * i, 2 * i + 2).toInt(16).toByte() }

  private fun parse(text: String) = ImportKeyText.parse(text.toByteArray(Charsets.US_ASCII))

  @Test
  fun `64 hex digits are the key`() {
    assertArrayEquals(expected, parse(digits))
  }

  @Test
  fun `a 0x prefix and the whitespace a paste brings are accepted`() {
    assertArrayEquals(expected, parse("0x$digits"))
    assertArrayEquals(expected, parse("0X$digits"))
    assertArrayEquals(expected, parse("  $digits\r\n"))
  }

  @Test
  fun `anything else is no key`() {
    assertNull(parse(""))
    assertNull(parse(digits.drop(1)))
    assertNull(parse(digits + "0"))
    assertNull(parse(digits.replaceRange(10, 11, "g")))
    assertNull(parse("0x0x$digits"))
    assertNull(parse(digits.substring(0, 31) + " " + digits.substring(32)))
    assertNull(parse("x$digits".take(64)))
  }

  private fun malformed(text: String) = ImportKeyText.hasNonHex(text.toByteArray(Charsets.US_ASCII))

  @Test
  fun `a character that can never be part of a key is called out while typing`() {
    assertTrue(malformed("zzz"))
    assertTrue(malformed("0x12g4"))
    assertTrue(malformed(digits.replaceRange(10, 11, "-")))
  }

  @Test
  fun `a short or unfinished key is not malformed, only incomplete`() {
    assertFalse(malformed(""))
    assertFalse(malformed("0x"))
    assertFalse(malformed("0x12ab"))
    assertFalse(malformed("  $digits\r\n"))
  }
}
