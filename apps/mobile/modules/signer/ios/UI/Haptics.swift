import UIKit

/// iOS haptics per the interaction table: light taps for keys and confirm, a warning when a
/// risky sheet opens, an error buzz for wrong PINs and blocked sheets.
enum Haptics {
  static func key() { UIImpactFeedbackGenerator(style: .light).impactOccurred() }
  static func holdComplete() { UIImpactFeedbackGenerator(style: .medium).impactOccurred() }
  static func warning() { UINotificationFeedbackGenerator().notificationOccurred(.warning) }
  static func error() { UINotificationFeedbackGenerator().notificationOccurred(.error) }
  static func success() { UINotificationFeedbackGenerator().notificationOccurred(.success) }
}
