package app.vigil.signer.core

/** Which side of a vault a pairing or a pin is on. */
enum class VaultRole(val wire: String) { Owner("owner"), Guardian("guardian") }

/** Where a pin stands. A forgotten vault is inactive with the zero address as successor. */
sealed interface PinStatus {
  data object Provisional : PinStatus

  data object Checked : PinStatus

  data class Inactive(val successor: String) : PinStatus
}

/** The key a guardian pairing signs with: wallet account 0 of an old guardian install, or a tree key. */
sealed interface GuardianKeyRef {
  data object Legacy : GuardianKeyRef

  data class Tree(val index: Int) : GuardianKeyRef
}

/** The key a pairing in the book signs with. */
sealed interface PairKeyRef {
  data class Account(val index: UInt) : PairKeyRef

  data class Guardian(val key: GuardianKeyRef, val address: String) : PairKeyRef
}

data class VaultKey(val chainId: ULong, val safe: String)

/** What two phones agreed on once both users confirmed the code. Public data. */
class PairingRecord(
  val role: PairedRole,
  val own: String,
  val peer: String,
  val peerPubkey: ByteArray,
  val peerLabel: String,
  val ownerName: String,
  val settings: PairingSettings,
  val createdAt: ULong,
  val transcript: ByteArray,
)

/** One pairing as the book shows it. Labels and names are untrusted text. */
class BookPairing(
  val id: ByteArray,
  val role: VaultRole,
  val key: PairKeyRef,
  val own: String,
  val peer: String,
  val peerLabel: String,
  val ownerName: String,
  val settings: PairingSettings,
  val createdAt: ULong,
  val restored: Boolean,
)

class BookVault(
  val pairing: ByteArray,
  val role: VaultRole,
  val state: PinStatus,
  val pin: VaultPin,
  val legacyKey: Boolean,
) {
  val key: VaultKey get() = VaultKey(pin.chainId, pin.safe)
}

class BookSuccessor(val vault: VaultKey, val pairing: BookPairing)

class BookView(val pairings: List<BookPairing>, val vaults: List<BookVault>, val successors: List<BookSuccessor>) {
  /** The pins the core may sign under: every vault that is not inactive. */
  fun activePins(): List<VaultPin> = vaults.filter { it.state !is PinStatus.Inactive }.map { it.pin }

  fun vault(key: VaultKey): BookVault? =
    vaults.firstOrNull { it.state !is PinStatus.Inactive && it.pin.chainId == key.chainId && it.pin.safe.equals(key.safe, ignoreCase = true) }

  fun pairing(id: ByteArray): BookPairing? = pairings.firstOrNull { it.id.contentEquals(id) }

  /** Wallet account 0 is reserved while a vault is guarded with it. */
  fun usesLegacyKey(): Boolean = vaults.any { it.legacyKey && it.state !is PinStatus.Inactive }
}

/** One vault slot of a chain's read cycle. A pad's answers are dropped. */
class VaultSlotData(val chainId: ULong, val safe: String, val delay: String, val real: Boolean)

class SlotPlanData(val slots: List<VaultSlotData>, val reserves: List<String>)

/** A read the core asks for: an `eth_call` to [to] with [data]. */
class ChainCallData(val to: String, val data: ByteArray)

/** The raw answers to the two Delay counter reads, in the order the core listed them. */
class DelayReadsData(val txNonce: ByteArray, val queueNonce: ByteArray)

/** The fee fields of a guardian transaction; amounts are decimal wei. */
data class FeeFields(val nonce: ULong, val maxFeePerGas: String, val maxPriorityFeePerGas: String, val gasLimit: ULong)

/** A vault found again from the seed, as the app read it from the chain. */
class RecoveredVaultData(val role: VaultRole, val account: UInt, val config: VaultConfigData, val chainId: ULong, val foundAt: ULong)

class RecoveredBook(val book: ByteArray, val reserveAccountZero: Boolean, val pinned: Boolean)

enum class BookFailureCode {
  Unreadable, Malformed, OwnedFull, GuardingFull, AlreadyPaired, SelfGuarding, NotPaired, WrongState, Mismatch,
  KeysExhausted, NoMatchingKey, AttemptsExhausted, Internal,
}

class BookFailure(val code: BookFailureCode) : Exception(code.name)

/**
 * The core's pairing book as pure functions over bytes. Every transition decodes the book, applies
 * one rule and hands back new bytes, or throws [BookFailure] and hands back nothing, so whatever
 * native code stored stays as it was.
 */
interface BookCore {
  fun empty(): ByteArray

  fun view(book: ByteArray): BookView

  /** Throws [BookFailure] with `Unreadable` for anything that does not convert exactly. */
  fun fromRecordJson(json: ByteArray, accounts: List<String>): ByteArray

  fun record(book: ByteArray, pairing: ByteArray): PairingRecord

  fun slotPlan(book: ByteArray, chainId: ULong): SlotPlanData

  fun planned(book: ByteArray, pairing: ByteArray, salt: ByteArray): ByteArray

  fun provisional(book: ByteArray, pairing: ByteArray, pin: VaultPin): ByteArray

  fun verified(book: ByteArray, vault: VaultKey, reads: List<ByteArray>): ByteArray

  fun staged(book: ByteArray, vault: VaultKey, replacement: VaultPin, successor: PairingRecord, safeNonce: String): ByteArray

  fun handingOver(book: ByteArray, vault: VaultKey, replacement: VaultPin, safeNonce: String): ByteArray

  fun cosigned(book: ByteArray, vault: VaultKey): ByteArray

  fun replaced(book: ByteArray, vault: VaultKey, reads: List<ByteArray>): ByteArray

  /** [moved] is the text of the move frame, which the core verifies against [pairing]. */
  fun joined(book: ByteArray, pairing: ByteArray, moved: List<String>, reads: List<ByteArray>): ByteArray

  fun forget(book: ByteArray, vault: VaultKey): ByteArray

  fun abandon(book: ByteArray): ByteArray

  fun renamed(book: ByteArray, pairing: ByteArray, name: String): ByteArray

  fun delayNonceReads(book: ByteArray, vault: VaultKey): List<ChainCallData>

  fun maxOwnedVaults(): Int

  fun maxGuardedVaults(): Int
}
