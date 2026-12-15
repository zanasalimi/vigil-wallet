package app.vigil.signer.logic

/** When the password last opened the wallet, on both clocks, so either one can expire it. */
data class PasswordStamp(val wallMillis: Long, val elapsedMillis: Long, val bootId: String)

/**
 * The persisted state shared by both slots: the attempt counter, the last password unlock and
 * the biometric failures since the last success. Both personas read and write the same record,
 * so nothing in it tells them apart.
 */
data class AttemptRecord(
  val attempts: Int,
  val startedAtMillis: Long,
  val bootId: String,
  val passwordAt: PasswordStamp? = null,
  val biometricFailures: Int = 0,
)

/**
 * Where the counter survives restarts. The Android implementation seals it under the `wrap` key.
 * [read] returns null for a missing record and may throw for one it cannot open; the counter
 * treats both as the worst case.
 */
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

  /** Only for the password's maximum age, which either clock can end. */
  fun wallMillis(): Long = System.currentTimeMillis()
}

sealed interface AttemptGate {
  data object Open : AttemptGate

  data class LockedOut(val remainingMillis: Long) : AttemptGate
}

class LockedOutException(val remainingMillis: Long) : Exception("Password entry is locked out")

/**
 * One counter for both slots. It is written before the key derivation starts, so killing the
 * app mid-attempt never gives a free guess, and cleared only by a correct password or a
 * biometric unlock.
 *
 * The record is created when the wallet is provisioned. A missing or unreadable record means it
 * was deleted or damaged, which an attacker gains from by resetting the count, so it reads as
 * locked out at the longest delay rather than as zero attempts, and as needing the password.
 */
class AttemptCounter(private val store: AttemptStore, private val clock: BootClock) {
  val failedAttempts: Int
    get() = load()?.attempts ?: Int.MAX_VALUE

  /** Creates the record for a freshly provisioned wallet, whose password was just set. */
  fun initialize() {
    store.write(AttemptRecord(0, 0, clock.bootId(), stamp()))
  }

  // Any failure to open the record, whatever the keystore throws, must lock rather than open.
  private fun load(): AttemptRecord? = try {
    store.read()
  } catch (_: Exception) {
    null
  }

  fun gate(): AttemptGate {
    val record = load() ?: return AttemptGate.LockedOut(AttemptSchedule.maxDelayMillis)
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
    val record = load() ?: throw LockedOutException(AttemptSchedule.maxDelayMillis)
    store.write(record.copy(attempts = record.attempts + 1, startedAtMillis = clock.elapsedMillis(), bootId = clock.bootId()))
  }

  fun passwordSucceeded() {
    store.write(AttemptRecord(0, 0, clock.bootId(), stamp()))
  }

  /** A counted check that succeeded without the password, such as a backup seal: only the count goes. */
  fun cleared() {
    val record = load() ?: return
    store.write(record.copy(attempts = 0, startedAtMillis = 0))
  }

  /** A biometric unlock clears the count but keeps the password's age running. */
  fun biometricSucceeded() {
    val previous = load()
    store.write(AttemptRecord(0, 0, clock.bootId(), previous?.passwordAt))
  }

  fun biometricFailed() {
    val record = load() ?: return
    store.write(record.copy(biometricFailures = record.biometricFailures + 1))
  }

  /** Whether only the password may open the wallet now; biometrics are not offered while true. */
  fun passwordRequired(): Boolean = PasswordPolicy.required(load(), clock)

  private fun stamp() = PasswordStamp(clock.wallMillis(), clock.elapsedMillis(), clock.bootId())
}

object PasswordPolicy {
  const val MAX_AGE_MILLIS = 72L * 60 * 60 * 1000
  const val BIOMETRIC_FAILURES = 5

  /**
   * After a restart, after 72 hours on either clock, or after five failed biometric tries.
   * A wall clock moved backwards cannot extend the time, because the boot clock still runs.
   */
  fun required(record: AttemptRecord?, clock: BootClock): Boolean {
    val stamp = record?.passwordAt ?: return true
    if (stamp.bootId != clock.bootId()) return true
    if (clock.elapsedMillis() - stamp.elapsedMillis >= MAX_AGE_MILLIS) return true
    if (clock.wallMillis() - stamp.wallMillis >= MAX_AGE_MILLIS) return true
    return record.biometricFailures >= BIOMETRIC_FAILURES
  }
}
