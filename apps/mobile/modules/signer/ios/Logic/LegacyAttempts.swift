import Foundation

/// What the counter stored before the core kept it: only the counts survive the conversion.
struct LegacyAttempts: Equatable {
  let attempts: Int
  let biometricFailures: Int

  /// More failures than the schedule has steps change nothing, so a huge stored count is not replayed.
  private static let replayCap = 20
  private static let biometricCap = 5
  private static let secondsPerStep: UInt64 = 3_601

  private struct Stored: Decodable {
    let attempts: Int
    let biometricFailures: Int?
  }

  /// The old Keychain record: JSON with the attempts and, once stamped, the failed scans.
  static func parse(_ data: Data) -> LegacyAttempts? {
    guard let stored = try? JSONDecoder().decode(Stored.self, from: data), stored.attempts >= 0 else { return nil }
    let scans = stored.biometricFailures ?? 0
    return scans >= 0 ? LegacyAttempts(attempts: stored.attempts, biometricFailures: scans) : nil
  }

  /// Replays the counts through the core on a boot that is not the current one, so the next attempt
  /// after the conversion starts the current wait again in full, as it would after a restart. The
  /// password counts as not yet entered, so it is asked once more.
  static func convert(_ legacy: LegacyAttempts, core: AttemptCore, now: AttemptClock) -> Data {
    var state = core.stateNew()
    var uptime: UInt64 = 0
    for _ in 0..<min(legacy.attempts, replayCap) {
      // Far enough apart that every step's wait has passed, so each replayed attempt is counted.
      uptime += secondsPerStep
      state = core.begin(state, clock: AttemptClock(wallSecs: now.wallSecs, bootId: now.bootId ^ 1, uptimeSecs: uptime)).state
    }
    for _ in 0..<min(legacy.biometricFailures, biometricCap) {
      state = core.biometricResult(state, matched: false)
    }
    return state
  }
}
