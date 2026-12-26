package app.vigil.signer.hardware

import android.app.KeyguardManager
import android.content.Context
import android.content.pm.ApplicationInfo
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyInfo
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.security.keystore.StrongBoxUnavailableException
import app.vigil.signer.core.HardwareDevice
import app.vigil.signer.core.HardwareFailure
import app.vigil.signer.core.HardwareFailureCode
import app.vigil.signer.core.SlotLetter
import java.security.GeneralSecurityException
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.Mac
import javax.crypto.SecretKey
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec

enum class HardwareLevel(val wire: String) {
  StrongBox("strongbox"),
  TrustedEnvironment("tee"),
  Software("software"),
}

/**
 * Every key the signer keeps in the Android Keystore, and nothing else does. The slot keys are
 * HMAC keys: the hardware half of the key derivation is an HMAC of the Argon2id output, which
 * StrongBox and the TEE both support, unlike the secp256k1 curve the wallet itself signs with.
 */
class KeystoreKeys(private val context: Context) : HardwareDevice {
  private val keystore: KeyStore = KeyStore.getInstance(PROVIDER).apply { load(null) }

  /** Device keys with an unlocked-device requirement need Android 9. Older devices are refused. */
  val supported: Boolean
    get() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P

  val hasScreenLock: Boolean
    get() = context.getSystemService(KeyguardManager::class.java)?.isDeviceSecure == true

  /** Release builds refuse keys that live in software; debug builds allow it for emulators. */
  val allowsSoftwareKeys: Boolean
    get() = context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0

  fun hardwareLevel(): HardwareLevel = levelOf(keystore.getKey(kekAlias(SlotLetter.A), null) as? SecretKey)

  /** Creates both slot keys, whatever the PIN configuration, so nothing shows which is in use. */
  fun createSlotKeys(): HardwareLevel {
    val levels = SlotLetter.entries.map { createKek(it) }
    return levels.maxBy { it.ordinal }
  }

