package app.vigil.signer.core

import app.vigil.signer.logic.AttemptCore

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

  /** Parameters for a slot on this phone. */
  fun calibrateKdf(): KdfParams

  /** Parameters for a new backup file. The core refuses anything weaker, slot parameters included. */
  fun calibrateBackupKdf(): KdfParams

  fun provision(
    seed: CoreSeed,
    password: ByteArray,
    params: KdfParams,
    presenceKeyA: ByteArray?,
    presenceKeyB: ByteArray?,
    hardware: HardwareDevice,
  ): Provisioned

  /** [password] is normalised by [normalisePassword]; an old 6-digit PIN typed as text still opens its slot. */
  fun unlock(password: ByteArray, slotA: ByteArray, slotB: ByteArray, hardware: HardwareDevice): CoreSession

  fun unlockWithKeys(keyA: ByteArray, keyB: ByteArray, slotA: ByteArray, slotB: ByteArray): CoreSession

  /**
   * NFC-normalised UTF-8 of what was typed. The text is an immutable copy the caller drops at
   * once; the returned bytes are the caller's to wipe.
   */
  fun normalisePassword(text: String): ByteArray

  /** The pairing book's pure functions. */
  val book: BookCore

  /** The wallet list's pure functions. */
  val wallets: WalletCore

  /** The attempt counter's rules: free attempts, waits and when the password is required. */
  val attempts: AttemptCore

  /**
   * Whether [password] may be set: 10 to 64 characters, at most 256 bytes, not on the common
   * list and not one repeated character. Opening accepts more, so old PINs keep working.
   */
  fun passwordSettable(password: ByteArray): Boolean

  /** How hard [password] is to guess, the zxcvbn score from 0 to 4; 0 when the core refuses it. */
  fun passwordScore(password: ByteArray): Int

  /** Whether the core accepts [passphrase] for a backup: long enough and not easy to guess. */
  fun passphraseAcceptable(passphrase: ByteArray): Boolean

  /** Throws [BackupFailure] for a wrong passphrase and for a file that is not a backup alike. */
  fun openBackup(file: ByteArray, passphrase: ByteArray): CoreBackup

  /** Like [provision], from an opened backup instead of a fresh seed. */
  fun restore(
    backup: CoreBackup,
    password: ByteArray,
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
interface CoreBackup : AutoCloseable {
  /** The wallet list the backup carries, or null for a backup made before wallets had names. */
  fun walletList(): ByteArray?
}

enum class BackupFailureCode { Unreadable, InsufficientMemory, Internal }

class BackupFailure(val code: BackupFailureCode) : Exception(code.name)

/** The updated backup file and this slot's re-sealed blob, which must be stored together. */
class BackupWritten(val file: ByteArray, val slotBlob: ByteArray)

/** The second persona's slot and its empty store. */
class SealedPersona(val slot: ByteArray, val store: ByteArray)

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
  InvalidEntropy, InvalidPassword, WeakPassword, WrongPassword, PasswordsEqual, IndexOutOfRange, InvalidWordCount,
  InvalidChecksum, InvalidKey, DuplicateKey, ImportSlotsFull, OwnKey, GuardingActive, InvalidPresenceKey,
  WeakPassphrase, PassphraseInUse, BackupTooLarge, InsufficientMemory, Hardware, Locked,
  NotAvailable, Internal,
}

class KeyFailure(val code: KeyFailureCode) : Exception(code.name)

enum class UnlockFailureCode { WrongPassword, Corrupted, UnsupportedVersion, Hardware, Internal }

class UnlockFailure(val code: UnlockFailureCode) : Exception(code.name)

/** Decrypted slot contents. Every method throws [KeyFailure] with `Locked` after [lock]. */
interface CoreSession : AutoCloseable, FilterSession, WalletSession {
  fun slot(): SlotLetter

  /** Wallet account 0 is kept as the guardian key of an install that was a guardian; accounts then start at 1. */
  fun reservesAccountZero(): Boolean

  /** Reserves account 0 as the legacy guardian key of [guardian]; the resealed slot to store, or null when it already was. */
  fun reserveAccountZero(guardian: String): ByteArray?

  /** The slot blob to store once after the first unlock of a slot from an older version, or null. */
  fun migratedSlot(): ByteArray?

  /** The address guardian [key] of this persona signs from. */
  fun guardianAddress(key: GuardianKeyRef): String

  /**
   * Starts the exchange that makes this phone the owner of a vault, keyed by the derived wallet [wallet] of [wallets].
   * Throws [PairFailure].
   */
  fun beginMain(wallets: ByteArray, wallet: UInt, label: String, ownerName: String, settings: PairingSettings): CorePairing

