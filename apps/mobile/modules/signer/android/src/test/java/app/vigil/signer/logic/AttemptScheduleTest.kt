package app.vigil.signer.logic

import org.junit.Assert.assertEquals
import org.junit.Test

class AttemptScheduleTest {
  @Test
  fun `the first five failures cost nothing`() {
    (0..5).forEach { assertEquals("after $it failures", 0L, AttemptSchedule.delayAfter(it)) }
  }

  @Test
  fun `delays escalate from the sixth failure and stop at one hour`() {
    val expected = listOf(
      6 to 30_000L, 7 to 60_000L, 8 to 300_000L, 9 to 900_000L,
      10 to 3_600_000L, 11 to 3_600_000L, 500 to 3_600_000L,
    )
    expected.forEach { (failures, delay) ->
      assertEquals("after $failures failures", delay, AttemptSchedule.delayAfter(failures))
    }
  }

  @Test
  fun `countdown shows minutes and seconds, then hours`() {
    assertEquals("0:30", AttemptSchedule.countdown(30_000))
    assertEquals("4:59", AttemptSchedule.countdown(299_000))
    assertEquals("1:00:00", AttemptSchedule.countdown(3_600_000))
    assertEquals("0:01", AttemptSchedule.countdown(1))
    assertEquals("0:00", AttemptSchedule.countdown(-5))
  }

  private val open = AttemptGate.Open
  private val waiting = AttemptGate.LockedOut(30_000)

  @Test
  fun `a wait that has started closes the pad whatever the failure was`() {
    assertEquals(PadVerdict.LockedOut, padVerdict(waiting, wrongPin = true, failedAttempts = 6))
    assertEquals(PadVerdict.LockedOut, padVerdict(waiting, wrongPin = false, failedAttempts = 6))
  }

  @Test
  fun `without a wait a wrong PIN warns on the last free attempt and any other failure says it failed`() {
    assertEquals(PadVerdict.WrongPin, padVerdict(open, wrongPin = true, failedAttempts = 1))
    assertEquals(PadVerdict.WrongPinWarning, padVerdict(open, wrongPin = true, failedAttempts = 5))
    assertEquals(PadVerdict.Failed, padVerdict(open, wrongPin = false, failedAttempts = 2))
  }
}
