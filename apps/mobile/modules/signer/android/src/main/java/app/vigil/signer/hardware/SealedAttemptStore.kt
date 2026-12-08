package app.vigil.signer.hardware

import app.vigil.signer.logic.AttemptRecord
import app.vigil.signer.logic.AttemptStore
import java.nio.ByteBuffer

/** The attempt counter as one wrapped file, so it can neither be read nor forged without the device key. */
class SealedAttemptStore(private val files: BlobFiles, private val wrapper: Wrapper) : AttemptStore {
  override fun read(): AttemptRecord? {
    val wrapped = files.read(NAME) ?: return null
    val buffer = ByteBuffer.wrap(wrapper.unwrap(wrapped))
    val attempts = buffer.int
    val startedAt = buffer.long
    val bootId = ByteArray(buffer.get().toInt() and 0xff).also(buffer::get)
    return AttemptRecord(attempts, startedAt, String(bootId, Charsets.UTF_8))
  }

  override fun write(record: AttemptRecord) {
    val boot = record.bootId.toByteArray(Charsets.UTF_8)
    require(boot.size <= MAX_BOOT_ID) { "boot id too long" }
    val buffer = ByteBuffer.allocate(Int.SIZE_BYTES + Long.SIZE_BYTES + 1 + boot.size)
    buffer.putInt(record.attempts).putLong(record.startedAtMillis).put(boot.size.toByte()).put(boot)
    files.writeAll(mapOf(NAME to wrapper.wrap(buffer.array())))
  }

  private companion object {
    const val NAME = "attempts.record"
    const val MAX_BOOT_ID = 64
  }
}
