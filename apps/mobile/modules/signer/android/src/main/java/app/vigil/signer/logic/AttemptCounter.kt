package app.vigil.signer.logic

/** The persisted state of the one counter shared by both slots. */
data class AttemptRecord(val attempts: Int, val startedAtMillis: Long, val bootId: String)

/** Where the counter survives restarts. The Android implementation seals it under the `wrap` key. */
interface AttemptStore {
  fun read(): AttemptRecord?

  fun write(record: AttemptRecord)
}

/**
 * Time that keeps running while the app is dead and restarts at boot, so a lock-out cannot be
 * waited out by killing the process and cannot be shortened by changing the wall clock.
 */
interface BootClock {
  fun elapsedMillis(): Long

  /** Changes on every reboot. */
  fun bootId(): String
}

sealed interface AttemptGate {
  data object Open : AttemptGate

  data class LockedOut(val remainingMillis: Long) : AttemptGate
}

class LockedOutException(val remainingMillis: Long) : Exception("PIN entry is locked out")

/**
 * One counter for both slots. It is written before the key derivation starts, so killing the
 * app mid-attempt never gives a free guess, and cleared only by a correct PIN.
 */
class AttemptCounter(private val store: AttemptStore, private val clock: BootClock) {
  val failedAttempts: Int
    get() = store.read()?.attempts ?: 0

  fun gate(): AttemptGate {
    val record = store.read() ?: return AttemptGate.Open
    val delay = AttemptSchedule.delayAfter(record.attempts)
    if (delay == 0L) return AttemptGate.Open
    // After a reboot the elapsed clock restarted, so the delay starts over in full.
    val waited = if (record.bootId == clock.bootId()) clock.elapsedMillis() - record.startedAtMillis else 0
    val remaining = delay - waited.coerceAtLeast(0)
    return if (remaining > 0) AttemptGate.LockedOut(remaining) else AttemptGate.Open
  }

  /** Counts an attempt and persists it. Throws while locked out, without counting. */
  fun begin() {
    val gate = gate()
    if (gate is AttemptGate.LockedOut) throw LockedOutException(gate.remainingMillis)
    store.write(AttemptRecord(failedAttempts + 1, clock.elapsedMillis(), clock.bootId()))
  }

  fun succeeded() {
    store.write(AttemptRecord(0, 0, clock.bootId()))
  }
}
