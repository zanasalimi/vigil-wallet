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
  /// The pairing book's pure functions.
  var book: BookCore { get }
  /// The wallet list's pure functions.
  var wallets: WalletCore { get }
  func bip39Words() -> [String]
  func generateSeed(_ wordCount: WordCount) throws -> CoreSeed
  /// Throws `KeyFailure` with `.invalidChecksum` for a phrase that is not valid.
  func seedFromWordIndices(_ packed: Data) throws -> CoreSeed
  /// Parameters for a slot on this phone.
  func calibrateKdf() throws -> KdfParams
  /// Parameters for a new backup file. The core refuses anything weaker, slot parameters included.
  func calibrateBackupKdf() throws -> KdfParams
  func provision(
    seed: CoreSeed, password: Data, params: KdfParams, presenceKeyA: Data?, presenceKeyB: Data?,
    hardware: HardwareDevice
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
    backup: CoreBackup, password: Data, params: KdfParams, presenceKeyA: Data?, presenceKeyB: Data?,
    hardware: HardwareDevice
  ) throws -> Provisioned
}

/// A decrypted backup section. Closing it zeroizes the Rust copy.
protocol CoreBackup: AnyObject {
  /// The wallet list the backup carries, or nil for a backup made before wallets had names.
  func walletList() -> Data?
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
  case invalidChecksum, invalidKey, duplicateKey, importSlotsFull, ownKey, guardingActive, invalidPresenceKey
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
  /// Re-seals this slot under `newPassword`. `current` is checked first, as a counted attempt; it is nil only in a
  /// session an old PIN opened. Refused with `.passwordsEqual` if it opens `otherSlot`.
  func changePassword(current: Data?, newPassword: Data, otherSlot: Data, hardware: HardwareDevice) throws -> Data
  /// Seals the other slot under `newPassword` with this slot's one-way derivatives and an empty
  /// store. The same work from either slot. `current` as for `changePassword`. Refused with
  /// `.passwordsEqual` if `newPassword` opens this slot.
  func sealOther(current: Data?, newPassword: Data, presenceKey: Data?, hardware: HardwareDevice) throws
    -> SealedPersona
  /// Seals the other slot the same way under a random key that is then dropped, after a counted check of `current`.
  func clearOther(current: Data, hardware: HardwareDevice) throws -> SealedPersona
  func lock()
}

/// A guardian transaction the core built from the book. Closing it frees it.
protocol GuardianRequest: AnyObject {
  func close()
}

enum GuardianFailureCode {
  case notPaired, nonceOutOfRange, badInput, balanceTooLow, mismatch, request, locked, `internal`
}

struct GuardianFailure: Error, Equatable { let code: GuardianFailureCode }

/// What the pairing book's flows need from an open slot, kept apart so they can be tested without the core.
protocol PairingSession: AnyObject {
  /// Wallet account 0 is kept as the guardian key of an install that was a guardian; accounts then start at 1.
  func reservesAccountZero() throws -> Bool

  /// Reserves account 0 as the legacy guardian key of `guardian`; the resealed slot to store, or nil when it already was.
  func reserveAccountZero(guardian: String) throws -> Data?
  /// Starts the exchange that makes this phone the owner of a vault. Throws `PairFailure`.
  /// Starts the exchange that makes this phone the owner of a vault, keyed by the derived wallet `wallet` of `wallets`.
  func beginMain(wallets: Data, wallet: UInt32, label: String, ownerName: String, settings: PairingSettings) throws -> CorePairing
  /// Starts the exchange that makes this phone a guardian, with the lowest guardian key `book` does not use and the
  /// chain shows unused. `usedOnChain` holds one answer per guardian key. Throws `PairFailure`.
  func beginGuardian(label: String, book: Data, usedOnChain: [Bool]) throws -> CorePairing
  /// The vault a plan frame describes, with the addresses the core computes for it, once the frame's
  /// signature checks out against `record`'s key and transcript. Throws `PairFailure`.
  func readPlan(record: PairingRecord, _ parts: [String]) throws -> PlannedVault
  /// The book with `pin` held unchecked under `pairing`. Throws `BookFailure`, with `.noMatchingKey` for a guardian
  /// pairing whose key this session no longer derives.
  func bookProvisional(book: Data, pairing: Data, pin: VaultPin) throws -> Data
  /// As `bookProvisional`, for the vault a move frame hands over; `moved` is that frame's text.
  func bookJoined(book: Data, pairing: Data, moved: [String], reads: [Data]) throws -> Data
  /// The text parts of the signed plan frame for `record` and a 32-byte salt, signed by `account`.
  func signPlan(account: UInt32, record: PairingRecord, salt: Data) throws -> [String]
  /// The text parts of the signed frame that hands `pin`'s vault to the guardian of `record`.
  func signMove(account: UInt32, record: PairingRecord, pin: VaultPin) throws -> [String]

