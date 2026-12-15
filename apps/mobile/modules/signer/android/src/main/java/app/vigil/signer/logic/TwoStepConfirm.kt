package app.vigil.signer.logic

/**
 * The two-step stand-in for press-and-hold, for people who cannot hold: the first activation
 * arms the control, a second one inside the window confirms. A second step that stays armed
 * forever could be hit by accident, so the window lapses. Time is passed in, so tests need no clock.
 */
class TwoStepConfirm(private val windowMillis: Long = WINDOW_MILLIS) {
  private var armedAt: Long? = null

  val armed: Boolean
    get() = armedAt != null

  /** Returns true when this activation confirms; otherwise it armed (or re-armed after a lapse). */
  fun activate(nowMillis: Long): Boolean {
    val since = armedAt
    if (since != null && nowMillis - since <= windowMillis) {
      armedAt = null
      return true
    }
    armedAt = nowMillis
    return false
  }

  /** Called when the window ends or the screen leaves, so a later activation starts from the first step. */
  fun disarm() {
    armedAt = null
  }

  companion object {
    const val WINDOW_MILLIS = SheetController.ARM_WINDOW_MILLIS
  }
}
