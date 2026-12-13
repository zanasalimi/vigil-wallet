package app.vigil.signer.core

/**
 * The key functions of the Rust core as plain Kotlin types. The native module is written
 * against this interface; one small adapter maps it onto the generated uniffi bindings. That
 * keeps every rule that is not cryptography testable on a JVM, and keeps the generated types
 * out of the views.
 */
interface KeyCore : WakeCore {
  fun bip39Words(): List<String>

  fun generateSeed(wordCount: WordCount): CoreSeed

  /** Throws [KeyFailure] with [KeyFailureCode.InvalidChecksum] for a phrase that is not valid. */
  fun seedFromWordIndices(packed: ByteArray): CoreSeed

  fun calibrateKdf(): KdfParams

  fun provision(
    seed: CoreSeed,
    mode: InstallMode,
    pin: ByteArray,
    params: KdfParams,
    presenceKeyA: ByteArray?,
    presenceKeyB: ByteArray?,
    hardware: HardwareDevice,
  ): Provisioned

  fun unlock(pin: ByteArray, slotA: ByteArray, slotB: ByteArray, hardware: HardwareDevice): CoreSession

  fun unlockWithKeys(keyA: ByteArray, keyB: ByteArray, slotA: ByteArray, slotB: ByteArray): CoreSession

  /** Whether the core accepts [passphrase] for a backup: long enough and not easy to guess. */
  fun passphraseAcceptable(passphrase: ByteArray): Boolean

  /** Throws [BackupFailure] for a wrong passphrase and for a file that is not a backup alike. */
  fun openBackup(file: ByteArray, passphrase: ByteArray): CoreBackup

  /** Like [provision], from an opened backup instead of a fresh seed. */
  fun restore(
    backup: CoreBackup,
    mode: InstallMode,
    pin: ByteArray,
    params: KdfParams,
    presenceKeyA: ByteArray?,
    presenceKeyB: ByteArray?,
    hardware: HardwareDevice,
  ): Provisioned
}

/** One page of the signed flag feed exactly as the server sent it, with the hash of the request it answers. */
class FeedPage(val envelope: ByteArray, val requestHash: ByteArray)

/**
 * The install-level half of the core: what the push handler needs with no persona open, and
 * so no PIN. The salt and filter are the install's, identical whichever persona is later opened.
 */
interface WakeCore {
  /**
   * Whether anything on this page deserves the fixed notification. Throws [KeyFailure] when
   * the page does not verify against the pinned key or the install state has the wrong size.
   */
  fun wakeMatches(page: FeedPage, installSalt: ByteArray, filter: ByteArray): Boolean
}

/** A contract or token on one chain that a persona wants a wake for. [chainId] is decimal. */
class FilterEntry(val chainId: String, val address: String)

/** The install's new union filter and the persona's 256 inserts to keep in its own store. */
class FilterUpdate(val filter: ByteArray, val inserts: ByteArray)

/** What an open persona contributes to the install's union filter. */
interface FilterSession {
  /** Throws [KeyFailure]. The filter keeps its size and fill whatever [own] holds. */
  fun updateFilter(installSalt: ByteArray, filter: ByteArray, previousInserts: ByteArray, own: List<FilterEntry>): FilterUpdate

  /** The account address the core derives from the open slot's own entropy. Throws [KeyFailure]. */
  fun decoyAddress(index: UInt): String
}

/** A decrypted backup section. Closing it zeroizes the Rust copy. */
interface CoreBackup : AutoCloseable

enum class BackupFailureCode { Unreadable, InsufficientMemory, Internal }

class BackupFailure(val code: BackupFailureCode) : Exception(code.name)

/** The updated backup file and this slot's re-sealed blob, which must be stored together. */
class BackupWritten(val file: ByteArray, val slotBlob: ByteArray)

/** The second persona's slot and its empty store. */
class SealedPersona(val slot: ByteArray, val store: ByteArray)

/** What the install is for. Both personas of one install share it and it never changes. */
enum class InstallMode(val wire: String) { Wallet("wallet"), Guardian("guardian") }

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
interface CoreSession : AutoCloseable, FilterSession, ReleaseCore {
  fun slot(): SlotLetter

  fun address(index: UInt): String

  fun installMode(): InstallMode

  /** Starts the exchange that makes this phone the main phone or the guardian of a vault. Throws [PairFailure]. */
  fun beginPairing(role: PairedRole, account: UInt, label: String, settings: PairingSettings?): CorePairing

  /**
   * The vault a plan frame describes, with the addresses the core computes for it, once the frame's
   * signature checks out against [peer]'s key and the pairing's transcript. Throws [PairFailure].
   */
  fun readPlan(peer: PairedPeer, parts: List<String>): PlannedVault

  /** The text parts of the signed plan frame for [peer]'s pairing and a 32-byte [salt]. Throws [PairFailure]. */
  fun signPlan(peer: PairedPeer, salt: ByteArray): List<String>

  /** The text parts of the signed frame that hands [pin]'s vault to the guardian of [peer]'s pairing. Throws [PairFailure]. */
  fun signMove(peer: PairedPeer, pin: VaultPin): List<String>

  /**
   * Whether the core accepts [snapshot], the raw results of the reads it asked for, as the vault [config] on
   * [chainId]. A core that cannot check says no.
   */
  fun vaultHolds(chainId: ULong, config: VaultConfigData, snapshot: List<ByteArray>): Boolean = false

  /** The addresses the core computes for the vault a creation request asks for. Throws [SignFailure]. */
  fun planVault(chainId: ULong, owner: String, guardian: String, cooldownSecs: UInt, salt: ByteArray): PlannedVault

  /**
   * The pin the vault of a guardian replacement has once it has run: the new guardian and the canceller the
   * core installs for it. Throws [SignFailure].
   */
  fun replacedPin(chainId: ULong, replace: VaultRequest.ReplaceGuardian): VaultPin

  /**
   * The transaction a guardian replacement signs and the vault as it is once it has run. It is the one the
   * sheet showed and the signature covers, so JavaScript hands this on instead of building its own.
   * Throws [SignFailure].
   */
  fun replacement(chainId: ULong, replace: VaultRequest.ReplaceGuardian): GuardianReplacement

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

  /**
   * Seals this slot's backup section. [file] is the existing backup file whenever there is one,
   * because the core refuses to start a new file for a slot that has already written to it.
   */
  fun backupSeal(
    passphrase: ByteArray,
    params: KdfParams,
    file: ByteArray?,
    store: ByteArray,
    hardware: HardwareDevice,
  ): BackupWritten

  /** Slot A only: seals the decoy persona under [duressPin]. */
  fun sealDecoy(duressPin: ByteArray, presenceKeyB: ByteArray?, hardware: HardwareDevice): SealedPersona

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
