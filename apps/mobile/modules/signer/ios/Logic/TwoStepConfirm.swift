import Foundation

/// The two-step stand-in for press-and-hold, for people who cannot hold: the first activation
/// arms the control, a second one inside the window confirms. A second step that stays armed
/// forever could be hit by accident, so the window lapses. Time is passed in, so tests need no clock.
final class TwoStepConfirm {
  static let windowMillis = SheetController.armWindowMillis

  private let window: Int64
  private var armedAt: Int64?

  init(windowMillis: Int64 = TwoStepConfirm.windowMillis) { window = windowMillis }

  var armed: Bool { armedAt != nil }

  /// Returns true when this activation confirms; otherwise it armed (or re-armed after a lapse).
  func activate(nowMillis: Int64) -> Bool {
    if let since = armedAt, nowMillis - since <= window {
      armedAt = nil
      return true
    }
    armedAt = nowMillis
    return false
  }

  /// Called when the window ends or the screen leaves, so a later activation starts from the first step.
  func disarm() { armedAt = nil }
}
