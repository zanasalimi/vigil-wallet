import Foundation

/// Marks a system prompt the app opened itself (a permission prompt, the document picker, the
/// share sheet), so the trip to the background it causes does not start auto-lock. A mark lasts
/// two minutes at most; after that the time away counts from when the prompt opened. A mark set
/// while the app is already away is ignored, so it cannot extend an absence that has started.
/// `now` is a boot-monotonic clock. Used on the main actor only.
final class OwnPromptMarker {
  static let maxMillis: Int64 = 120_000

  private let now: () -> Int64
  private var markedAt: Int64?
  private var away = false

  init(now: @escaping () -> Int64) { self.now = now }

  func mark() {
    if !away { markedAt = now() }
  }

  func enteredBackground() { away = true }

  func becameActive() {
    away = false
    markedAt = nil
  }

  func deviceLocked() { markedAt = nil }

  /// How long ago the marked prompt opened, or nil when there is no live mark.
  func ageMillis() -> Int64? {
    guard let markedAt else { return nil }
    let age = now() - markedAt
    return (0...Self.maxMillis).contains(age) ? age : nil
  }
}