  /**
   * Starts the exchange that makes this phone a guardian, with the lowest guardian key [book] does not use and the
   * chain shows unused. [usedOnChain] holds one answer per guardian key. Throws [PairFailure].
   */
  fun beginGuardian(label: String, book: ByteArray, usedOnChain: List<Boolean>): CorePairing

  /**
   * The vault a plan frame describes, with the addresses the core computes for it, once the frame's
   * signature checks out against [record]'s key and transcript. Throws [PairFailure].
   */
  fun readPlan(record: PairingRecord, parts: List<String>): PlannedVault

  /**
   * The book with [pin] held unchecked under [pairing]. Throws [BookFailure], with `NoMatchingKey` for a guardian
   * pairing whose key this session no longer derives.
   */
  fun bookProvisional(book: ByteArray, pairing: ByteArray, pin: VaultPin): ByteArray

  /** As [bookProvisional], for the vault a move frame hands over; [moved] is that frame's text. */
  fun bookJoined(book: ByteArray, pairing: ByteArray, moved: List<String>, reads: List<ByteArray>): ByteArray

  /** The text parts of the signed plan frame for [record] and a 32-byte [salt], signed by [account]. Throws [PairFailure]. */
  fun signPlan(account: UInt, record: PairingRecord, salt: ByteArray): List<String>

  /** The text parts of the signed frame that hands [pin]'s vault to the guardian of [record]. Throws [PairFailure]. */
  fun signMove(account: UInt, record: PairingRecord, pin: VaultPin): List<String>

  /** Guardian: the text parts of the vault code of [vault], signed by the guardian key of its pairing. Throws [PairFailure]. */
  fun vaultCode(book: ByteArray, vault: VaultKey): List<String>

  /** Owner: the request frame for [tx], carrying this phone's own signature. Throws [PairFailure]. */
  fun signRelease(account: UInt, record: PairingRecord, chainId: ULong, tx: VaultRequest.Safe, ownerSignature: ByteArray): List<String>

  /**
   * Guardian: the request in [parts], if it is fresh and the owner of the pairing that holds its vault in [book] made
   * it. The ticket alone lets this phone answer it. Throws [PairFailure].
   */
  fun readRelease(book: ByteArray, parts: List<String>): ReleaseTicket

  /** Guardian: the answer frame for [signature], while the ticket's pairing still guards its vault. Throws [PairFailure]. */
  fun answerRelease(book: ByteArray, ticket: ReleaseTicket, signature: ByteArray): List<String>

  /** Owner: the guardian's 65-byte signature over [tx] in [parts]. Throws [PairFailure]. */
  fun readAnswer(record: PairingRecord, chainId: ULong, tx: VaultRequest.Safe, parts: List<String>): ByteArray

  /** A vault found again from the seed, compared against every guardian key of this persona. Throws [BookFailure]. */
  @Throws(BookFailure::class)
  fun recovered(book: ByteArray, vault: RecoveredVaultData, reads: List<ByteArray>, vouched: Boolean): RecoveredBook

  /** Throws [GuardianFailure]. */
  fun guardianCancel(book: ByteArray, vault: VaultKey, newTxNonce: String, reads: DelayReadsData, fee: FeeFields): GuardianRequest

  /** Throws [GuardianFailure]. [replace] is set when the release is a guardian replacement. */
  fun guardianRelease(book: ByteArray, ticket: ReleaseTicket, chainId: ULong, replace: VaultRequest.ReplaceGuardian?): GuardianRequest

  /** Throws [GuardianFailure]. */
  fun guardianSweep(book: ByteArray, vault: VaultKey, wallets: ByteArray, toWallet: UInt, balance: String, fee: FeeFields): GuardianRequest

  /** The sheet for a guardian request. Throws [SignFailure]. */
  fun guardianPrepare(request: GuardianRequest, verdicts: List<VerdictData>, context: ContextData): Prepared

  /** Signs once [book] still holds the request's pin and the rebuilt sheet matches. Throws [SignFailure]. */
  fun guardianSign(
    book: ByteArray,
    request: GuardianRequest,
    verdicts: List<VerdictData>,
    context: ContextData,
    confirmDigest: ByteArray,
    confirmation: Confirmation,
    hardware: HardwareDevice,
  ): ByteArray

  /** A counted password check, then the 12 guardian words as UTF-8, for the native words window only. */
  fun revealGuardianWords(password: ByteArray, hardware: HardwareDevice): ByteArray

  /** Three distinct positions from 0 to 11, each with the index of the word picked. */
  fun checkGuardianWords(answers: List<Pair<Int, Int>>): Boolean

  /** The resealed slot with the guardian entropy [words] encode. Throws [KeyFailure] with `GuardingActive`. */
  fun restoreGuardianEntropy(words: CoreSeed, book: ByteArray): ByteArray

