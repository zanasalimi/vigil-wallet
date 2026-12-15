import Foundation

/// Which side of a vault a pairing or a pin is on.
enum VaultRole: String {
  case owner, guardian

  var wire: String { rawValue }
}

/// Where a pin stands. A forgotten vault is inactive with the zero address as successor.
enum PinStatus: Equatable {
  case provisional
  case checked
  case inactive(successor: String)
}

/// The key a guardian pairing signs with: wallet account 0 of an old guardian install, or a tree key.
enum GuardianKeyRef: Equatable {
  case legacy
  case tree(index: Int)
}

/// The key a pairing in the book signs with.
enum PairKeyRef: Equatable {
  case account(index: UInt32)
  case guardian(key: GuardianKeyRef, address: String)
}

struct VaultKey: Equatable {
  let chainId: UInt64
  let safe: String
}

/// What two phones agreed on once both users confirmed the code. Public data.
struct PairingRecord: Equatable {
  let role: PairedRole
  let own: String
  let peer: String
  let peerPubkey: Data
  let peerLabel: String
  let ownerName: String
  let settings: PairingSettings
  let createdAt: UInt64
  let transcript: Data
}

/// One pairing as the book shows it. Labels and names are untrusted text.
struct BookPairing: Equatable {
  let id: Data
  let role: VaultRole
  let key: PairKeyRef
  let own: String
  let peer: String
  let peerLabel: String
  let ownerName: String
  let settings: PairingSettings
  let createdAt: UInt64
  let restored: Bool
}

struct BookVault: Equatable {
  let pairing: Data
  let role: VaultRole
  let state: PinStatus
  let pin: VaultPin
  let legacyKey: Bool

  var key: VaultKey { VaultKey(chainId: pin.chainId, safe: pin.safe) }
}

struct BookSuccessor: Equatable {
  let vault: VaultKey
  let pairing: BookPairing
}

struct BookView: Equatable {
  let pairings: [BookPairing]
  let vaults: [BookVault]
  let successors: [BookSuccessor]

  private func isActive(_ vault: BookVault) -> Bool {
    if case .inactive = vault.state { return false }
    return true
  }

  /// The pins the core may sign under: every vault that is not inactive.
  func activePins() -> [VaultPin] { vaults.filter(isActive).map(\.pin) }

  func vault(_ key: VaultKey) -> BookVault? {
    vaults.first {
      isActive($0) && $0.pin.chainId == key.chainId && $0.pin.safe.lowercased() == key.safe.lowercased()
    }
  }

  func pairing(_ id: Data) -> BookPairing? { pairings.first { $0.id == id } }

  /// Wallet account 0 is reserved while a vault is guarded with it.
  func usesLegacyKey() -> Bool { vaults.contains { $0.legacyKey && isActive($0) } }
}

/// One vault slot of a chain's read cycle. A pad's answers are dropped.
struct VaultSlotData: Equatable {
  let chainId: UInt64
  let safe: String
  let delay: String
  let real: Bool
}

struct SlotPlanData: Equatable {
  let slots: [VaultSlotData]
  let reserves: [String]
}

/// A read the core asks for: an `eth_call` to `to` with `data`.
struct ChainCallData: Equatable {
  let to: String
  let data: Data
}

/// The raw answers to the two Delay counter reads, in the order the core listed them.
struct DelayReadsData: Equatable {
  let txNonce: Data
  let queueNonce: Data
}

/// The fee fields of a guardian transaction; amounts are decimal wei.
struct FeeFields: Equatable {
  let nonce: UInt64
  let maxFeePerGas: String
  let maxPriorityFeePerGas: String
  let gasLimit: UInt64
}

/// A vault found again from the seed, as the app read it from the chain.
struct RecoveredVaultData: Equatable {
  let role: VaultRole
  let account: UInt32
  let config: VaultConfigData
  let chainId: UInt64
  let foundAt: UInt64
}

struct RecoveredBook {
  let book: Data
  let reserveAccountZero: Bool
  let pinned: Bool
}

enum BookFailureCode {
  case unreadable, malformed, ownedFull, guardingFull, alreadyPaired, selfGuarding, notPaired, wrongState, mismatch
  case keysExhausted, noMatchingKey, attemptsExhausted, `internal`
}

struct BookFailure: Error, Equatable { let code: BookFailureCode }

/// The core's pairing book as pure functions over bytes. Every transition decodes the book, applies
/// one rule and hands back new bytes, or throws `BookFailure` and hands back nothing, so whatever
/// native code stored stays as it was.
protocol BookCore {
  func empty() -> Data
  func view(_ book: Data) throws -> BookView
  /// Throws `BookFailure` with `.unreadable` for anything that does not convert exactly.
  func fromRecordJson(_ json: Data, accounts: [String]) throws -> Data
  func record(_ book: Data, pairing: Data) throws -> PairingRecord
  func slotPlan(_ book: Data, chainId: UInt64) throws -> SlotPlanData
  func planned(_ book: Data, pairing: Data, salt: Data) throws -> Data
  func provisional(_ book: Data, pairing: Data, pin: VaultPin) throws -> Data
  func verified(_ book: Data, vault: VaultKey, reads: [Data]) throws -> Data
  func staged(_ book: Data, vault: VaultKey, replacement: VaultPin, successor: PairingRecord, safeNonce: String) throws
    -> Data
  func handingOver(_ book: Data, vault: VaultKey, replacement: VaultPin, safeNonce: String) throws -> Data
  func cosigned(_ book: Data, vault: VaultKey) throws -> Data
  func replaced(_ book: Data, vault: VaultKey, reads: [Data]) throws -> Data
  /// `moved` is the text of the move frame, which the core verifies against `pairing`.
  func joined(_ book: Data, pairing: Data, moved: [String], reads: [Data]) throws -> Data
  func forget(_ book: Data, vault: VaultKey) throws -> Data
  func abandon(_ book: Data) throws -> Data
  func renamed(_ book: Data, pairing: Data, name: String) throws -> Data
  func delayNonceReads(_ book: Data, vault: VaultKey) throws -> [ChainCallData]
  func maxOwnedVaults() -> Int
  func maxGuardedVaults() -> Int
}
