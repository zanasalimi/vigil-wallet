import Foundation

/// The key functions of the Rust core as plain Swift types. The native module is written
/// against this protocol; one small adapter maps it onto the generated uniffi bindings. That
/// keeps every rule that is not cryptography testable without the Rust library, and keeps the
/// generated types out of the views.
protocol KeyCore: AnyObject {
  func bip39Words() -> [String]
  func generateSeed(_ wordCount: WordCount) throws -> CoreSeed
  /// Throws `KeyFailure` with `.invalidChecksum` for a phrase that is not valid.
  func seedFromWordIndices(_ packed: Data) throws -> CoreSeed
  func calibrateKdf() throws -> KdfParams
  func provision(
    seed: CoreSeed, pin: Data, params: KdfParams, presenceKeyA: Data?, presenceKeyB: Data?,
    hardware: HardwareDevice
  ) throws -> Provisioned
  func unlock(pin: Data, slotA: Data, slotB: Data, hardware: HardwareDevice) throws -> CoreSession
  func unlockWithKeys(keyA: Data, keyB: Data, slotA: Data, slotB: Data) throws -> CoreSession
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
  case invalidEntropy, invalidPin, wrongPin, pinsEqual, indexOutOfRange, invalidWordCount
  case invalidChecksum, invalidKey, duplicateKey, importSlotsFull, invalidPresenceKey
  case weakPassphrase, passphraseInUse, backupTooLarge, insufficientMemory, hardware, locked
  case notAvailable, `internal`
}

struct KeyFailure: Error, Equatable { let code: KeyFailureCode }

enum UnlockFailureCode { case wrongPin, corrupted, unsupportedVersion, hardware, `internal` }

struct UnlockFailure: Error, Equatable { let code: UnlockFailureCode }

enum Confirmation {
  /// DER P-256 signature by the slot's presence key.
  case presence(signature: Data)
  case pin(Data)
}

enum SignFailureCode { case refused, blocked, confirmationInvalid, locked, `internal` }

struct SignFailure: Error, Equatable {
  let code: SignFailureCode
  var reasons: [String] = []
}

/// Decrypted slot contents. Every method throws `KeyFailure(.locked)` after `lock()`.
protocol CoreSession: AnyObject {
  func slot() -> SlotLetter
  func address(_ index: UInt32) throws -> String
  /// Throws `SignFailure` only for requests that cannot be decoded at all.
  func prepare(_ input: SignInput) throws -> Prepared
  /// Throws `SignFailure`. Returns the signed transaction or the signature.
  func sign(
    _ input: SignInput, confirmDigest: Data, confirmation: Confirmation, hardware: HardwareDevice
  ) throws -> Data
  func storeOpen(_ sealed: Data) throws -> Data
  func storeSeal(_ document: Data) throws -> Data
  func changePin(newPin: Data, otherSlot: Data, hardware: HardwareDevice) throws -> Data
  func biometricKey() throws -> Data
  func presenceKey() throws -> Data?
  func replacePresenceKey(pin: Data, presenceKey: Data?, hardware: HardwareDevice) throws -> Data
  func revealSeed(pin: Data, hardware: HardwareDevice) throws -> Data
  func lock()
}
