import Foundation

/// Where the lock screen's eyes look while a password is typed. The only input is how many
/// characters there are: the eyes never learn which ones, and nothing here goes to JavaScript.
/// The eyes sweep from the left edge to the right as the password grows to `fullAt` characters,
/// then stay put, so a longer password is not given away by a longer sweep.
enum Gaze {
  /// The length at which the eyes look straight ahead.
  static let centredAt = 8
  /// The length from which they look fully right.
  static let fullAt = 16
  /// How far down they look while someone types, as a share of the way to the bottom.
  static let down: Float = 0.6
  /// How long after the last key they drift back to the middle.
  static let driftBackSeconds: TimeInterval = 0.9

  /// -1 (left) to 1 (right) for a password of `length` characters.
  static func across(_ length: Int) -> Float {
    let sweep = Float(length - centredAt) / Float(fullAt - centredAt)
    return min(max(sweep, -1), 1)
  }
}

/// Whatever draws the eyes. It takes a direction, never a length or a character.
@MainActor
protocol GazeSink: AnyObject {
  func look(across: Float, down: Float)
}

/// Joins a password field to the eyes drawn beside it, inside the app's own process. The field
/// hands over a character count and the eyes receive a direction; neither goes through the bridge
/// to JavaScript, so a script cannot watch someone type.
@MainActor
final class GazeLink {
  private weak var sink: GazeSink?

  func attach(_ target: GazeSink) { sink = target }

  func detach(_ target: GazeSink) {
    if sink === target { sink = nil }
  }

  func typed(_ length: Int) {
    sink?.look(across: Gaze.across(length), down: Gaze.down)
  }
}
