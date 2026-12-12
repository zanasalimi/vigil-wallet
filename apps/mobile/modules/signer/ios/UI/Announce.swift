import UIKit

/// Spoken feedback for VoiceOver users. Posting is a no-op when no screen reader is running, so
/// callers do not need to check.
enum Announce {
  static func say(_ text: String) {
    UIAccessibility.post(notification: .announcement, argument: text)
  }

  /// A new screen took over, so focus moves to its first element.
  static func screenChanged() {
    UIAccessibility.post(notification: .screenChanged, argument: nil)
  }

  /// True while VoiceOver or Switch Control is running. Neither can press and hold, so controls
  /// that need a hold offer two steps instead. Voice Control has no public status to read; it
  /// reaches the same path through the "Sign" action on the hold control.
  static var holdUnavailable: Bool {
    UIAccessibility.isVoiceOverRunning || UIAccessibility.isSwitchControlRunning
  }
}
