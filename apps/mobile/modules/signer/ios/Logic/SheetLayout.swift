import CoreGraphics

/// The arithmetic behind the bottom sheet that carries a password prompt, kept out of the views so it can be tested.
enum SheetLayout {
  /// Share of the sheet's height a drag must cover to count as a swipe away.
  static let dismissFraction: CGFloat = 0.35

  /// True when a downward drag should close a sheet `height` points tall. `drag` is where the finger
  /// is, `predictedEnd` where the system expects the motion to come to rest, so a quick flick counts
  /// however short the drag.
  static func shouldDismiss(drag: CGFloat, predictedEnd: CGFloat, height: CGFloat) -> Bool {
    guard drag > 0 else { return false }
    return max(drag, predictedEnd) >= height * dismissFraction
  }
}
