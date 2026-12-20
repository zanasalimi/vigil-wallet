package app.vigil.signer.logic

/** The arithmetic behind the bottom sheet that carries a password prompt, kept out of the views so it can be tested. */
object SheetLayout {
  /** Share of the sheet's height a drag must cover to count as a swipe away. */
  const val DISMISS_FRACTION = 0.35f

  /** Downward speed, in pixels a second, that counts as a flick however short the drag. */
  const val DISMISS_VELOCITY = 1200f

  /** The sheet sits above the keyboard when it is open and above the navigation bar when it is not. */
  fun bottomInset(navigationBar: Int, keyboard: Int): Int = maxOf(navigationBar, keyboard, 0)

  /** The room kept free above a tall sheet, so it never slides under the status bar. */
  fun topClearance(statusBar: Int, gap: Int): Int = maxOf(statusBar, 0) + maxOf(gap, 0)

  /** True when a downward drag of [drag] pixels, ending at [velocity], should close a sheet [height] pixels tall. */
  fun shouldDismiss(drag: Float, velocity: Float, height: Float): Boolean {
    if (drag <= 0f) return false
    return drag >= height * DISMISS_FRACTION || velocity >= DISMISS_VELOCITY
  }
}
