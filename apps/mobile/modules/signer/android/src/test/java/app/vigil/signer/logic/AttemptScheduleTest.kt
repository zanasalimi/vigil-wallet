package app.vigil.signer.logic

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AttemptScheduleTest {
  @Test
  fun `the first ten attempts are free`() {
    (0..9).forEach { assertEquals("after $it failures", 0L, AttemptSchedule.delayAfter(it)) }
  }

  @Test
  fun `delays escalate from the tenth failure and stop at one hour`() {
    val expected = listOf(
      10 to 30_000L, 11 to 60_000L, 12 to 300_000L, 13 to 900_000L,
      14 to 3_600_000L, 15 to 3_600_000L, 500 to 3_600_000L,
    )
    expected.forEach { (failures, delay) ->
      assertEquals("after $failures failures", delay, AttemptSchedule.delayAfter(failures))
    }
  }

  @Test
  fun `the tries left are told from the eighth failure until the wait starts`() {
    (0..7).forEach { assertNull("after $it failures", AttemptSchedule.triesLeftBeforeWait(it)) }
    assertEquals(2, AttemptSchedule.triesLeftBeforeWait(8))
    assertEquals(1, AttemptSchedule.triesLeftBeforeWait(9))
    assertNull(AttemptSchedule.triesLeftBeforeWait(10))
    assertNull(AttemptSchedule.triesLeftBeforeWait(14))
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
  fun `a wait that has started outranks every other answer`() {
    assertEquals(EntryVerdict.LockedOut(30_000), entryVerdict(waiting, wrongPassword = true, failedAttempts = 10))
    assertEquals(EntryVerdict.LockedOut(30_000), entryVerdict(waiting, wrongPassword = false, failedAttempts = 10))
  }

  @Test
  fun `without a wait a wrong password says how many tries are left once it is close`() {
    assertEquals(EntryVerdict.Wrong(null), entryVerdict(open, wrongPassword = true, failedAttempts = 1))
    assertEquals(EntryVerdict.Wrong(2), entryVerdict(open, wrongPassword = true, failedAttempts = 8))
    assertEquals(EntryVerdict.Wrong(1), entryVerdict(open, wrongPassword = true, failedAttempts = 9))
    assertEquals(EntryVerdict.Failed, entryVerdict(open, wrongPassword = false, failedAttempts = 2))
  }
}
