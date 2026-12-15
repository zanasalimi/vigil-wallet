package app.vigil.signer.logic

/** The phone's clocks at one moment, as the core reads them: Unix seconds, a boot id and seconds since boot. */
data class AttemptClock(val wallSecs: Long, val bootId: Long, val uptimeSecs: Long)

/** Where the clocks come from. The boot id changes on every restart and the uptime keeps counting through sleep. */
interface BootClock {
  fun now(): AttemptClock
}

/** What [AttemptCore.begin] returns: the state to store before the check runs, and the seconds left to wait. */
class AttemptCheck(val state: ByteArray, val waitSecs: Long)

/**
 * The core's attempt counter. The state is opaque bytes that this module only stores; every rule
 * (free attempts, waits, the 72 hours, failed biometrics) lives in the core.
 */
interface AttemptCore {
  fun stateNew(): ByteArray

  fun begin(state: ByteArray, clock: AttemptClock): AttemptCheck

  fun waitSecs(state: ByteArray, clock: AttemptClock): Long

  fun passwordUnlocked(state: ByteArray, clock: AttemptClock): ByteArray

  fun biometricResult(state: ByteArray, matched: Boolean): ByteArray

  fun passwordRequired(state: ByteArray, clock: AttemptClock): Boolean
}

/**
 * Where the state survives restarts, as the bytes the core wrote. The Android implementation
 * seals it under the `wrap` key. [read] returns null for a missing record and may throw for one it
 * cannot open; the counter treats both as the worst case.
 */
interface AttemptStore {
  fun read(): ByteArray?

  fun write(state: ByteArray)
}

sealed interface AttemptGate {
  data object Open : AttemptGate

  data class LockedOut(val remainingMillis: Long) : AttemptGate
}

class LockedOutException(val remainingMillis: Long) : Exception("Password entry is locked out")

/**
 * One counter for both slots. It is written before the key derivation starts, so killing the
 * app mid-attempt never gives a free guess, and cleared only by a correct password.
 *
 * A missing or unreadable record means it was deleted or damaged, which an attacker gains from by
 * resetting the count, so the core reads it as the longest wait and as needing the password.
 * A record from before the core kept the counter is converted on first read and never to a
 * lower count.
 */
class AttemptCounter(
  private val store: AttemptStore,
  private val core: AttemptCore,
  private val clock: BootClock,
) {
  /** How many wrong passwords have been counted since the last correct one; the maximum for a damaged record. */
  val failedAttempts: Int
    get() = AttemptStateView.failures(load())

  /** Creates the record for a freshly provisioned wallet, whose password was just set. */
  fun initialize() {
    store.write(core.passwordUnlocked(core.stateNew(), clock.now()))
  }

  fun gate(): AttemptGate {
    val waitSecs = try {
      core.waitSecs(load(), clock.now())
    } catch (_: Exception) {
      return AttemptGate.LockedOut(LONGEST_WAIT_MILLIS)
    }
    return if (waitSecs == 0L) AttemptGate.Open else AttemptGate.LockedOut(waitSecs * MILLIS_PER_SECOND)
  }

  /** Counts an attempt and persists it. Throws while locked out, without counting. */
  fun begin() {
    val check = try {
      core.begin(load(), clock.now())
    } catch (_: Exception) {
      throw LockedOutException(LONGEST_WAIT_MILLIS)
    }
    // Stored even when the attempt is refused: the core may have restarted a wait that a reboot cut short.
    store.write(check.state)
    if (check.waitSecs > 0) throw LockedOutException(check.waitSecs * MILLIS_PER_SECOND)
  }

  /** Throws while locked out, for a step that is no guess at the password and so is not counted. */
  fun ensureOpen() {
    (gate() as? AttemptGate.LockedOut)?.let { throw LockedOutException(it.remainingMillis) }
  }

  fun passwordSucceeded() {
    store.write(core.passwordUnlocked(load(), clock.now()))
  }

  /** A biometric unlock keeps the count and the password's age; it only ends the run of failed scans. */
  fun biometricSucceeded() {
    store.write(core.biometricResult(load(), matched = true))
  }

  fun biometricFailed() {
    store.write(core.biometricResult(load(), matched = false))
  }

  /** Whether only the password may open the wallet now; biometrics are not offered while true. */
  fun passwordRequired(): Boolean =
    try {
      core.passwordRequired(load(), clock.now())
    } catch (_: Exception) {
      true
    }

  private fun load(): ByteArray {
    val raw = try {
      store.read()
    } catch (_: Exception) {
      null
    } ?: return ByteArray(0)
    if (AttemptStateView.isCurrent(raw)) return raw
    val legacy = LegacyAttempts.parse(raw) ?: return raw
    val converted = try {
      LegacyAttempts.convert(legacy, core, clock.now())
    } catch (_: Exception) {
      return ByteArray(0)
    }
    // If this write fails the next read converts again, to the same state.
    runCatching { store.write(converted) }
    return converted
  }

  private companion object {
    const val MILLIS_PER_SECOND = 1_000L
    const val LONGEST_WAIT_MILLIS = AttemptSchedule.LONGEST_WAIT_MILLIS
  }
}

/** The one thing this module reads out of the core's state bytes: how many failures are counted. */
object AttemptStateView {
  const val LENGTH = 47
  private const val VERSION: Byte = 1

  fun isCurrent(state: ByteArray): Boolean = state.size == LENGTH && state[0] == VERSION

  /** Big-endian u32 after the version byte. Anything that is not the core's state counts as the maximum. */
  fun failures(state: ByteArray): Int {
    if (!isCurrent(state)) return Int.MAX_VALUE
    var value = 0L
    for (index in 1..4) value = value shl 8 or (state[index].toLong() and 0xff)
    return value.coerceAtMost(Int.MAX_VALUE.toLong()).toInt()
  }
}
