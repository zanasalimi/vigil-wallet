import Foundation

/// The key functions of the Rust core as plain Swift types. The native module is written
/// against this protocol; one small adapter maps it onto the generated uniffi bindings. That
/// keeps every rule that is not cryptography testable without the Rust library, and keeps the
/// generated types out of the views.
/// One page of the signed flag feed exactly as the server sent it, with the hash of its request.
struct FeedPage: Equatable {
  let envelope: Data
  let requestHash: Data
}

/// A contract or token on one chain that a persona wants a wake for. `chainId` is decimal.
struct FilterEntry: Equatable {
  let chainId: String
  let address: String
}

/// The install's new union filter and the persona's 256 inserts to keep in its own store.
struct FilterUpdate: Equatable {
  let filter: Data
  let inserts: Data
}

/// The install-level half of the core: what the push handler needs with no persona open.
protocol WakeCore: AnyObject {
  /// Whether anything on the page deserves the fixed notification. Throws `KeyFailure` when the
  /// page does not verify against the pinned key or the install state has the wrong size.
  func wakeMatches(_ page: FeedPage, installSalt: Data, filter: Data) throws -> Bool
}

/// What an open persona contributes to the install's union filter.
protocol FilterSession: AnyObject {
  func updateFilter(installSalt: Data, filter: Data, previousInserts: Data, own: [FilterEntry]) throws
    -> FilterUpdate
  /// The account address the core derives from the open slot's own entropy.
  func decoyAddress(_ index: UInt32) throws -> String
}

protocol KeyCore: WakeCore {
  func bip39Words() -> [String]
  func generateSeed(_ wordCount: WordCount) throws -> CoreSeed
  /// Throws `KeyFailure` with `.invalidChecksum` for a phrase that is not valid.
  func seedFromWordIndices(_ packed: Data) throws -> CoreSeed
  func calibrateKdf() throws -> KdfParams
  func provision(
    seed: CoreSeed, mode: InstallMode, password: Data, params: KdfParams, presenceKeyA: Data?,
    presenceKeyB: Data?, hardware: HardwareDevice
  ) throws -> Provisioned
  /// `password` is normalised by `normalisePassword`; an old 6-digit PIN typed as text still opens its slot.
  func unlock(password: Data, slotA: Data, slotB: Data, hardware: HardwareDevice) throws -> CoreSession
  func unlockWithKeys(keyA: Data, keyB: Data, slotA: Data, slotB: Data) throws -> CoreSession
  /// NFC-normalised UTF-8 of what was typed. The returned bytes are the caller's to wipe.
  func normalisePassword(_ text: String) throws -> Data
  /// Whether `password` may be set: 10 to 64 characters, at most 256 bytes, not on the common
  /// list and not one repeated character. Opening accepts more, so old PINs keep working.
  func passwordSettable(_ password: Data) throws -> Bool
  /// Whether the core accepts the passphrase for a backup: long enough and not easy to guess.
  func passphraseAcceptable(_ passphrase: Data) -> Bool
  /// Throws `BackupFailure`; a wrong passphrase and a file that is no backup look alike.
  func openBackup(file: Data, passphrase: Data) throws -> CoreBackup
  /// Like `provision`, from an opened backup instead of a fresh seed.
  func restore(
    backup: CoreBackup, mode: InstallMode, password: Data, params: KdfParams, presenceKeyA: Data?, presenceKeyB: Data?,
    hardware: HardwareDevice
  ) throws -> Provisioned
}

/// A decrypted backup section. Closing it zeroizes the Rust copy.
protocol CoreBackup: AnyObject {
  func close()
}

enum BackupFailureCode { case unreadable, insufficientMemory, `internal` }

struct BackupFailure: Error, Equatable { let code: BackupFailureCode }

/// The updated backup file and this slot's re-sealed blob, which are stored together.
struct BackupWritten {
  let file: Data
  let slotBlob: Data
}

/// The second persona's slot and its empty store.
struct SealedPersona {
  let slot: Data
  let store: Data
}

/// What the install is for. Both personas of one install share it and it never changes.
enum InstallMode: String { case wallet, guardian }

enum WordCount: Int {
  case twelve = 12
  case twentyFour = 24
}

enum SlotLetter: String { case a = "A", b = "B" }

struct KdfParams: Equatable {
  let memoryKib: UInt32
  let iterations: UInt32
  let parallelism: UInt8
}

/// Entropy held by the core. Closing it zeroizes the Rust copy.
protocol CoreSeed: AnyObject {
  /// Packed big-endian u16 word indices, for the native views only.
  func wordIndices() -> Data
  func close()
}

/// Inner blobs as the core returns them; the native module wraps them before storing.
struct Provisioned {
  let slotA: Data
  let slotB: Data
  let storeA: Data
  let storeB: Data
  let installSalt: Data
  let filter: Data
}

/// The hardware half of the key derivation. iOS answers with a Secure Enclave ECDH.
protocol HardwareDevice: AnyObject {
  /// Throws `HardwareFailure`.
  func derive(slot: SlotLetter, input: Data) throws -> Data
}

