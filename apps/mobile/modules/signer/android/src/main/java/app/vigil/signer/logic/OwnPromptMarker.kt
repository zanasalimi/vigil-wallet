package app.vigil.signer.logic

/**
 * Marks a system prompt the app opened itself (a permission prompt, the document picker, the
 * biometric prompt, the share sheet), so the trip to the background it causes does not start
 * auto-lock. A mark lasts two minutes at most; after that the time away counts from when the
 * prompt opened. A mark set while the app is already away is ignored, so it cannot extend an
 * absence that has started. [now] is a boot-monotonic clock.
 */
class OwnPromptMarker(private val now: () -> Long) {
  private var markedAt: Long? = null
  private var away = false

  @Synchronized
  fun mark() {
    if (!away) markedAt = now()
  }

  @Synchronized
  fun enteredBackground() {
    away = true
  }

  @Synchronized
  fun becameActive() {
    away = false
    markedAt = null
  }

  @Synchronized
  fun deviceLocked() {
    markedAt = null
  }

  /** How long ago the marked prompt opened, or null when there is no live mark. */
  @Synchronized
  fun ageMillis(): Long? {
    val at = markedAt ?: return null
    val age = now() - at
    return if (age in 0..MAX_MILLIS) age else null
  }

  companion object {
    const val MAX_MILLIS = 120_000L
  }
}
