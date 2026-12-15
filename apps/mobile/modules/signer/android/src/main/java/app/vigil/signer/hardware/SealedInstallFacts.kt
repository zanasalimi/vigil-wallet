package app.vigil.signer.hardware

import java.nio.ByteBuffer

/**
 * Facts about this install that no persona owns, wrapped under the device key like everything else.
 * For now the one fact is the set of device-check signals the person has already been told about,
 * so the warning shows once per set and not once per password.
 */
class SealedInstallFacts(private val files: BlobFiles, private val wrapper: Wrapper) {
  /** Null when nothing was saved, and also when the record cannot be opened, which shows the warning again. */
  fun warningSeen(): Int? =
    try {
      files.read(NAME)?.let { ByteBuffer.wrap(wrapper.unwrap(it)).let { buffer -> if (buffer.remaining() == SIZE) buffer.int else null } }
    } catch (_: Exception) {
      null
    }

  fun saveWarningSeen(signalSet: Int) {
    files.writeAll(mapOf(NAME to wrapper.wrap(ByteBuffer.allocate(SIZE).putInt(signalSet).array())))
  }

  private companion object {
    const val NAME = "install.facts"
    const val SIZE = Int.SIZE_BYTES
  }
}
