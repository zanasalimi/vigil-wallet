import Foundation

/// How a wallet gets its key: a derived account, an imported key in a numbered slot, or none.
enum WalletKindData: Equatable {
  case derived(index: UInt32)
  case imported(slot: UInt8)
  case watch
}

/// One entry of the wallet list. `id` is a serial that is never reused.
struct WalletEntryData: Equatable {
  let id: UInt32
  let kind: WalletKindData
  let name: String
  let address: String
  let canSign: Bool
}

struct WalletListViewData: Equatable {
  let entries: [WalletEntryData]
  let firstIndex: UInt32
  let nextIndex: UInt32
  let full: Bool
  let keysExhausted: Bool
  let discoveryPending: Bool
  let backupStale: Bool
}

enum ReconciledData: Equatable {
  case importListed(id: UInt32, slot: UInt8)
  case ownerListed(id: UInt32, index: UInt32)
  /// Derived account 0 left the list because it is now the guardian key of this install.
  case becameGuardian(id: UInt32, name: String)
  case unlisted(kind: WalletKindData)
}

struct WalletReconciledData: Equatable {
  let list: Data
  let changes: [ReconciledData]
  let unlisted: Int
}

struct WalletChangeData: Equatable {
  let list: Data
  let entry: WalletEntryData
}

struct WalletChangeSetData: Equatable {
  let list: Data
  let added: [WalletEntryData]
}

/// The list and the slot blob that holds the new key, which are stored in one write.
struct WalletImportedData: Equatable {
  let list: Data
  let entry: WalletEntryData
  let slotBlob: Data
}

struct WalletRemovedData: Equatable {
  let reconciled: WalletReconciledData
  let slotBlob: Data?
}

enum WalletFailureCode: Equatable {
  case unreadable, full, keysExhausted, nameEmpty, nameTooLong, nameAddressLike, nameTaken, addressTaken, ownAddress
  case unknownWallet, notSigning, accountReserved, ownsVault, lastDerived, invalidKey, keyHeld, watchExists
  case discoveryDone, wrongPin, locked, `internal`
}

struct WalletFailure: Error, Equatable { let code: WalletFailureCode }

/// The wallet list's pure functions: they need no open session.
protocol WalletCore {
  func maxWallets() -> Int
  /// Throws `WalletFailure` with `.unreadable` for bytes that are not a list.
  func view(_ list: Data) throws -> WalletListViewData
  /// The name as the core stores it, or throws `WalletFailure` with the name problem.
  func nameCheck(_ list: Data, name: String, renaming: UInt32?) throws -> String
  func rename(_ list: Data, id: UInt32, name: String) throws -> Data
  func markBackedUp(_ list: Data) throws -> Data
  /// The inert address shown for an empty position, the same on every install.
  func padAddress(position: Int) -> String
}

/// The wallet calls of an open session. Each takes the stored list and returns the one to store.
protocol WalletSession: AnyObject {
  func walletListCreate(book: Data, restored: Data?) throws -> WalletReconciledData

  /// The list that holds only the first wallet, for a stored list that cannot be read. It touches no book.
  func walletListFallback() throws -> Data
  func walletListReconcile(list: Data, book: Data) throws -> WalletReconciledData
  func walletListAddOwner(list: Data, index: UInt32) throws -> WalletChangeSetData
  /// Always eight addresses.
  /// The addresses of accounts 0 to 63, which a legacy pairing record may name.
  func ownerAccountAddresses() throws -> [String]
  /// The first account a wallet can use: 1 while account 0 is kept for guarding.
  func firstWalletIndex() throws -> UInt32
  func walletAddresses(list: Data) throws -> [String]
  func walletAddDerived(list: Data, name: String) throws -> WalletChangeData
  func walletAddWatch(list: Data, address: String, name: String) throws -> WalletChangeData
  /// The address of `privateKey`, for the user to confirm. The key is not kept.
  func walletImportPreview(list: Data, privateKey: Data) throws -> String
  func walletImport(list: Data, privateKey: Data, name: String) throws -> WalletImportedData
  func walletRemove(list: Data, book: Data, id: UInt32, password: Data?, hardware: HardwareDevice) throws -> WalletRemovedData
  /// Sixteen addresses while discovery is pending.
  func walletDiscoveryAddresses(list: Data) throws -> [String]
  func walletDiscover(list: Data, book: Data, activity: [Bool]) throws -> WalletChangeSetData
}
