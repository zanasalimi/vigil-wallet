package app.vigil.signer.logic

/**
 * Where the lock screen's eyes look while a password is typed. The only input is how many
 * characters there are: the eyes never learn which ones, and nothing here goes to JavaScript.
 * The eyes sweep from the left edge to the right as the password grows to [FULL_AT] characters,
 * then stay put, so a longer password is not given away by a longer sweep.
 */
object Gaze {
  /** The length at which the eyes look straight ahead. */
  const val CENTRED_AT = 8

  /** The length from which they look fully right. */
  const val FULL_AT = 16

  /** How far down they look while someone types, as a share of the way to the bottom. */
  const val DOWN = 0.6f

  /** How long after the last key they drift back to the middle. */
  const val DRIFT_BACK_MILLIS = 900L

  /** -1 (left) to 1 (right) for a password of [length] characters. */
  fun across(length: Int): Float =
    ((length - CENTRED_AT).toFloat() / (FULL_AT - CENTRED_AT)).coerceIn(-1f, 1f)
}

/** Whatever draws the eyes. It takes a direction, never a length or a character. */
fun interface GazeSink {
  fun look(across: Float, down: Float)
}

/**
 * Joins a password field to the eyes drawn beside it, inside the app's own process. The field
 * hands over a character count and the eyes receive a direction; neither goes through the bridge
 * to JavaScript, so a script cannot watch someone type.
 */
class GazeLink {
  private var sink: GazeSink? = null

  fun attach(target: GazeSink) {
    sink = target
  }

  fun detach(target: GazeSink) {
    if (sink === target) sink = null
  }

  fun typed(length: Int) {
    sink?.look(Gaze.across(length), Gaze.DOWN)
  }
}
