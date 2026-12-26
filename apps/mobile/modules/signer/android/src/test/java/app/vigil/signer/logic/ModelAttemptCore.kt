package app.vigil.signer.logic

import java.nio.ByteBuffer

/**
 * The core's attempt rules written out again for the JVM, where the Rust library is not loaded.
 * It follows the core's encoding byte for byte, so the module's tests drive the same state
 * bytes the real functions produce.
 */
class ModelAttemptCore : AttemptCore {
  private data class State(
    val failures: Long,
    val lastBoot: Long,
    val lastUptime: Long,
    val passwordWall: Long,
    val passwordBoot: Long,
    val passwordUptime: Long,
    val seen: Boolean,
    val biometricFailures: Int,
  )

  private val fresh = State(0, 0, 0, 0, 0, 0, false, 0)
  private val damaged = fresh.copy(failures = 0xFFFF_FFFFL, lastUptime = Long.MAX_VALUE)

  private fun wait(failures: Long): Long {
    val past = failures - FREE
    if (past < 0) return 0
    return WAITS[past.coerceAtMost((WAITS.size - 1).toLong()).toInt()]
  }

  private fun decode(bytes: ByteArray): State {
    if (bytes.size != AttemptStateView.LENGTH || bytes[0] != 1.toByte()) return damaged
    val b = ByteBuffer.wrap(bytes)
    b.get()
    val failures = b.int.toLong() and 0xFFFF_FFFFL
    return State(failures, b.long, b.long, b.long, b.long, b.long, b.get() == 1.toByte(), b.get().toInt() and 0xff)
  }

  private fun encode(state: State): ByteArray =
    ByteBuffer.allocate(AttemptStateView.LENGTH).apply {
      put(1)
      putInt(state.failures.toInt())
      putLong(state.lastBoot)
      putLong(state.lastUptime)
      putLong(state.passwordWall)
      putLong(state.passwordBoot)
      putLong(state.passwordUptime)
      put(if (state.seen) 1 else 0)
      put(state.biometricFailures.toByte())
    }.array()

  override fun stateNew(): ByteArray = encode(fresh)

  override fun begin(state: ByteArray, clock: AttemptClock): AttemptCheck {
    var s = decode(state)
    val wait = wait(s.failures)
    val elapsed = if (s.lastBoot == clock.bootId && clock.uptimeSecs >= s.lastUptime) clock.uptimeSecs - s.lastUptime else null
    fun count() = s.copy(failures = (s.failures + 1).coerceAtMost(0xFFFF_FFFFL), lastBoot = clock.bootId, lastUptime = clock.uptimeSecs)
    if (elapsed == null) {
      s = s.copy(lastBoot = clock.bootId, lastUptime = clock.uptimeSecs)
      if (wait == 0L) s = count()
      return AttemptCheck(encode(s), wait)
    }
    val left = wait - elapsed
    if (left > 0) return AttemptCheck(encode(s), left)
    return AttemptCheck(encode(count()), 0)
  }

  override fun waitSecs(state: ByteArray, clock: AttemptClock): Long {
    val s = decode(state)
    val wait = wait(s.failures)
    val elapsed = if (s.lastBoot == clock.bootId && clock.uptimeSecs >= s.lastUptime) clock.uptimeSecs - s.lastUptime else return wait
    return (wait - elapsed).coerceAtLeast(0)
  }

  override fun passwordUnlocked(state: ByteArray, clock: AttemptClock): ByteArray =
    encode(
      decode(state).copy(
        failures = 0, passwordWall = clock.wallSecs, passwordBoot = clock.bootId, passwordUptime = clock.uptimeSecs,
        seen = true, biometricFailures = 0,
      ),
    )

  override fun biometricResult(state: ByteArray, matched: Boolean): ByteArray {
    val s = decode(state)
    return encode(s.copy(biometricFailures = if (matched) 0 else (s.biometricFailures + 1).coerceAtMost(255)))
  }

  override fun failures(state: ByteArray): Long = decode(state).failures

  override fun passwordRequired(state: ByteArray, clock: AttemptClock): Boolean {
    val s = decode(state)
    val wallOk = clock.wallSecs >= s.passwordWall && clock.wallSecs - s.passwordWall < INTERVAL
    val bootOk = s.passwordBoot == clock.bootId && clock.uptimeSecs >= s.passwordUptime && clock.uptimeSecs - s.passwordUptime < INTERVAL
    return !(s.seen && wallOk && bootOk && s.biometricFailures < 5)
  }

  private companion object {
    const val FREE = 10L
    const val INTERVAL = 72L * 3_600
    val WAITS = longArrayOf(30, 60, 300, 900, 3_600)
  }
}
