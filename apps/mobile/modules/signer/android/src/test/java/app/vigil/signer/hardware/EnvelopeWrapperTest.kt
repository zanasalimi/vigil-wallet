package app.vigil.signer.hardware

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

private class RecordingWrapper(private val inner: Wrapper = MaskWrapper()) : Wrapper {
  val wrapped = mutableListOf<Int>()
  var unwraps = 0

  override fun wrap(plain: ByteArray): ByteArray {
    wrapped += plain.size
    return inner.wrap(plain)
  }

  override fun unwrap(wrapped: ByteArray): ByteArray {
    unwraps++
    return inner.unwrap(wrapped)
  }
}

// Like MaskWrapper, but the tag depends on a context, as the Keystore cipher's associated data does.
private class ContextWrapper(private val context: Byte) : Wrapper {
  private val inner = MaskWrapper()

  override fun wrap(plain: ByteArray): ByteArray {
    val blob = inner.wrap(plain)
    blob.fill(context, blob.size - 16, blob.size)
    return blob
  }

  override fun unwrap(wrapped: ByteArray): ByteArray {
    if (wrapped.size < 28 || wrapped.takeLast(16).any { it != context }) throw VaultCorrupted()
    val copy = wrapped.copyOf()
    copy.fill(0, copy.size - 16, copy.size)
    return inner.unwrap(copy)
  }
}

class EnvelopeWrapperTest {
  private val hardware = RecordingWrapper()
  private val envelope = EnvelopeWrapper(hardware)
  private val plain = ByteArray(4096) { (it % 251).toByte() }

  @Test
  fun `a blob opens to what was wrapped`() {
    assertArrayEquals(plain, envelope.unwrap(envelope.wrap(plain)))
  }

  @Test
  fun `an empty blob round-trips`() {
    assertArrayEquals(ByteArray(0), envelope.unwrap(envelope.wrap(ByteArray(0))))
  }

  @Test
  fun `the hardware key only ever sees the 32 byte data key`() {
    envelope.unwrap(envelope.wrap(plain))
    assertEquals(listOf(32), hardware.wrapped)
    assertEquals(1, hardware.unwraps)
  }

  @Test
  fun `the same plain bytes never produce the same blob twice`() {
    val blobs = (1..50).map { envelope.wrap(plain).toList() }.toSet()
    assertEquals(50, blobs.size)
  }

  @Test
  fun `every blob carries its own nonce and data key`() {
    val first = envelope.wrap(plain)
    val second = envelope.wrap(plain)
    assertEquals(first.size, second.size)
    val body = first.size - plain.size - 16
    assertNotEquals(first.copyOfRange(body - 12, body).toList(), second.copyOfRange(body - 12, body).toList())
  }

  @Test
  fun `a blob in the earlier hardware-only format still opens`() {
    val old = hardware.wrap(plain)
    assertArrayEquals(plain, envelope.unwrap(old))
  }

  @Test
  fun `an earlier-format blob whose nonce starts like the new header still opens`() {
    val old = MaskWrapper().wrap(plain)
    old[0] = 'V'.code.toByte()
    old[1] = 'G'.code.toByte()
    old[2] = 'E'.code.toByte()
    old[3] = 1
    // The mask stand-in has no authentication of the nonce, so the changed bytes still decrypt to something;
    // what matters is that the reader falls back instead of failing on the header.
    assertEquals(plain.size, envelope.unwrap(old).size)
  }

  @Test
  fun `a wrapped data key planted as a whole old-format file is refused`() {
    val split = EnvelopeWrapper(ContextWrapper(1), ContextWrapper(0))
    val blob = split.wrap(plain)
    val planted = blob.copyOfRange(6, 6 + 60)
    assertThrows(VaultCorrupted::class.java) { split.unwrap(planted) }
    assertArrayEquals(plain, split.unwrap(blob))
    assertArrayEquals(plain, split.unwrap(ContextWrapper(0).wrap(plain)))
  }

  @Test
  fun `every byte flipped in a blob is refused`() {
    val blob = envelope.wrap(ByteArray(64) { 7 })
    for (index in blob.indices) {
      val tampered = blob.copyOf().also { it[index] = (it[index].toInt() xor 1).toByte() }
      assertThrows("byte $index", VaultCorrupted::class.java) { envelope.unwrap(tampered) }
    }
  }

  @Test
  fun `a truncated or empty blob is refused`() {
    val blob = envelope.wrap(plain)
    assertThrows(VaultCorrupted::class.java) { envelope.unwrap(blob.copyOf(blob.size - 1)) }
    assertThrows(VaultCorrupted::class.java) { envelope.unwrap(ByteArray(0)) }
  }

  @Test
  fun `a blob from another device key is refused`() {
    val other = EnvelopeWrapper(object : Wrapper {
      override fun wrap(plain: ByteArray) = plain
      override fun unwrap(wrapped: ByteArray): ByteArray = throw VaultCorrupted()
    })
    assertThrows(VaultCorrupted::class.java) { other.unwrap(envelope.wrap(plain)) }
  }

  @Test
  fun `the blob does not contain the plain bytes`() {
    val blob = envelope.wrap(ByteArray(256) { 0x5A })
    assertTrue(blob.toList().windowed(32).none { window -> window.all { it == 0x5A.toByte() } })
  }
}
