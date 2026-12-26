package app.vigil.signer.hardware

import java.nio.ByteBuffer
import java.security.GeneralSecurityException
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Stored blobs under a data key of their own. The hardware key wraps only that 32-byte key; the
 * bulk bytes are AES-256-GCM in software. Pushing a megabyte through the Keystore costs seconds
 * and a lot of garbage, because every chunk crosses a binder call, while the software cipher
 * does the same in a few milliseconds.
 *
 * Layout: "VGE" ‖ version (1) ‖ length of wrapped key (2) ‖ wrapped key ‖ nonce (12) ‖ ciphertext ‖ tag (16).
 * Everything before the nonce is authenticated, so the header cannot be changed unseen.
 *
 * Each blob gets a new data key and nonce, so nothing is kept between calls: no key sits in memory
 * between saves and no nonce can repeat under one key. The price is one hardware call of 32 bytes
 * per blob, which is cheap.
 *
 * The data key is wrapped by [hardware] with its own context, so it never opens through [legacy]: a wrapped
 * data key copied out of a blob and planted as a whole old-format file is refused instead of returned as data.
 *
 * A blob written before this format is the hardware cipher's own output, which starts with a random
 * nonce and so cannot be told apart by its first bytes. It is read by [legacy] when the
 * header does not parse or does not authenticate.
 */
class EnvelopeWrapper(
  private val hardware: Wrapper,
  private val legacy: Wrapper = hardware,
  private val random: SecureRandom = SecureRandom(),
) : Wrapper {
  override fun wrap(plain: ByteArray): ByteArray {
    val dataKey = ByteArray(KEY_BYTES).also(random::nextBytes)
    try {
      val wrappedKey = hardware.wrap(dataKey)
      val header = ByteBuffer.allocate(HEADER_BYTES + wrappedKey.size)
        .put(MAGIC).put(VERSION).putShort(wrappedKey.size.toShort()).put(wrappedKey).array()
      val nonce = ByteArray(NONCE_BYTES).also(random::nextBytes)
      val cipher = cipher(Cipher.ENCRYPT_MODE, dataKey, nonce, header)
      val body = cipher.doFinal(plain)
      return header + nonce + body
    } finally {
      dataKey.fill(0)
    }
  }

  override fun unwrap(wrapped: ByteArray): ByteArray = openEnvelope(wrapped) ?: legacy.unwrap(wrapped)

  /** Null when [wrapped] is not a well-formed new-format blob that authenticates. */
  private fun openEnvelope(wrapped: ByteArray): ByteArray? {
    if (wrapped.size < HEADER_BYTES || !wrapped.copyOfRange(0, MAGIC.size).contentEquals(MAGIC) || wrapped[MAGIC.size] != VERSION) return null
    val keyLength = ByteBuffer.wrap(wrapped, MAGIC.size + 1, 2).short.toInt() and 0xFFFF
    val nonceStart = HEADER_BYTES + keyLength
    if (wrapped.size < nonceStart + NONCE_BYTES + TAG_BYTES) return null
    val dataKey = try {
      hardware.unwrap(wrapped.copyOfRange(HEADER_BYTES, nonceStart))
    } catch (_: VaultCorrupted) {
      return null
    }
    try {
      if (dataKey.size != KEY_BYTES) return null
      val header = wrapped.copyOfRange(0, nonceStart)
      val nonce = wrapped.copyOfRange(nonceStart, nonceStart + NONCE_BYTES)
      return cipher(Cipher.DECRYPT_MODE, dataKey, nonce, header)
        .doFinal(wrapped, nonceStart + NONCE_BYTES, wrapped.size - nonceStart - NONCE_BYTES)
    } catch (_: GeneralSecurityException) {
      return null
    } finally {
      dataKey.fill(0)
    }
  }

  // The default provider on purpose: the Keystore provider would send every chunk through binder again.
  private fun cipher(mode: Int, dataKey: ByteArray, nonce: ByteArray, header: ByteArray): Cipher =
    Cipher.getInstance("AES/GCM/NoPadding").apply {
      init(mode, SecretKeySpec(dataKey, "AES"), GCMParameterSpec(TAG_BYTES * 8, nonce))
      updateAAD(header)
    }

  private companion object {
    val MAGIC = byteArrayOf('V'.code.toByte(), 'G'.code.toByte(), 'E'.code.toByte())
    const val VERSION: Byte = 1
    const val HEADER_BYTES = 6
    const val KEY_BYTES = 32
    const val NONCE_BYTES = 12
    const val TAG_BYTES = 16
  }
}
