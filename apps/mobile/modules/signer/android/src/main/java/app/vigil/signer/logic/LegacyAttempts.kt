package app.vigil.signer.logic

import java.nio.BufferUnderflowException
import java.nio.ByteBuffer

/** What the counter stored before the core kept it: only the counts survive the conversion. */
class LegacyAttempts(val attempts: Int, val biometricFailures: Int) {
  companion object {
    /** More failures than the schedule has steps change nothing, so a huge stored count is not replayed. */
    private const val REPLAY_CAP = 20
    private const val BIOMETRIC_CAP = 5
    private const val SECONDS_PER_STEP = 3_601L

    /** The old sealed record: attempts, start time, boot id, then an optional password stamp and biometric failures. */
    fun parse(bytes: ByteArray): LegacyAttempts? =
      try {
        val buffer = ByteBuffer.wrap(bytes)
        val attempts = buffer.int
        buffer.long
        buffer.text()
        var biometricFailures = 0
        if (buffer.hasRemaining()) {
          buffer.get()
          buffer.long
          buffer.long
          buffer.text()
          biometricFailures = buffer.int
        }
        if (attempts >= 0 && biometricFailures >= 0) LegacyAttempts(attempts, biometricFailures) else null
      } catch (_: BufferUnderflowException) {
        null
      }

    private fun ByteBuffer.text(): String = String(ByteArray(get().toInt() and 0xff).also(::get), Charsets.UTF_8)

    /**
     * Replays the counts through the core on a boot that is not the current one, so the next
     * attempt after the conversion starts the current wait again in full, as it would after a
     * restart. The password counts as not yet entered, so it is asked once more.
     */
    fun convert(legacy: LegacyAttempts, core: AttemptCore, now: AttemptClock): ByteArray {
      var state = core.stateNew()
      var uptime = 0L
      repeat(legacy.attempts.coerceAtMost(REPLAY_CAP)) {
        // Far enough apart that every step's wait has passed, so each replayed attempt is counted.
        uptime += SECONDS_PER_STEP
        state = core.begin(state, AttemptClock(now.wallSecs, now.bootId xor 1L, uptime)).state
      }
      repeat(legacy.biometricFailures.coerceAtMost(BIOMETRIC_CAP)) {
        state = core.biometricResult(state, matched = false)
      }
      return state
    }
  }
}
