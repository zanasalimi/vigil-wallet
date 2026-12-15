import Foundation

/// When the password last opened the wallet, on both clocks, so either one can expire it.
struct PasswordStamp: Equatable {
  var wallMillis: Int64
  var elapsedMillis: Int64
  var bootId: String
}

/// The persisted state shared by both slots: the attempt counter, the last password unlock and
/// the biometric failures since the last success. Both personas read and write the same record,
/// so nothing in it tells them apart.
struct AttemptRecord: Equatable {
  var attempts: Int
  var startedAtMillis: Int64
  var bootId: String
  var passwordAt: PasswordStamp? = nil
  var biometricFailures: Int = 0
}

struct AttemptStoreError: Error, Equatable {}

/// Where the counter survives restarts. The iOS implementation keeps it in the Keychain.
/// `read` returns nil for a record that is missing or cannot be read; `write` throws when the
/// record was not persisted.
protocol AttemptStore: AnyObject {
  func read() -> AttemptRecord?
  func write(_ record: AttemptRecord) throws
}

/// Time that keeps running while the app is dead and restarts at boot, so a lock-out cannot be
/// waited out by killing the process and cannot be shortened by changing the wall clock.
protocol BootClock: AnyObject {
  func elapsedMillis() -> Int64
  /// Changes on every reboot.
  func bootId() -> String
  /// Only for the password's maximum age, which either clock can end.
  func wallMillis() -> Int64
}

extension BootClock {
  func wallMillis() -> Int64 { Int64(Date().timeIntervalSince1970 * 1000) }
}

enum AttemptGate: Equatable {
  case open
  case lockedOut(remainingMillis: Int64)
}

struct LockedOutError: Error, Equatable {
  let remainingMillis: Int64
}

/// One counter for both slots. It is written before the key derivation starts, so killing the
/// app mid-attempt never gives a free guess, and cleared only by a correct password or a
/// biometric unlock.
///
/// The record is created when the wallet is provisioned. A missing or unreadable record means it
/// was deleted or damaged, which an attacker gains from by resetting the count, so it reads as
/// locked out at the longest delay rather than as zero attempts, and as needing the password.
final class AttemptCounter {
  private let store: AttemptStore
  private let clock: BootClock

  init(store: AttemptStore, clock: BootClock) {
    self.store = store
    self.clock = clock
  }

  var failedAttempts: Int { store.read()?.attempts ?? Int.max }

  /// Creates the record for a freshly provisioned wallet, whose password was just set.
  func initialize() throws {
    try store.write(AttemptRecord(attempts: 0, startedAtMillis: 0, bootId: clock.bootId(), passwordAt: stamp()))
  }

  func gate() -> AttemptGate {
    guard let record = store.read() else { return .lockedOut(remainingMillis: AttemptSchedule.maxDelayMillis) }
    let delay = AttemptSchedule.delayAfter(record.attempts)
    if delay == 0 { return .open }
    // After a reboot the elapsed clock restarted, so the delay starts over in full.
    let waited = record.bootId == clock.bootId() ? clock.elapsedMillis() - record.startedAtMillis : 0
    let remaining = delay - max(waited, 0)
    return remaining > 0 ? .lockedOut(remainingMillis: remaining) : .open
  }

  /// Counts an attempt and persists it. Throws while locked out, without counting, and throws
  /// when the count cannot be persisted, so no attempt runs that is not on record.
  func begin() throws {
    if case let .lockedOut(remaining) = gate() { throw LockedOutError(remainingMillis: remaining) }
    guard var record = store.read() else { throw LockedOutError(remainingMillis: AttemptSchedule.maxDelayMillis) }
    record.attempts += 1
    record.startedAtMillis = clock.elapsedMillis()
    record.bootId = clock.bootId()
    try store.write(record)
  }

  // A write that fails in the methods below leaves the old record in place, which only errs
  // towards locking or asking for the password, so the failure is not surfaced.

  func passwordSucceeded() {
    try? store.write(AttemptRecord(attempts: 0, startedAtMillis: 0, bootId: clock.bootId(), passwordAt: stamp()))
  }

  /// A counted check that succeeded without the password, such as a backup seal: only the count goes.
  func cleared() {
    guard var record = store.read() else { return }
    record.attempts = 0
    record.startedAtMillis = 0
    try? store.write(record)
  }

  /// A biometric unlock clears the count but keeps the password's age running.
  func biometricSucceeded() {
    let previous = store.read()
    try? store.write(
      AttemptRecord(attempts: 0, startedAtMillis: 0, bootId: clock.bootId(), passwordAt: previous?.passwordAt))
  }

  func biometricFailed() {
    guard var record = store.read() else { return }
    record.biometricFailures += 1
    try? store.write(record)
  }

  /// Whether only the password may open the wallet now; biometrics are not offered while true.
  func passwordRequired() -> Bool { PasswordPolicy.required(store.read(), clock: clock) }

  private func stamp() -> PasswordStamp {
    PasswordStamp(wallMillis: clock.wallMillis(), elapsedMillis: clock.elapsedMillis(), bootId: clock.bootId())
  }
}

enum PasswordPolicy {
  static let maxAgeMillis: Int64 = 72 * 60 * 60 * 1000
  static let biometricFailures = 5

  /// After a restart, after 72 hours on either clock, or after five failed biometric tries.
  /// A wall clock moved backwards cannot extend the time, because the boot clock still runs.
  static func required(_ record: AttemptRecord?, clock: BootClock) -> Bool {
    guard let record, let stamp = record.passwordAt else { return true }
    if stamp.bootId != clock.bootId() { return true }
    if clock.elapsedMillis() - stamp.elapsedMillis >= maxAgeMillis { return true }
    if clock.wallMillis() - stamp.wallMillis >= maxAgeMillis { return true }
    return record.biometricFailures >= biometricFailures
  }
}
