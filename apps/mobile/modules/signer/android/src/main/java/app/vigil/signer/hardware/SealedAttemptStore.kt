package app.vigil.signer.hardware

import app.vigil.signer.logic.AttemptStore

/** The attempt state as one wrapped file, so it can neither be read nor forged without the device key. */
class SealedAttemptStore(private val files: BlobFiles, private val wrapper: Wrapper) : AttemptStore {
  override fun read(): ByteArray? = files.read(NAME)?.let(wrapper::unwrap)

  override fun write(state: ByteArray) {
    files.writeAll(mapOf(NAME to wrapper.wrap(state)))
  }

  private companion object {
    // Unchanged from the counter this replaced, so a phone that has the old record converts it in place.
    const val NAME = "attempts.record"
  }
}
