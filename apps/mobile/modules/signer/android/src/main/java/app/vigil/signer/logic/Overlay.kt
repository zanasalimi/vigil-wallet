package app.vigil.signer.logic

import android.view.MotionEvent

/** Whether a touch came through another window that sits over ours, wholly or in part. */
object Overlay {
  private const val OBSCURED = MotionEvent.FLAG_WINDOW_IS_OBSCURED or MotionEvent.FLAG_WINDOW_IS_PARTIALLY_OBSCURED

  fun isObscured(flags: Int): Boolean = flags and OBSCURED != 0
}
