package app.vigil.signer.logic

/**
 * How long a wrong PIN costs. The first five attempts are free, and from the sixth failure on
 * each failure adds a longer wait. The wallet is never erased at any count.
 */
object AttemptSchedule {
  const val FREE_ATTEMPTS = 5

  private val delaysMillis = longArrayOf(30_000, 60_000, 300_000, 900_000, 3_600_000)

  /** The longest wait, imposed when the counter's record is missing or cannot be read. */
  val maxDelayMillis: Long = delaysMillis.last()

  /** Wait imposed after [failedAttempts] failures in a row, zero while attempts are still free. */
  fun delayAfter(failedAttempts: Int): Long {
    if (failedAttempts <= FREE_ATTEMPTS) return 0
    val step = (failedAttempts - FREE_ATTEMPTS - 1).coerceAtMost(delaysMillis.lastIndex)
    return delaysMillis[step]
  }

  /** `m:ss`, or `h:mm:ss` above an hour, as the lock-out copy shows it. */
  fun countdown(remainingMillis: Long): String {
    val seconds = (remainingMillis.coerceAtLeast(0) + 999) / 1000
    val hours = seconds / 3600
    val minutes = seconds % 3600 / 60
    val rest = seconds % 60
    return if (hours > 0) {
      "%d:%02d:%02d".format(hours, minutes, rest)
    } else {
      "%d:%02d".format(minutes, rest)
    }
  }
}
