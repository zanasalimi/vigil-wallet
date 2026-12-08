package app.vigil.signer.logic

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class EncodingTest {
  @Test
  fun `hex round trips and refuses anything not lowercase and even`() {
    assertArrayEquals(byteArrayOf(0, 15, -1), Encoding.hex("000fff"))
    assertEquals("000fff", Encoding.toHex(byteArrayOf(0, 15, -1)))
    listOf("0F", "0x00", "abc", "zz", " 00").forEach { assertNull(it, Encoding.hex(it)) }
    assertArrayEquals(ByteArray(0), Encoding.hex(""))
  }

  @Test
  fun `base64 follows RFC 4648 vectors`() {
    mapOf("" to "", "Zg==" to "f", "Zm8=" to "fo", "Zm9v" to "foo", "Zm9vYg==" to "foob", "Zm9vYmE=" to "fooba", "Zm9vYmFy" to "foobar")
      .forEach { (encoded, plain) ->
        assertArrayEquals(encoded, plain.toByteArray(), Encoding.base64(encoded))
      }
  }

  @Test
  fun `base64 encodes what it decodes`() {
    mapOf("" to "", "Zg==" to "f", "Zm8=" to "fo", "Zm9v" to "foo", "Zm9vYg==" to "foob").forEach { (encoded, plain) ->
      assertEquals(encoded, Encoding.toBase64(plain.toByteArray()))
    }
    val all = ByteArray(256) { it.toByte() }
    assertArrayEquals(all, Encoding.base64(Encoding.toBase64(all)))
  }

  @Test
  fun `base64 refuses bad length, alphabet and padding`() {
    listOf("Zg=", "Zg", "Zm9v=", "Zg===", "Zm 9", "Zm9-", "=Zm9", "Zm=v").forEach { assertNull(it, Encoding.base64(it)) }
  }

  @Test
  fun `u64 is plain decimal within range`() {
    assertEquals(0uL, Encoding.u64("0"))
    assertEquals(11155111uL, Encoding.u64("11155111"))
    assertEquals(ULong.MAX_VALUE, Encoding.u64("18446744073709551615"))
    listOf("", "-1", "01", "+1", "1.0", "1e3", "18446744073709551616", " 1", "١").forEach { assertNull(it, Encoding.u64(it)) }
  }
}
