package app.vigil.signer.logic

/**
 * The spring the design kit animates with: a mass on a spring with a damper, integrated in six
 * sub-steps per frame. The native screens step their own drawn values through it, so a hold ring,
 * an eye or a dot lands with the same weight and overshoot as in the kit.
 */
object SpringStep {
  private const val SUB_STEPS = 6

  /** Position and velocity after [seconds], moving toward [target]. */
  fun advance(
    position: Float,
    velocity: Float,
    target: Float,
    stiffness: Float,
    damping: Float,
    mass: Float,
    seconds: Float,
  ): Pair<Float, Float> {
    var x = position
    var v = velocity
    val h = seconds / SUB_STEPS
    repeat(SUB_STEPS) {
      v += ((-stiffness * (x - target) - damping * v) / mass) * h
      x += v * h
    }
    return x to v
  }

  /** Close enough to the target and slow enough to stop, by the kit's own rule. */
  fun atRest(position: Float, velocity: Float, target: Float, epsilon: Float): Boolean =
    kotlin.math.abs(velocity) < epsilon * REST_SPEED && kotlin.math.abs(position - target) < epsilon

  private const val REST_SPEED = 12f
}
