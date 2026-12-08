package app.vigil.signer.logic

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PinBufferTest {
  @Test
  fun `taking hands over a copy and clears the buffer`() {
    val buffer = PinBuffer()
    "4829".forEach { buffer.append(it.code.toByte()) }
    val taken = buffer.take()
    assertArrayEquals("4829".toByteArray(), taken)
    assertEquals(0, buffer.length)
    assertEquals(0, buffer.take().size)
    taken.wipe()
    assertTrue(taken.all { it == 0.toByte() })
  }

  @Test
  fun `backspace removes the last character and is safe when empty`() {
    val buffer = PinBuffer()
    buffer.backspace()
    buffer.append(1)
    buffer.append(2)
    buffer.backspace()
    assertArrayEquals(byteArrayOf(1), buffer.take())
  }

  @Test
  fun `it refuses input beyond its capacity`() {
    val buffer = PinBuffer(capacity = 2)
    assertTrue(buffer.append(1))
    assertTrue(buffer.append(2))
    assertFalse(buffer.append(3))
    assertEquals(2, buffer.length)
  }

  @Test
  fun `withWiped clears the secret even when the block throws`() {
    val secret = byteArrayOf(1, 2, 3)
    runCatching { withWiped(secret) { error("boom") } }
    assertTrue(secret.all { it == 0.toByte() })
  }
}
