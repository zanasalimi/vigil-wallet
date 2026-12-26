import Foundation

/// The spring the design kit animates with: a mass on a spring with a damper, integrated in six
/// sub-steps per frame. The native screens step their own drawn values through it, so an eye or a
/// dot lands with the same weight and overshoot as in the kit.
enum SpringStep {
  private static let subSteps = 6
  private static let restSpeed: Float = 12

  /// Position and velocity after `seconds`, moving toward `target`.
  static func advance(
    position: Float, velocity: Float, target: Float, stiffness: Float, damping: Float, mass: Float,
    seconds: Float
  ) -> (position: Float, velocity: Float) {
    var x = position
    var v = velocity
    let h = seconds / Float(subSteps)
    for _ in 0..<subSteps {
      v += ((-stiffness * (x - target) - damping * v) / mass) * h
      x += v * h
    }
    return (x, v)
  }

  /// Close enough to the target and slow enough to stop, by the kit's own rule.
  static func atRest(position: Float, velocity: Float, target: Float, epsilon: Float) -> Bool {
    abs(velocity) < epsilon * restSpeed && abs(position - target) < epsilon
  }
}
