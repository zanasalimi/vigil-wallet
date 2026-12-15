package app.vigil.signer.hardware

import app.vigil.signer.logic.AttemptRecord
import app.vigil.signer.logic.PasswordStamp
import java.nio.ByteBuffer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

private class MemoryFiles : BlobFiles {
  val files = linkedMapOf<String, ByteArray>()

  override fun read(name: String) = files[name]

  override fun writeAll(blobs: Map<String, ByteArray>) {
    files.putAll(blobs)
  }

  override fun delete(name: String) {
    files.remove(name)
  }

  override fun names() = files.keys.sorted()
}

private object PlainWrapper : Wrapper {
  override fun wrap(plain: ByteArray) = plain.copyOf()

  override fun unwrap(wrapped: ByteArray) = wrapped.copyOf()
}

class SealedAttemptStoreTest {
  private val files = MemoryFiles()
  private val store = SealedAttemptStore(files, PlainWrapper)

  @Test
  fun `a missing record reads as missing`() {
    assertNull(store.read())
  }

  @Test
  fun `a record with a password stamp comes back as written`() {
    val record = AttemptRecord(3, 42, "17", PasswordStamp(1_700_000_000_000, 9_000, "17"), 2)
    store.write(record)
    assertEquals(record, store.read())
  }

  @Test
  fun `a record without a stamp comes back without one`() {
    val record = AttemptRecord(0, 0, "4")
    store.write(record)
    assertEquals(record, store.read())
  }

  @Test
  fun `a record written before the stamp existed reads as never stamped`() {
    val boot = "9".toByteArray()
    val old = ByteBuffer.allocate(Int.SIZE_BYTES + Long.SIZE_BYTES + 1 + boot.size)
      .putInt(5).putLong(77).put(boot.size.toByte()).put(boot).array()
    files.writeAll(mapOf("attempts.record" to old))
    assertEquals(AttemptRecord(5, 77, "9"), store.read())
  }
}