  /// Guardian: the text parts of the vault code of `vault`, signed by the guardian key of its pairing.
  func vaultCode(book: Data, vault: VaultKey) throws -> [String]
  /// A vault found again from the seed, compared against every guardian key of this persona. Throws `BookFailure`.
  func recovered(book: Data, vault: RecoveredVaultData, reads: [Data], vouched: Bool) throws -> RecoveredBook
}

/// Decrypted slot contents. Every method throws `KeyFailure(.locked)` after `lock()`.
protocol CoreSession: FilterSession, PasswordSession, PairingSession, WalletSession {
  /// The slot blob to store once after the first unlock of a slot from an older version, or nil.
  func migratedSlot() throws -> Data?
  /// The address guardian `key` of this persona signs from.
  func guardianAddress(_ key: GuardianKeyRef) throws -> String
  /// Owner: the request frame for `tx`, carrying this phone's own signature. Throws `PairFailure`.
  func signRelease(account: UInt32, record: PairingRecord, chainId: UInt64, tx: SafeTxData, ownerSignature: Data) throws
    -> [String]
  /// Guardian: the request in `parts`, if it is fresh and the owner of the pairing that holds its vault in `book`
  /// made it. The ticket alone lets this phone answer it. Throws `PairFailure`.
  func readRelease(book: Data, _ parts: [String]) throws -> ReleaseTicket
  /// Guardian: the answer frame for `signature`, while the ticket's pairing still guards its vault.
  func answerRelease(book: Data, ticket: ReleaseTicket, signature: Data) throws -> [String]
  /// Owner: the guardian's 65-byte signature over `tx` in `parts`. Throws `PairFailure`.
  func readAnswer(record: PairingRecord, chainId: UInt64, tx: SafeTxData, _ parts: [String]) throws -> Data
  /// Throws `GuardianFailure`.
  func guardianCancel(book: Data, vault: VaultKey, newTxNonce: String, reads: DelayReadsData, fee: FeeFields) throws
    -> GuardianRequest
  /// Throws `GuardianFailure`. `replace` is set when the release is a guardian replacement.
  func guardianRelease(book: Data, ticket: ReleaseTicket, chainId: UInt64, replace: ReplaceGuardianData?) throws
    -> GuardianRequest
  /// Throws `GuardianFailure`.
  func guardianSweep(book: Data, vault: VaultKey, wallets: Data, toWallet: UInt32, balance: String, fee: FeeFields) throws
    -> GuardianRequest
  /// The sheet for a guardian request. Throws `SignFailure`.
  func guardianPrepare(request: GuardianRequest, verdicts: [VerdictData], context: ContextData) throws -> Prepared
  /// Signs once `book` still holds the request's pin and the rebuilt sheet matches. Throws `SignFailure`.
  func guardianSign(
    book: Data, request: GuardianRequest, verdicts: [VerdictData], context: ContextData, confirmDigest: Data,
    confirmation: Confirmation, hardware: HardwareDevice
  ) throws -> Data
  /// A counted password check, then the 12 guardian words as UTF-8, for the native words window only.
  func revealGuardianWords(password: Data, hardware: HardwareDevice) throws -> Data
  /// Three distinct positions from 0 to 11, each with the index of the word picked.
  func checkGuardianWords(_ answers: [WordAnswerData]) throws -> Bool
  /// The resealed slot with the guardian entropy `words` encode. Throws `KeyFailure` with `.guardingActive`.
  func restoreGuardianEntropy(words: CoreSeed, book: Data) throws -> Data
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
  /// Throws `SignFailure` only for requests that cannot be decoded at all. `wallets` is the stored list.
  func prepare(_ input: SignInput, wallets: Data) throws -> Prepared
  /// The answers to offer for the request `from` this address signs, already shuffled by the core, or nil
  /// when this kind of request has none and is prepared with no intent. Throws `SignFailure`.
  func intentOptions(_ input: SignInput, from: String) throws -> IntentOptions?
  /// The same policy as `prepare` for the same wallet, with the pick folded in. The result carries the
  /// intent the core stands behind, to be signed with; an id that was not offered is refused. Throws `SignFailure`.
  func compareChoice(_ input: SignInput, wallets: Data, chipId: String) throws -> ChoiceResult
  /// Throws `SignFailure`. Returns the signed transaction or the signature.
  func sign(
    _ input: SignInput, wallets: Data, confirmDigest: Data, confirmation: Confirmation, hardware: HardwareDevice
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
    passphrase: Data, params: KdfParams, file: Data?, store: Data, wallets: Data, hardware: HardwareDevice
  ) throws -> BackupWritten
}

/// One answer of the guardian words check: the position asked about and the index of the word picked.
struct WordAnswerData: Equatable {
  let position: Int
  let word: Int
}

extension CoreSession {
  func vaultHolds(chainId: UInt64, config: VaultConfigData, snapshot: [Data]) -> Bool { false }
}