enum HardwareFailureCode { case unavailable, invalidated, failed }

struct HardwareFailure: Error, Equatable { let code: HardwareFailureCode }

enum KeyFailureCode {
  case invalidEntropy, invalidPassword, weakPassword, wrongPassword, passwordsEqual, indexOutOfRange
  case invalidWordCount
  case invalidChecksum, invalidKey, duplicateKey, importSlotsFull, invalidPresenceKey
  case weakPassphrase, passphraseInUse, backupTooLarge, insufficientMemory, hardware, locked
  case notAvailable, `internal`
}

struct KeyFailure: Error, Equatable { let code: KeyFailureCode }

enum UnlockFailureCode { case wrongPassword, corrupted, unsupportedVersion, hardware, `internal` }

struct UnlockFailure: Error, Equatable { let code: UnlockFailureCode }

enum Confirmation {
  /// DER P-256 signature by the slot's presence key.
  case presence(signature: Data)
  case password(Data)
}

enum SignFailureCode { case refused, blocked, confirmationInvalid, locked, `internal` }

struct SignFailure: Error, Equatable {
  let code: SignFailureCode
  var reasons: [String] = []
}

/// What the password flows need from an open slot, kept apart so they can be tested without the core.
protocol PasswordSession: AnyObject {
  func slot() -> SlotLetter
  /// Re-seals this slot under `newPassword`. Refused with `.passwordsEqual` if it opens `otherSlot`.
  func changePassword(newPassword: Data, otherSlot: Data, hardware: HardwareDevice) throws -> Data
  /// Seals the other slot under `newPassword` with this slot's one-way derivatives and an empty
  /// store. The same work from either slot. Refused with `.passwordsEqual` if `newPassword` opens
  /// this slot.
  func sealOther(newPassword: Data, presenceKey: Data?, hardware: HardwareDevice) throws -> SealedPersona
  /// Seals the other slot the same way under a random key that is then dropped.
  func clearOther(hardware: HardwareDevice) throws -> SealedPersona
  func lock()
}

/// Decrypted slot contents. Every method throws `KeyFailure(.locked)` after `lock()`.
protocol CoreSession: FilterSession, ReleaseCore, PasswordSession {
  func address(_ index: UInt32) throws -> String
  func installMode() throws -> InstallMode
  /// Starts the exchange that makes this phone the main phone or the guardian of a vault.
  func beginPairing(role: PairedRole, account: UInt32, label: String, settings: PairingSettings?) throws
    -> CorePairing
  /// The vault a plan frame describes, with the addresses the core computes for it, once the frame's
  /// signature checks out against the peer's key and the pairing's transcript.
  func readPlan(peer: PairedPeer, _ parts: [String]) throws -> PlannedVault
  /// The text parts of the signed plan frame for the peer's pairing and a 32-byte salt.
  func signPlan(peer: PairedPeer, salt: Data) throws -> [String]
  /// The text parts of the signed frame that hands the pin's vault to the guardian of the peer's pairing.
  func signMove(peer: PairedPeer, pin: VaultPin) throws -> [String]
  /// Whether the core accepts `snapshot`, the raw results of the reads it asked for, as the vault `config` on
  /// `chainId`. A core that cannot check says no.
  func vaultHolds(chainId: UInt64, config: VaultConfigData, snapshot: [Data]) -> Bool
  /// The addresses the core computes for the vault a creation request asks for.
  func planVault(chainId: UInt64, owner: String, guardian: String, cooldownSecs: UInt32, salt: Data) throws
    -> PlannedVault
  /// The transaction a guardian replacement signs and the vault as it is once it has run. It is the one the
  /// sheet showed and the signature covers, so JavaScript hands this on instead of building its own.
  /// Throws `SignFailure`.
  func replacement(chainId: UInt64, _ replace: ReplaceGuardianData) throws -> GuardianReplacement
  /// Throws `SignFailure` only for requests that cannot be decoded at all.
  func prepare(_ input: SignInput) throws -> Prepared
  /// Throws `SignFailure`. Returns the signed transaction or the signature.
  func sign(
    _ input: SignInput, confirmDigest: Data, confirmation: Confirmation, hardware: HardwareDevice
  ) throws -> Data
  func storeOpen(_ sealed: Data) throws -> Data
  func storeSeal(_ document: Data) throws -> Data
  func biometricKey() throws -> Data
  func presenceKey() throws -> Data?
  func replacePresenceKey(password: Data, presenceKey: Data?, hardware: HardwareDevice) throws -> Data
  func revealSeed(password: Data, hardware: HardwareDevice) throws -> Data
  /// `file` is the existing backup file whenever there is one: the core refuses to begin a new
  /// file for a slot that has already written to the old one.
  func backupSeal(
    passphrase: Data, params: KdfParams, file: Data?, store: Data, hardware: HardwareDevice
  ) throws -> BackupWritten
}

extension CoreSession {
  func vaultHolds(chainId: UInt64, config: VaultConfigData, snapshot: [Data]) -> Bool { false }
}
