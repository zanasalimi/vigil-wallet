import Foundation

/// The persisted state of the one counter shared by both slots.
struct AttemptRecord: Equatable {
  var attempts: Int
  var startedAtMillis: Int64
  var bootId: String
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
}

enum AttemptGate: Equatable {
  case open
  case lockedOut(remainingMillis: Int64)
}

struct LockedOutError: Error, Equatable {
  let remainingMillis: Int64
}

/// One counter for both slots. It is written before the key derivation starts, so killing the
/// app mid-attempt never gives a free guess, and cleared only by a correct PIN.
///
/// The record is created when the wallet is provisioned. A missing or unreadable record means it
/// was deleted or damaged, which an attacker gains from by resetting the count, so it reads as
/// locked out at the longest delay rather than as zero attempts.
final class AttemptCounter {
  private let store: AttemptStore
  private let clock: BootClock

  init(store: AttemptStore, clock: BootClock) {
    self.store = store
    self.clock = clock
  }

  var failedAttempts: Int { store.read()?.attempts ?? Int.max }

  /// Creates the record for a freshly provisioned wallet. Throws if it cannot be persisted.
  func initialize() throws {
    try store.write(AttemptRecord(attempts: 0, startedAtMillis: 0, bootId: clock.bootId()))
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
    try store.write(AttemptRecord(
      attempts: failedAttempts + 1, startedAtMillis: clock.elapsedMillis(), bootId: clock.bootId()))
  }

  /// A write that fails here leaves the old, higher count in place, which only errs towards
  /// locking, so the failure is not surfaced.
  func succeeded() {
    try? store.write(AttemptRecord(attempts: 0, startedAtMillis: 0, bootId: clock.bootId()))
  }
}

extension AttemptCounter {
  /// Counts an attempt for a PIN pad. A wait in force closes the pad; an attempt that cannot be
  /// recorded does not run, and says so, so the pad is never left blank.
  func beginForPad() -> PinSubmitResult? {
    do {
      try begin()
      return nil
    } catch is LockedOutError {
      return .lockedOut
    } catch {
      return .rejected(message: Copy.unlockFailed)
    }
  }
}
