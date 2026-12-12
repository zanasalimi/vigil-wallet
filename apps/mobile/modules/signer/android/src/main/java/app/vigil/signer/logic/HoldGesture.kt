package app.vigil.signer.logic

/**
 * Time bookkeeping for hold-to-confirm. The view feeds it frame times; it never reads a clock
 * itself, so the 1.2 s rule is tested without sleeping.
 */
class HoldGesture(private val durationMillis: Long = HOLD_MILLIS) {
  private var startedAt: Long? = null

  val holding: Boolean
    get() = startedAt != null

  fun press(nowMillis: Long) {
    startedAt = nowMillis
  }

  /** Fraction of the hold completed, 0 when not pressed. */
  fun progress(nowMillis: Long): Float {
    val start = startedAt ?: return 0f
    return ((nowMillis - start).toFloat() / durationMillis).coerceIn(0f, 1f)
  }

  /** True once, when the hold has lasted long enough. Further calls report false. */
  fun completed(nowMillis: Long): Boolean {
    val start = startedAt ?: return false
    if (nowMillis - start < durationMillis) return false
    startedAt = null
    return true
  }

  /** An early release abandons the hold. */
  fun release() {
    startedAt = null
  }

  companion object {
    const val HOLD_MILLIS = 1_200L
    const val GUARDED_HOLD_MILLIS = 3_000L
  }
}
