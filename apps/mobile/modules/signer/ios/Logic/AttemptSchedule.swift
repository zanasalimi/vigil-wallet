import Foundation

/// How long a wrong PIN costs. The first five attempts are free, and from the sixth failure on
/// each failure adds a longer wait. The wallet is never erased at any count.
enum AttemptSchedule {
  static let freeAttempts = 5

  private static let delaysMillis: [Int64] = [30_000, 60_000, 300_000, 900_000, 3_600_000]

  /// The longest wait, imposed when the counter's record is missing or cannot be read.
  static let maxDelayMillis: Int64 = 3_600_000

  /// Wait imposed after `failedAttempts` failures in a row, zero while attempts are still free.
  static func delayAfter(_ failedAttempts: Int) -> Int64 {
    if failedAttempts <= freeAttempts { return 0 }
    let step = min(failedAttempts - freeAttempts - 1, delaysMillis.count - 1)
    return delaysMillis[step]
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
