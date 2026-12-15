package app.vigil.signer.hardware

import app.vigil.signer.logic.AttemptRecord
import app.vigil.signer.logic.AttemptStore
import app.vigil.signer.logic.PasswordStamp
import java.nio.ByteBuffer

/** The attempt counter as one wrapped file, so it can neither be read nor forged without the device key. */
class SealedAttemptStore(private val files: BlobFiles, private val wrapper: Wrapper) : AttemptStore {
  override fun read(): AttemptRecord? {
    val wrapped = files.read(NAME) ?: return null
    val buffer = ByteBuffer.wrap(wrapper.unwrap(wrapped))
    val attempts = buffer.int
    val startedAt = buffer.long
    val bootId = buffer.text()
    // A record written before the password stamp existed ends here and reads as never stamped.
    if (!buffer.hasRemaining()) return AttemptRecord(attempts, startedAt, bootId)
    val present = buffer.get() == PRESENT
    val stamp = PasswordStamp(buffer.long, buffer.long, buffer.text())
    return AttemptRecord(attempts, startedAt, bootId, stamp.takeIf { present }, buffer.int)
  }

  override fun write(record: AttemptRecord) {
    val boot = record.bootId.bytes()
    val stampBoot = record.passwordAt?.bootId?.bytes() ?: ByteArray(0)
    val buffer = ByteBuffer.allocate(SIZE + boot.size + stampBoot.size)
    buffer.putInt(record.attempts).putLong(record.startedAtMillis).put(boot.size.toByte()).put(boot)
    val stamp = record.passwordAt
    if (stamp == null) {
      buffer.put(ABSENT).putLong(0).putLong(0).put(0)
    } else {
      buffer.put(PRESENT).putLong(stamp.wallMillis).putLong(stamp.elapsedMillis).put(stampBoot.size.toByte()).put(stampBoot)
    }
    buffer.putInt(record.biometricFailures)
    files.writeAll(mapOf(NAME to wrapper.wrap(buffer.array().copyOf(buffer.position()))))
  }

  private fun String.bytes(): ByteArray =
    toByteArray(Charsets.UTF_8).also { require(it.size <= MAX_BOOT_ID) { "boot id too long" } }

  private fun ByteBuffer.text(): String = String(ByteArray(get().toInt() and 0xff).also(::get), Charsets.UTF_8)

  private companion object {
    const val NAME = "attempts.record"
    const val MAX_BOOT_ID = 64
    const val PRESENT: Byte = 1
    const val ABSENT: Byte = 0

    /** Everything but the two boot ids: counts, times, lengths and the stamp marker. */
    const val SIZE = Int.SIZE_BYTES + Long.SIZE_BYTES + 1 + 1 + 2 * Long.SIZE_BYTES + 1 + Int.SIZE_BYTES
  }
}
