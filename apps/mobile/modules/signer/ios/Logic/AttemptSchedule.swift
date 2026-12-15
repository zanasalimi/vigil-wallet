import Foundation

/// How long a wrong password costs. The first ten attempts are free because typos are common
/// with text; from the tenth failure on, each failure adds a longer wait. The wallet is never
/// erased at any count.
enum AttemptSchedule {
  static let freeAttempts = 10

  /// From this many failures on, the entry says how many free tries are left.
  private static let warnFrom = 8

  private static let delaysMillis: [Int64] = [30_000, 60_000, 300_000, 900_000, 3_600_000]

  /// The longest wait, imposed when the counter's record is missing or cannot be read.
  static let maxDelayMillis: Int64 = 3_600_000

  /// Wait imposed after `failedAttempts` failures in a row, zero while attempts are still free.
  static func delayAfter(_ failedAttempts: Int) -> Int64 {
    if failedAttempts < freeAttempts { return 0 }
    return delaysMillis[min(failedAttempts - freeAttempts, delaysMillis.count - 1)]
  }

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
    if hours > 0 {
      return String(format: "%d:%02d:%02d", Int(hours), Int(minutes), Int(rest))
    }
    return String(format: "%d:%02d", Int(minutes), Int(rest))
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
  if !wrongPassword { return .failed }
  return .wrong(triesLeft: AttemptSchedule.triesLeftBeforeWait(failedAttempts))
}
