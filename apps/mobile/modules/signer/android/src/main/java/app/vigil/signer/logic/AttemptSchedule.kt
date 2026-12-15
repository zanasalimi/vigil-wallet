package app.vigil.signer.logic

/**
 * How long a wrong password costs. The first ten attempts are free because typos are common
 * with text; from the tenth failure on, each failure adds a longer wait. The wallet is never
 * erased at any count.
 */
object AttemptSchedule {
  const val FREE_ATTEMPTS = 10

  /** From this many failures on, the entry says how many free tries are left. */
  private const val WARN_FROM = 8

  private val delaysMillis = longArrayOf(30_000, 60_000, 300_000, 900_000, 3_600_000)

  /** The longest wait, imposed when the counter's record is missing or cannot be read. */
  val maxDelayMillis: Long = delaysMillis.last()

  /** Wait imposed after [failedAttempts] failures in a row, zero while attempts are still free. */
  fun delayAfter(failedAttempts: Int): Long {
    if (failedAttempts < FREE_ATTEMPTS) return 0
    val step = (failedAttempts - FREE_ATTEMPTS).coerceAtMost(delaysMillis.lastIndex)
    return delaysMillis[step]
  }

  /** Free tries left before the first wait, told only when few remain. */
  fun triesLeftBeforeWait(failedAttempts: Int): Int? =
    if (failedAttempts in WARN_FROM until FREE_ATTEMPTS) FREE_ATTEMPTS - failedAttempts else null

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

/** What the password entry says after an attempt failed. */
sealed interface EntryVerdict {
  data class LockedOut(val remainingMillis: Long) : EntryVerdict

  /** [triesLeft] is set only when the first wait is close. */
  data class Wrong(val triesLeft: Int?) : EntryVerdict

  data object Failed : EntryVerdict
}

/**
 * A wait that has just started outranks every message, whatever the failure was, because the
 * entry must close the moment the attempts stop being free.
 */
fun entryVerdict(gate: AttemptGate, wrongPassword: Boolean, failedAttempts: Int): EntryVerdict = when {
  gate is AttemptGate.LockedOut -> EntryVerdict.LockedOut(gate.remainingMillis)
  !wrongPassword -> EntryVerdict.Failed
  else -> EntryVerdict.Wrong(AttemptSchedule.triesLeftBeforeWait(failedAttempts))
}
