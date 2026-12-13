import Foundation

/// Time bookkeeping for hold-to-confirm. The view feeds it frame times; it never reads a clock
/// itself, so the 1.2 s rule is tested without sleeping.
final class HoldGesture {
  static let holdMillis: Int64 = 1_200
  static let guardedHoldMillis: Int64 = 3_000

  private let durationMillis: Int64
  private var startedAt: Int64?

  init(durationMillis: Int64 = HoldGesture.holdMillis) {
    self.durationMillis = durationMillis
  }

  var holding: Bool { startedAt != nil }

  func press(_ nowMillis: Int64) { startedAt = nowMillis }

  /// Fraction of the hold completed, 0 when not pressed.
  func progress(_ nowMillis: Int64) -> Float {
    guard let start = startedAt else { return 0 }
    return min(max(Float(nowMillis - start) / Float(durationMillis), 0), 1)
  }

  /// True once, when the hold has lasted long enough. Further calls report false.
  func completed(_ nowMillis: Int64) -> Bool {
    guard let start = startedAt else { return false }
    if nowMillis - start < durationMillis { return false }
    startedAt = nil
    return true
  }

  /// An early release abandons the hold.
  func release() { startedAt = nil }
}
