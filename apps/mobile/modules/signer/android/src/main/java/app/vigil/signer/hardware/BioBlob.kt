package app.vigil.signer.hardware

import app.vigil.signer.core.SlotLetter

/**
 * The two fixed-size entries behind the shared `bio` key, one per slot. An entry holds that
 * slot's key encrypted under `bio`, or random bytes of the same length when the slot is not
 * enrolled, so the file never shows which slot has biometrics.
 */
object BioBlob {
  const val KEY_BYTES = 32
  const val NONCE_BYTES = 12
  const val TAG_BYTES = 16
  const val ENTRY_BYTES = NONCE_BYTES + KEY_BYTES + TAG_BYTES
  const val SIZE = ENTRY_BYTES * 2

  fun entry(blob: ByteArray, slot: SlotLetter): ByteArray {
    require(blob.size == SIZE) { "bio blob has the wrong size" }
    val start = if (slot == SlotLetter.A) 0 else ENTRY_BYTES
    return blob.copyOfRange(start, start + ENTRY_BYTES)
  }

  fun compose(entryA: ByteArray, entryB: ByteArray): ByteArray {
    require(entryA.size == ENTRY_BYTES && entryB.size == ENTRY_BYTES) { "bio entry has the wrong size" }
    return entryA + entryB
  }

  fun nonce(entry: ByteArray): ByteArray = entry.copyOfRange(0, NONCE_BYTES)

  fun sealed(entry: ByteArray): ByteArray = entry.copyOfRange(NONCE_BYTES, ENTRY_BYTES)
}
