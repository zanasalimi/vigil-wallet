package app.vigil.signer.core

/** How a wallet gets its key: a derived account, an imported key in a numbered slot, or none. */
sealed interface WalletKindData {
  data class Derived(val index: UInt) : WalletKindData

  data class Imported(val slot: UByte) : WalletKindData

  data object Watch : WalletKindData
}

/** One entry of the wallet list. [id] is a serial that is never reused. */
data class WalletEntryData(
  val id: UInt,
  val kind: WalletKindData,
  val name: String,
  val address: String,
  val canSign: Boolean,
)

class WalletListViewData(
  val entries: List<WalletEntryData>,
  val firstIndex: UInt,
  val nextIndex: UInt,
  val full: Boolean,
  val keysExhausted: Boolean,
  val discoveryPending: Boolean,
  val backupStale: Boolean,
)

sealed interface ReconciledData {
  data class ImportListed(val id: UInt, val slot: UByte) : ReconciledData

  data class OwnerListed(val id: UInt, val index: UInt) : ReconciledData

  /** Derived account 0 left the list because it is now the guardian key of this install. */
  data class BecameGuardian(val id: UInt, val name: String) : ReconciledData

  data class Unlisted(val kind: WalletKindData) : ReconciledData
}

class WalletReconciledData(val list: ByteArray, val changes: List<ReconciledData>, val unlisted: Int)

class WalletChangeData(val list: ByteArray, val entry: WalletEntryData)

class WalletChangeSetData(val list: ByteArray, val added: List<WalletEntryData>)

/** The list and the slot blob that holds the new key, which are stored in one write. */
class WalletImportedData(val list: ByteArray, val entry: WalletEntryData, val slotBlob: ByteArray)

class WalletRemovedData(val reconciled: WalletReconciledData, val slotBlob: ByteArray?)

enum class WalletFailureCode {
  Unreadable, Full, KeysExhausted, NameEmpty, NameTooLong, NameAddressLike, NameTaken, AddressTaken, OwnAddress,
  UnknownWallet, NotSigning, AccountReserved, OwnsVault, LastDerived, InvalidKey, KeyHeld, WatchExists, DiscoveryDone,
  WrongPin, Locked, Internal,
}

class WalletFailure(val code: WalletFailureCode) : Exception(code.name)

/** The wallet list's pure functions: they need no open session. */
interface WalletCore {
  fun maxWallets(): Int

  /** Throws [WalletFailure] with `Unreadable` for bytes that are not a list. */
  fun view(list: ByteArray): WalletListViewData

  /** The name as the core stores it, or throws [WalletFailure] with the name problem. */
  fun nameCheck(list: ByteArray, name: String, renaming: UInt?): String

  fun rename(list: ByteArray, id: UInt, name: String): ByteArray

  fun markBackedUp(list: ByteArray): ByteArray

  /** The inert address shown for an empty position, the same on every install. */
  fun padAddress(position: Int): String
}

/** The wallet calls of an open session. Each takes the stored list and returns the one to store. */
interface WalletSession {
  fun walletListCreate(book: ByteArray, restored: ByteArray?): WalletReconciledData

  /** The list that holds only the first wallet, for a stored list that cannot be read. It touches no book. */
  fun walletListFallback(): ByteArray

  fun walletListReconcile(list: ByteArray, book: ByteArray): WalletReconciledData

  fun walletListAddOwner(list: ByteArray, index: UInt): WalletChangeSetData

  /** The addresses of accounts 0 to 63, which a legacy pairing record may name. */
  fun ownerAccountAddresses(): List<String>

  /** The first account a wallet can use: 1 while account 0 is kept for guarding. */
  fun firstWalletIndex(): UInt

  /** Always eight addresses. */
  fun walletAddresses(list: ByteArray): List<String>

  fun walletAddDerived(list: ByteArray, name: String): WalletChangeData

  fun walletAddWatch(list: ByteArray, address: String, name: String): WalletChangeData

  /** The address of [privateKey], for the user to confirm. The key is not kept. */
  fun walletImportPreview(list: ByteArray, privateKey: ByteArray): String

  fun walletImport(list: ByteArray, privateKey: ByteArray, name: String): WalletImportedData

  fun walletRemove(list: ByteArray, book: ByteArray, id: UInt, password: ByteArray?, hardware: HardwareDevice): WalletRemovedData

  /** Sixteen addresses while discovery is pending. */
  fun walletDiscoveryAddresses(list: ByteArray): List<String>

  fun walletDiscover(list: ByteArray, book: ByteArray, activity: List<Boolean>): WalletChangeSetData
}
