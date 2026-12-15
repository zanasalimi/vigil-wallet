package app.vigil.signer.logic

/**
 * What the entry says about the attempts. The waits themselves are the core's; only the wording
 * around them is here. The wallet is never erased at any count.
 */
object AttemptSchedule {
  /** From this many failures on, the entry says how many free tries are left. */
  private const val WARN_FROM = 8

  private const val FREE_ATTEMPTS = 10

  /** The longest wait the core imposes, assumed when the counter cannot be read at all. */
  const val LONGEST_WAIT_MILLIS: Long = 3_600_000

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