  /**
   * Whether the core accepts [snapshot], the raw results of the reads it asked for, as the vault [config] on
   * [chainId]. A core that cannot check says no.
   */
  fun vaultHolds(chainId: ULong, config: VaultConfigData, snapshot: List<ByteArray>): Boolean = false

  /** The addresses the core computes for the vault a creation request asks for. Throws [SignFailure]. */
  fun planVault(chainId: ULong, owner: String, guardian: String, cooldownSecs: UInt, salt: ByteArray): PlannedVault

  /**
   * The transaction a guardian replacement signs and the vault as it is once it has run. It is the one the
   * sheet showed and the signature covers, so JavaScript hands this on instead of building its own.
   * Throws [SignFailure].
   */
  fun replacement(chainId: ULong, replace: VaultRequest.ReplaceGuardian): GuardianReplacement

  /** Throws [SignFailure] only for requests that cannot be decoded at all. [wallets] is the stored list. */
  fun prepare(input: SignInput, wallets: ByteArray): Prepared

  /**
   * The answers to offer for the request [from] this address signs, already shuffled by the core, or null when this kind of
   * request has none and is prepared with no intent. Throws [SignFailure].
   */
  fun intentOptions(input: SignInput, from: String): IntentOptions?

  /**
   * The same policy as [prepare] for the same wallet, with the pick folded in. The result carries the
   * intent the core stands behind, to be signed with; an id that was not offered is refused. Throws
   * [SignFailure].
   */
  fun compareChoice(input: SignInput, wallets: ByteArray, chipId: String): ChoiceResult

  /** Throws [SignFailure]. Returns the signed transaction or the signature. */
  fun sign(
    input: SignInput,
    wallets: ByteArray,
    confirmDigest: ByteArray,
    confirmation: Confirmation,
    hardware: HardwareDevice,
  ): ByteArray

  fun storeOpen(sealed: ByteArray): ByteArray

  fun storeSeal(document: ByteArray): ByteArray

  /**
   * Re-seals this slot under [newPassword]. [current] is checked first, as a counted attempt; it is null only in a
   * session an old PIN opened. Refused with `PasswordsEqual` if [newPassword] opens [otherSlot].
   */
  fun changePassword(current: ByteArray?, newPassword: ByteArray, otherSlot: ByteArray, hardware: HardwareDevice): ByteArray

  fun biometricKey(): ByteArray

  fun presenceKey(): ByteArray?

  fun replacePresenceKey(password: ByteArray, presenceKey: ByteArray?, hardware: HardwareDevice): ByteArray

  fun revealSeed(password: ByteArray, hardware: HardwareDevice): ByteArray

  /**
   * Seals this slot's backup section. [file] is the existing backup file whenever there is one,
   * because the core refuses to start a new file for a slot that has already written to it.
   */
  fun backupSeal(
    passphrase: ByteArray,
    params: KdfParams,
    file: ByteArray?,
    store: ByteArray,
    wallets: ByteArray,
    hardware: HardwareDevice,
  ): BackupWritten

  /**
   * Seals the other slot under [newPassword] with this slot's one-way derivatives and an empty
   * store. The same work from either slot. [current] as for [changePassword]. Refused with
   * `PasswordsEqual` if [newPassword] opens this slot.
   */
  fun sealOther(current: ByteArray?, newPassword: ByteArray, presenceKey: ByteArray?, hardware: HardwareDevice): SealedPersona

  /** Seals the other slot the same way under a random key that is then dropped, after a counted check of [current]. */
  fun clearOther(current: ByteArray, hardware: HardwareDevice): SealedPersona

  fun lock()
}

/** A release request that passed every check. Only the core makes one; closing it frees it. */
interface ReleaseTicket : AutoCloseable {
  val request: ReleasedRequest
  val vault: VaultKey

  /** Unix seconds. */
  val expiresAt: ULong
}

/** A guardian transaction the core built from the book. Closing it frees it. */
interface GuardianRequest : AutoCloseable

enum class GuardianFailureCode { NotPaired, NonceOutOfRange, BadInput, BalanceTooLow, Mismatch, Request, Locked, Internal }

class GuardianFailure(val code: GuardianFailureCode) : Exception(code.name)

sealed interface Confirmation {
  /** DER P-256 signature by the slot's presence key. */
  class Presence(val signature: ByteArray) : Confirmation

  class Password(val password: ByteArray) : Confirmation
}

enum class SignFailureCode { Refused, Blocked, ConfirmationInvalid, Locked, Internal }

class SignFailure(val code: SignFailureCode, val reasons: List<String> = emptyList()) :
  Exception(code.name)
