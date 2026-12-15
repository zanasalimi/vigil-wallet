import Foundation

/// The phone's clocks at one moment, as the core reads them: Unix seconds, a boot id and seconds since boot.
struct AttemptClock: Equatable {
  var wallSecs: UInt64
  var bootId: UInt64
  var uptimeSecs: UInt64
}

/// Where the clocks come from. The boot id changes on every restart and the uptime keeps counting
/// through sleep.
protocol BootClock: AnyObject {
  func now() -> AttemptClock
}

/// What `AttemptCore.begin` returns: the state to store before the check runs, and the seconds left to wait.
struct AttemptCheck: Equatable {
  let state: Data
  let waitSecs: UInt64
}

/// The core's attempt counter. The state is opaque bytes that this module only stores; every rule
/// (free attempts, waits, the 72 hours, failed biometrics) lives in the core.
protocol AttemptCore: AnyObject {
  func stateNew() -> Data
  func begin(_ state: Data, clock: AttemptClock) -> AttemptCheck
  func waitSecs(_ state: Data, clock: AttemptClock) -> UInt64
  func passwordUnlocked(_ state: Data, clock: AttemptClock) -> Data
  func biometricResult(_ state: Data, matched: Bool) -> Data
  func passwordRequired(_ state: Data, clock: AttemptClock) -> Bool
}

struct AttemptStoreError: Error, Equatable {}

/// Where the state survives restarts, as the bytes the core wrote. The iOS implementation keeps it in
/// the Keychain. `read` returns nil for a record that is missing or cannot be read; `write` throws
/// when the record was not persisted.
protocol AttemptStore: AnyObject {
  func read() -> Data?
  func write(_ state: Data) throws
}

enum AttemptGate: Equatable {
  case open
  case lockedOut(remainingMillis: Int64)
}

struct LockedOutError: Error, Equatable {
  let remainingMillis: Int64
}

/// One counter for both slots. It is written before the key derivation starts, so killing the
/// app mid-attempt never gives a free guess, and cleared only by a correct password.
///
/// A missing or unreadable record means it was deleted or damaged, which an attacker gains from by
/// resetting the count, so the core reads it as the longest wait and as needing the password.
/// A record from before the core kept the counter is converted on first read and never to a lower count.
final class AttemptCounter {
  private let store: AttemptStore
  private let core: AttemptCore
  private let clock: BootClock

  init(store: AttemptStore, core: AttemptCore, clock: BootClock) {
    self.store = store
    self.core = core
    self.clock = clock
  }

  /// How many wrong passwords have been counted since the last correct one; the maximum for a damaged record.
  var failedAttempts: Int { AttemptStateView.failures(load()) }

  /// Creates the record for a freshly provisioned wallet, whose password was just set.
  func initialize() throws {
    try store.write(core.passwordUnlocked(core.stateNew(), clock: clock.now()))
  }

  func gate() -> AttemptGate {
    let waitSecs = core.waitSecs(load(), clock: clock.now())
    return waitSecs == 0 ? .open : .lockedOut(remainingMillis: Self.millis(waitSecs))
  }

  /// Counts an attempt and persists it. Throws while locked out, without counting, and throws
  /// when the count cannot be persisted, so no attempt runs that is not on record.
  func begin() throws {
    let check = core.begin(load(), clock: clock.now())
    // Stored even when the attempt is refused: the core may have restarted a wait that a reboot cut short.
    try store.write(check.state)
    if check.waitSecs > 0 { throw LockedOutError(remainingMillis: Self.millis(check.waitSecs)) }
  }

  /// Throws while locked out, for a step that is no guess at the password and so is not counted.
  func ensureOpen() throws {
    if case let .lockedOut(remaining) = gate() { throw LockedOutError(remainingMillis: remaining) }
  }

  // A write that fails in the methods below leaves the old record in place, which only errs
  // towards locking or asking for the password, so the failure is not surfaced.

  func passwordSucceeded() {
    try? store.write(core.passwordUnlocked(load(), clock: clock.now()))
  }

  /// A biometric unlock keeps the count and the password's age; it only ends the run of failed scans.
  func biometricSucceeded() {
    try? store.write(core.biometricResult(load(), matched: true))
  }

  func biometricFailed() {
    try? store.write(core.biometricResult(load(), matched: false))
  }

  /// Whether only the password may open the wallet now; biometrics are not offered while true.
  func passwordRequired() -> Bool { core.passwordRequired(load(), clock: clock.now()) }

  private func load() -> Data {
    guard let raw = store.read() else { return Data() }
    if AttemptStateView.isCurrent(raw) { return raw }
    guard let legacy = LegacyAttempts.parse(raw) else { return raw }
    let converted = LegacyAttempts.convert(legacy, core: core, now: clock.now())
    // If this write fails the next read converts again, to the same state.
    try? store.write(converted)
    return converted
  }

  private static func millis(_ secs: UInt64) -> Int64 { Int64(clamping: secs) * 1_000 }
}

/// The one thing this module reads out of the core's state bytes: how many failures are counted.
enum AttemptStateView {
  static let length = 47
  private static let version: UInt8 = 1

  static func isCurrent(_ state: Data) -> Bool { state.count == length && state.first == version }

  /// Big-endian u32 after the version byte. Anything that is not the core's state counts as the maximum.
  static func failures(_ state: Data) -> Int {
    guard isCurrent(state) else { return Int.max }
    let bytes = [UInt8](state)
    return (1...4).reduce(0) { ($0 << 8) | Int(bytes[$1]) }
  }
}
