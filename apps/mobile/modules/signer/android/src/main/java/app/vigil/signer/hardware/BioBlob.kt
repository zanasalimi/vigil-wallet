package app.vigil.signer.hardware

import app.vigil.signer.core.SlotLetter

/**
 * The file behind the shared `bio` key: one AES-GCM ciphertext holding both slots' unlock keys,
 * followed by random padding. One ciphertext means one cipher, so a single biometric prompt
 * bound to that cipher opens both. A slot that is not enrolled has random bytes in its half,
 * so the file never shows which slot has biometrics.
 */
object BioBlob {
  const val KEY_BYTES = 32
  const val NONCE_BYTES = 12
  const val TAG_BYTES = 16
  const val PLAINTEXT_BYTES = KEY_BYTES * 2
  const val SEALED_BYTES = NONCE_BYTES + PLAINTEXT_BYTES + TAG_BYTES

  /** Fixed, and unchanged from earlier layouts, so the size of the file gives nothing away. */
  const val SIZE = 120

  fun nonce(blob: ByteArray): ByteArray {
    require(blob.size == SIZE) { "bio blob has the wrong size" }
    return blob.copyOfRange(0, NONCE_BYTES)
  }

  /** The ciphertext with its tag, as the cipher takes it. */
  fun ciphertext(blob: ByteArray): ByteArray {
    require(blob.size == SIZE) { "bio blob has the wrong size" }
    return blob.copyOfRange(NONCE_BYTES, SEALED_BYTES)
  }

  fun plaintext(keyA: ByteArray, keyB: ByteArray): ByteArray {
    require(keyA.size == KEY_BYTES && keyB.size == KEY_BYTES) { "bio key has the wrong size" }
    return keyA + keyB
  }

  fun key(plaintext: ByteArray, slot: SlotLetter): ByteArray {
    require(plaintext.size == PLAINTEXT_BYTES) { "bio plaintext has the wrong size" }
    val start = if (slot == SlotLetter.A) 0 else KEY_BYTES
    return plaintext.copyOfRange(start, start + KEY_BYTES)
  }

  /** [sealed] is the cipher's IV followed by its output. */
  fun compose(sealed: ByteArray, padding: ByteArray): ByteArray {
    require(sealed.size == SEALED_BYTES && padding.size == SIZE - SEALED_BYTES) { "bio blob part has the wrong size" }
    return sealed + padding
  }
}
