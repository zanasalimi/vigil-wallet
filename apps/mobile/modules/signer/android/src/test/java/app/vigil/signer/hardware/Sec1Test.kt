package app.vigil.signer.hardware

import app.vigil.signer.core.SlotLetter
import java.math.BigInteger
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class Sec1Test {
  @Test
  fun `coordinates are padded to 32 bytes behind the 0x04 tag`() {
    val point = Sec1.uncompressed(BigInteger.ONE, BigInteger.valueOf(256))
    assertEquals(65, point.size)
    assertEquals(0x04, point[0].toInt())
    assertEquals(1, point[32].toInt())
    assertEquals(1, point[63].toInt())
    assertEquals(0, point[64].toInt())
  }

  @Test
  fun `a leading sign byte from BigInteger is dropped`() {
    val high = BigInteger(1, ByteArray(32) { -1 })
    val point = Sec1.uncompressed(high, high)
    assertArrayEquals(ByteArray(32) { -1 }, point.copyOfRange(1, 33))
  }

  @Test
  fun `a value wider than the curve is refused`() {
    assertThrows(IllegalArgumentException::class.java) { Sec1.uncompressed(BigInteger.ONE.shiftLeft(256), BigInteger.ONE) }
    assertThrows(IllegalArgumentException::class.java) { Sec1.uncompressed(BigInteger.valueOf(-1), BigInteger.ONE) }
  }

  @Test
  fun `bio entries split and join without mixing slots`() {
    val a = ByteArray(BioBlob.KEY_BYTES) { 1 }
    val b = ByteArray(BioBlob.KEY_BYTES) { 2 }
    val plaintext = BioBlob.plaintext(a, b)
    assertArrayEquals(a, BioBlob.key(plaintext, SlotLetter.A))
    assertArrayEquals(b, BioBlob.key(plaintext, SlotLetter.B))
  }

  @Test
  fun `the bio file is one sealed ciphertext padded to a fixed size`() {
    val sealed = ByteArray(BioBlob.SEALED_BYTES) { it.toByte() }
    val blob = BioBlob.compose(sealed, ByteArray(BioBlob.SIZE - BioBlob.SEALED_BYTES))
    assertEquals(BioBlob.SIZE, blob.size)
    assertArrayEquals(sealed.copyOfRange(0, 12), BioBlob.nonce(blob))
    assertEquals(BioBlob.PLAINTEXT_BYTES + BioBlob.TAG_BYTES, BioBlob.ciphertext(blob).size)
    assertThrows(IllegalArgumentException::class.java) { BioBlob.compose(sealed, ByteArray(3)) }
  }
}
