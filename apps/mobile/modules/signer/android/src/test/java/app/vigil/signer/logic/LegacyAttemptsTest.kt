package app.vigil.signer.logic

import java.nio.ByteBuffer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class LegacyAttemptsTest {
  private fun record(attempts: Int, withStamp: Boolean): ByteArray {
    val buffer = ByteBuffer.allocate(80)
    buffer.putInt(attempts).putLong(77).put(1).put('9'.code.toByte())
    if (withStamp) buffer.put(1).putLong(5).putLong(6).put(1).put('9'.code.toByte()).putInt(3)
    return buffer.array().copyOf(buffer.position())
  }

  @Test
  fun `a record without the password stamp has no failed scans`() {
    val parsed = LegacyAttempts.parse(record(5, withStamp = false))
    assertEquals(5, parsed?.attempts)
    assertEquals(0, parsed?.biometricFailures)
  }

  @Test
  fun `a record with the stamp keeps its failed scans`() {
    val parsed = LegacyAttempts.parse(record(2, withStamp = true))
    assertEquals(3, parsed?.biometricFailures)
  }

  @Test
  fun `a truncated or empty record is not parsed`() {
    assertNull(LegacyAttempts.parse(ByteArray(0)))
    assertNull(LegacyAttempts.parse(record(2, withStamp = true).copyOf(20)))
  }

  @Test
  fun `the replay leaves the current boot out so the current wait starts again`() {
    val core = ModelAttemptCore()
    val now = AttemptClock(1_700_000_000, 5, 100)
    val state = LegacyAttempts.convert(LegacyAttempts(11, 0), core, now)
    assertNotNull(state)
    assertEquals(11, AttemptStateView.failures(state))
    assertEquals(60L, core.waitSecs(state, now))
  }
}
