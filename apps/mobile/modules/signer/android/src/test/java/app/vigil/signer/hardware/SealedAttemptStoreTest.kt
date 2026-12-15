package app.vigil.signer.hardware

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

private object FlippingWrapper : Wrapper {
  override fun wrap(plain: ByteArray) = ByteArray(plain.size) { (plain[it].toInt() xor 0x5a).toByte() }

  override fun unwrap(wrapped: ByteArray) = wrap(wrapped)
}

class SealedAttemptStoreTest {
  private val files = MemoryFiles()
  private val store = SealedAttemptStore(files, FlippingWrapper)

  @Test
  fun `a missing record reads as missing`() {
    assertNull(store.read())
  }

  @Test
  fun `the state comes back as written and is stored wrapped`() {
    val state = ByteArray(47) { it.toByte() }
    store.write(state)
    assertArrayEquals(state, store.read())
    assertFalse(state.contentEquals(files.read("attempts.record")))
  }

  @Test
  fun `the record keeps the name of the counter it replaces`() {
    store.write(byteArrayOf(1))
    assertEquals(listOf("attempts.record"), files.names())
  }
}
