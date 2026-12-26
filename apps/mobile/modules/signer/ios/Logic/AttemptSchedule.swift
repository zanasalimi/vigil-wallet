import Foundation

/// What the entry says about the attempts. The waits themselves are the core's; only the wording
/// around them is here. The wallet is never erased at any count.
enum AttemptSchedule {
  /// From this many failures on, the entry says how many free tries are left.
  private static let warnFrom = 8
  private static let freeAttempts = 10

  /// Free tries left before the first wait, told only when few remain.
  static func triesLeftBeforeWait(_ failedAttempts: Int) -> Int? {
    (warnFrom..<freeAttempts).contains(failedAttempts) ? freeAttempts - failedAttempts : nil
  }

  /// `m:ss`, or `h:mm:ss` above an hour, as the lock-out copy shows it.
  static func countdown(_ remainingMillis: Int64) -> String {
    let seconds = (max(remainingMillis, 0) + 999) / 1000
    let hours = seconds / 3600
    let minutes = seconds % 3600 / 60
    let rest = seconds % 60
    return hours > 0
      ? String(format: "%d:%02d:%02d", hours, minutes, rest)
      : String(format: "%d:%02d", minutes, rest)
  }
}

/// What the password entry says after an attempt failed.
enum EntryVerdict: Equatable {
  case lockedOut(remainingMillis: Int64)
  /// `triesLeft` is set only when the first wait is close.
  case wrong(triesLeft: Int?)
  case failed
}

/// A wait that has just started outranks every message, whatever the failure was, because the
/// entry must close the moment the attempts stop being free.
func entryVerdict(_ gate: AttemptGate, wrongPassword: Bool, failedAttempts: Int) -> EntryVerdict {
  if case let .lockedOut(remaining) = gate { return .lockedOut(remainingMillis: remaining) }
  guard wrongPassword else { return .failed }
  return .wrong(triesLeft: AttemptSchedule.triesLeftBeforeWait(failedAttempts))
}