  private fun createKek(slot: SlotLetter): HardwareLevel {
    delete(kekAlias(slot))
    val key = generateWithStrongBoxFallback { strongBox ->
      val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_HMAC_SHA256, PROVIDER)
      generator.init(
        KeyGenParameterSpec.Builder(kekAlias(slot), KeyProperties.PURPOSE_SIGN)
          .setIsStrongBoxBacked(strongBox)
          .setUnlockedDeviceRequired(true)
          .build(),
      )
      generator.generateKey()
    }
    return levelOf(key)
  }

  @Suppress("SwallowedException")
  private fun <T> generateWithStrongBoxFallback(generate: (strongBox: Boolean) -> T): T =
    try {
      generate(true)
    } catch (_: StrongBoxUnavailableException) {
      generate(false)
    }

  private fun levelOf(key: SecretKey?): HardwareLevel {
    if (key == null) return HardwareLevel.Software
    val info = SecretKeyFactory.getInstance(key.algorithm, PROVIDER).getKeySpec(key, KeyInfo::class.java) as KeyInfo
    return when {
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.S -> when (info.securityLevel) {
        KeyProperties.SECURITY_LEVEL_STRONGBOX -> HardwareLevel.StrongBox
        KeyProperties.SECURITY_LEVEL_TRUSTED_ENVIRONMENT -> HardwareLevel.TrustedEnvironment
        else -> HardwareLevel.Software
      }
      @Suppress("DEPRECATION") info.isInsideSecureHardware -> HardwareLevel.TrustedEnvironment
      else -> HardwareLevel.Software
    }
  }

  override fun derive(slot: SlotLetter, input: ByteArray): ByteArray =
    try {
      val key = keystore.getKey(kekAlias(slot), null) as? SecretKey ?: throw HardwareFailure(HardwareFailureCode.Unavailable)
      Mac.getInstance(MAC_ALGORITHM).run {
        init(key)
        doFinal(input)
      }
    } catch (error: KeyPermanentlyInvalidatedException) {
      throw HardwareFailure(HardwareFailureCode.Invalidated).initCause(error)
    } catch (error: GeneralSecurityException) {
      throw HardwareFailure(HardwareFailureCode.Failed).initCause(error)
    }

  /** The AES key that wraps the data key of every stored blob. Usable after first unlock, for the push handler. */
  fun wrapper(): Wrapper = EnvelopeWrapper(KeystoreWrapper(::wrapKey, DEK_CONTEXT), KeystoreWrapper(::wrapKey))

  private fun wrapKey(): SecretKey {
    (keystore.getKey(WRAP_ALIAS, null) as? SecretKey)?.let { return it }
    return generateWithStrongBoxFallback { strongBox ->
      val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER)
      generator.init(
        KeyGenParameterSpec.Builder(WRAP_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
          .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
          .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
          .setKeySize(AES_BITS)
          .setIsStrongBoxBacked(strongBox)
          .build(),
      )
      generator.generateKey()
    }
  }

  /**
   * A P-256 key that signs only after the user authenticates for that one signature, with a
   * fingerprint, face or the device credential. The key is not invalidated by a new
   * fingerprint: whoever can enrol one already holds the device credential, so invalidation
   * would only lock the real owner out.
   */
  fun createPresenceKey(slot: SlotLetter): ByteArray {
    delete(presenceAlias(slot))
    val pair = generateWithStrongBoxFallback { strongBox ->
      val generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, PROVIDER)
      val spec = KeyGenParameterSpec.Builder(presenceAlias(slot), KeyProperties.PURPOSE_SIGN)
        .setAlgorithmParameterSpec(ECGenParameterSpec(CURVE))
        .setDigests(KeyProperties.DIGEST_SHA256)
        .setUserAuthenticationRequired(true)
        .setInvalidatedByBiometricEnrollment(false)
        .setIsStrongBoxBacked(strongBox)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        spec.setUserAuthenticationParameters(
          0,
          KeyProperties.AUTH_BIOMETRIC_STRONG or KeyProperties.AUTH_DEVICE_CREDENTIAL,
        )
      }
      generator.initialize(spec.build())
      generator.generateKeyPair()
    }
    val point = (pair.public as ECPublicKey).w
    return Sec1.uncompressed(point.affineX, point.affineY)
  }

  fun hasPresenceKey(slot: SlotLetter): Boolean = keystore.containsAlias(presenceAlias(slot))

  fun deletePresenceKey(slot: SlotLetter) = delete(presenceAlias(slot))

  /** A signature object ready for BiometricPrompt, or null if the key is gone or unusable. */
  fun presenceSignature(slot: SlotLetter): Signature? =
    try {
      val key = keystore.getKey(presenceAlias(slot), null) as? PrivateKey ?: return null
      Signature.getInstance(SIGNATURE_ALGORITHM).apply { initSign(key) }
    } catch (_: GeneralSecurityException) {
      null
    }

  /** A cipher on the shared biometric key, or null when it is missing or was invalidated. */
  fun bioCipher(mode: Int, nonce: ByteArray?): Cipher? =
    try {
      val key = keystore.getKey(BIO_ALIAS, null) as? SecretKey ?: return null
      Cipher.getInstance(AES_GCM).apply {
        if (mode == Cipher.ENCRYPT_MODE) init(mode, key) else init(mode, key, GCMParameterSpec(GCM_TAG_BITS, nonce))
      }
    } catch (error: KeyPermanentlyInvalidatedException) {
      throw HardwareFailure(HardwareFailureCode.Invalidated).initCause(error)
    } catch (_: GeneralSecurityException) {
      null
    }

  fun hasBioKey(): Boolean = keystore.containsAlias(BIO_ALIAS)

  /**
   * One key for both slots. It needs a fresh biometric check for every use, and only a cipher
   * handed to the biometric prompt is released, so no earlier unlock or a stray caller can use it.
   */
  fun createBioKey() {
    delete(BIO_ALIAS)
    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER)
    val spec = KeyGenParameterSpec.Builder(BIO_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      .setKeySize(AES_BITS)
      .setUserAuthenticationRequired(true)
      .setInvalidatedByBiometricEnrollment(true)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      spec.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG)
    } else {
      // -1 is "every use", which the platform only honours through a CryptoObject.
      @Suppress("DEPRECATION") spec.setUserAuthenticationValidityDurationSeconds(-1)
    }
    generator.init(spec.build())
    generator.generateKey()
  }

  fun deleteBioKey() = delete(BIO_ALIAS)

  /** Removes every key the signer owns. Used by reset and by a provisioning that never finished. */
  fun deleteAll() {
    keystore.aliases().toList().filter { it in ownedAliases }.forEach(::delete)
  }

  fun aliases(): List<String> = keystore.aliases().toList().filter { it in ownedAliases }.sorted()

  private fun delete(alias: String) {
    if (keystore.containsAlias(alias)) keystore.deleteEntry(alias)
  }

  private val ownedAliases: Set<String> =
    SlotLetter.entries.flatMap { listOf(kekAlias(it), presenceAlias(it)) }.toSet() + WRAP_ALIAS + BIO_ALIAS

  companion object {
    private const val PROVIDER = "AndroidKeyStore"
    private const val MAC_ALGORITHM = "HmacSHA256"
    private const val SIGNATURE_ALGORITHM = "SHA256withECDSA"
    private const val CURVE = "secp256r1"
    private const val AES_GCM = "AES/GCM/NoPadding"
    private const val AES_BITS = 256
    private const val GCM_TAG_BITS = 128
    private const val WRAP_ALIAS = "wrap"
    private const val BIO_ALIAS = "bio"

    // Authenticated context of a wrapped data key; the earlier whole-blob format has none, so the two never open each other.
    private val DEK_CONTEXT = "vigil-dek-v1".toByteArray()

    fun kekAlias(slot: SlotLetter) = "kek.${slot.name}"

    fun presenceAlias(slot: SlotLetter) = "presence.${slot.name}"
  }
}

/** AES-256-GCM under the Keystore `wrap` key. Layout: nonce (12) ‖ ciphertext ‖ tag (16). */
// The key is looked up on every call, so a reset that deletes it cannot leave a stale handle behind.
private class KeystoreWrapper(private val key: () -> SecretKey, private val context: ByteArray? = null) : Wrapper {
  override fun wrap(plain: ByteArray): ByteArray {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply {
      init(Cipher.ENCRYPT_MODE, key())
      context?.let(::updateAAD)
    }
    return cipher.iv + cipher.doFinal(plain)
  }

  override fun unwrap(wrapped: ByteArray): ByteArray {
    if (wrapped.size < NONCE_BYTES + TAG_BYTES) throw VaultCorrupted()
    return try {
      val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply {
        init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(TAG_BYTES * 8, wrapped, 0, NONCE_BYTES))
        context?.let(::updateAAD)
      }
      cipher.doFinal(wrapped, NONCE_BYTES, wrapped.size - NONCE_BYTES)
    } catch (_: GeneralSecurityException) {
      throw VaultCorrupted()
    }
  }

  private companion object {
    const val NONCE_BYTES = 12
    const val TAG_BYTES = 16
  }
}
