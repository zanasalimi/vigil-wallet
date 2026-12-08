import Foundation

/// The persisted state of the one counter shared by both slots.
struct AttemptRecord: Equatable {
  var attempts: Int
  var startedAtMillis: Int64
  var bootId: String
}

/// Where the counter survives restarts. The iOS implementation keeps it in the Keychain.
protocol AttemptStore: AnyObject {
  func read() -> AttemptRecord?
  func write(_ record: AttemptRecord)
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
final class AttemptCounter {
  private let store: AttemptStore
  private let clock: BootClock

  init(store: AttemptStore, clock: BootClock) {
    self.store = store
    self.clock = clock
  }

  var failedAttempts: Int { store.read()?.attempts ?? 0 }

  func gate() -> AttemptGate {
    guard let record = store.read() else { return .open }
    let delay = AttemptSchedule.delayAfter(record.attempts)
    if delay == 0 { return .open }
    // After a reboot the elapsed clock restarted, so the delay starts over in full.
    let waited = record.bootId == clock.bootId() ? clock.elapsedMillis() - record.startedAtMillis : 0
    let remaining = delay - max(waited, 0)
    return remaining > 0 ? .lockedOut(remainingMillis: remaining) : .open
  }

  /// Counts an attempt and persists it. Throws while locked out, without counting.
  func begin() throws {
    if case let .lockedOut(remaining) = gate() { throw LockedOutError(remainingMillis: remaining) }
    store.write(AttemptRecord(
      attempts: failedAttempts + 1, startedAtMillis: clock.elapsedMillis(), bootId: clock.bootId()))
  }

  func succeeded() {
    store.write(AttemptRecord(attempts: 0, startedAtMillis: 0, bootId: clock.bootId()))
  }
}
