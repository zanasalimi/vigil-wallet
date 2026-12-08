package app.vigil.signer.core

/**
 * The key functions of the Rust core as plain Kotlin types. The native module is written
 * against this interface; one small adapter maps it onto the generated uniffi bindings. That
 * keeps every rule that is not cryptography testable on a JVM, and keeps the generated types
 * out of the views.
 */
interface KeyCore {
  fun bip39Words(): List<String>

  fun generateSeed(wordCount: WordCount): CoreSeed

  /** Throws [KeyFailure] with [KeyFailureCode.InvalidChecksum] for a phrase that is not valid. */
  fun seedFromWordIndices(packed: ByteArray): CoreSeed

  fun calibrateKdf(): KdfParams

  fun provision(
    seed: CoreSeed,
    pin: ByteArray,
    params: KdfParams,
    presenceKeyA: ByteArray?,
    presenceKeyB: ByteArray?,
    hardware: HardwareDevice,
  ): Provisioned

  fun unlock(pin: ByteArray, slotA: ByteArray, slotB: ByteArray, hardware: HardwareDevice): CoreSession

  fun unlockWithKeys(keyA: ByteArray, keyB: ByteArray, slotA: ByteArray, slotB: ByteArray): CoreSession
}

enum class WordCount(val words: Int) { Twelve(12), TwentyFour(24) }

enum class SlotLetter { A, B }

data class KdfParams(val memoryKib: UInt, val iterations: UInt, val parallelism: UByte)

/** Entropy held by the core. Closing it zeroizes the Rust copy. */
interface CoreSeed : AutoCloseable {
  /** Packed big-endian u16 word indices, for the native views only. */
  fun wordIndices(): ByteArray
}

/** Inner blobs as the core returns them; the native module wraps them before storing. */
class Provisioned(
  val slotA: ByteArray,
  val slotB: ByteArray,
  val storeA: ByteArray,
  val storeB: ByteArray,
  val installSalt: ByteArray,
  val filter: ByteArray,
)

/** The hardware half of the key derivation. Android answers with an HMAC. */
interface HardwareDevice {
  /** Throws [HardwareFailure]. */
  fun derive(slot: SlotLetter, input: ByteArray): ByteArray
}

enum class HardwareFailureCode { Unavailable, Invalidated, Failed }

class HardwareFailure(val code: HardwareFailureCode) : Exception(code.name)

enum class KeyFailureCode {
  InvalidEntropy, InvalidPin, WrongPin, PinsEqual, IndexOutOfRange, InvalidWordCount,
  InvalidChecksum, InvalidKey, DuplicateKey, ImportSlotsFull, InvalidPresenceKey,
  WeakPassphrase, PassphraseInUse, BackupTooLarge, InsufficientMemory, Hardware, Locked,
  NotAvailable, Internal,
}

class KeyFailure(val code: KeyFailureCode) : Exception(code.name)

enum class UnlockFailureCode { WrongPin, Corrupted, UnsupportedVersion, Hardware, Internal }

class UnlockFailure(val code: UnlockFailureCode) : Exception(code.name)

/** Decrypted slot contents. Every method throws [KeyFailure] with `Locked` after [lock]. */
interface CoreSession : AutoCloseable {
  fun slot(): SlotLetter

  fun address(index: UInt): String

  /** Throws [SignFailure] only for requests that cannot be decoded at all. */
  fun prepare(input: SignInput): Prepared

  /** Throws [SignFailure]. Returns the signed transaction or the signature. */
  fun sign(
    input: SignInput,
    confirmDigest: ByteArray,
    confirmation: Confirmation,
    hardware: HardwareDevice,
  ): ByteArray

  fun storeOpen(sealed: ByteArray): ByteArray

  fun storeSeal(document: ByteArray): ByteArray

  fun changePin(newPin: ByteArray, otherSlot: ByteArray, hardware: HardwareDevice): ByteArray

  fun biometricKey(): ByteArray

  fun presenceKey(): ByteArray?

  fun replacePresenceKey(pin: ByteArray, presenceKey: ByteArray?, hardware: HardwareDevice): ByteArray

  fun revealSeed(pin: ByteArray, hardware: HardwareDevice): ByteArray

  fun lock()
}

sealed interface Confirmation {
  /** DER P-256 signature by the slot's presence key. */
  class Presence(val signature: ByteArray) : Confirmation

  class Pin(val pin: ByteArray) : Confirmation
}

enum class SignFailureCode { Refused, Blocked, ConfirmationInvalid, Locked, Internal }

class SignFailure(val code: SignFailureCode, val reasons: List<String> = emptyList()) :
  Exception(code.name)
