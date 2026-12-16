import UIKit

/// iOS haptics per the kit's interaction table: a light tap for keys and presses, a soft tick at
/// each quarter of a hold, a selection tick for a passed check, a warning for a doubtful one, an
/// error buzz for wrong PINs and refusals. Android plays only the stronger ones, because its
/// motors turn a light tick into a buzz.
enum Haptics {
  static func key() { UIImpactFeedbackGenerator(style: .light).impactOccurred() }
  static func soft() { UIImpactFeedbackGenerator(style: .soft).impactOccurred() }
  static func selection() { UISelectionFeedbackGenerator().selectionChanged() }
  static func warning() { UINotificationFeedbackGenerator().notificationOccurred(.warning) }
  static func error() { UINotificationFeedbackGenerator().notificationOccurred(.error) }
  static func success() { UINotificationFeedbackGenerator().notificationOccurred(.success) }
}
