package app.vigil.signer.logic

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

private class MemoryStore(var record: AttemptRecord? = null, var writes: Int = 0) : AttemptStore {
  override fun read(): AttemptRecord? = record

  override fun write(record: AttemptRecord) {
    this.record = record
    writes += 1
  }
}

private class FakeClock(var now: Long = 0, var boot: String = "boot-1") : BootClock {
  override fun elapsedMillis(): Long = now

  override fun bootId(): String = boot
}

class AttemptCounterTest {
  private val store = MemoryStore(AttemptRecord(0, 0, "boot-1"))
  private val clock = FakeClock()
  private val counter = AttemptCounter(store, clock)

  // Waits out any delay first, as a user would, then fails one second after the attempt starts.
  private fun fail(times: Int) = repeat(times) {
    (counter.gate() as? AttemptGate.LockedOut)?.let { clock.now += it.remainingMillis }
    counter.begin()
    clock.now += 1_000
  }

  @Test
  fun `a missing record is locked out at the longest delay, not zero attempts`() {
    val missing = AttemptCounter(MemoryStore(), clock)
    assertEquals(AttemptGate.LockedOut(AttemptSchedule.maxDelayMillis), missing.gate())
    assertThrows(LockedOutException::class.java) { missing.begin() }
  }

  @Test
  fun `a record that cannot be read is locked out like a missing one`() {
    val unreadable = object : AttemptStore {
      override fun read(): AttemptRecord? = throw IllegalStateException("cannot unwrap")

      override fun write(record: AttemptRecord) = Unit
    }
    assertEquals(AttemptGate.LockedOut(AttemptSchedule.maxDelayMillis), AttemptCounter(unreadable, clock).gate())
  }

  @Test
  fun `provisioning creates a record that leaves the gate open`() {
    val fresh = MemoryStore()
    val provisioned = AttemptCounter(fresh, clock)
    provisioned.initialize()
    assertEquals(AttemptGate.Open, provisioned.gate())
    assertEquals(0, provisioned.failedAttempts)
  }

  @Test
  fun `an attempt is persisted before it can run`() {
    counter.begin()
    assertEquals(1, store.record?.attempts)
  }

  @Test
  fun `five failures leave the gate open and the sixth closes it for thirty seconds`() {
    fail(5)
    assertEquals(AttemptGate.Open, counter.gate())
    fail(1)
    assertEquals(AttemptGate.LockedOut(30_000 - 1_000), counter.gate())
  }

  @Test
  fun `a locked out attempt is refused and not counted`() {
    fail(6)
    val writes = store.writes
    assertThrows(LockedOutException::class.java) { counter.begin() }
    assertEquals(writes, store.writes)
    assertEquals(6, counter.failedAttempts)
  }

  @Test
  fun `the gate reopens once the delay has passed`() {
    fail(6)
    clock.now += 29_000
    assertEquals(AttemptGate.Open, counter.gate())
  }

  @Test
  fun `a reboot restarts the current delay in full`() {
    fail(7)
    clock.now = 10_000_000
    clock.boot = "boot-2"
    assertEquals(AttemptGate.LockedOut(60_000), counter.gate())
  }

  @Test
  fun `a clock that runs backwards cannot shorten the wait`() {
    fail(6)
    clock.now = 0
    assertTrue(counter.gate() is AttemptGate.LockedOut)
  }

  @Test
  fun `a correct PIN resets the counter and nothing is ever erased`() {
    fail(9)
    clock.now += 900_000
    counter.begin()
    counter.succeeded()
    assertEquals(0, counter.failedAttempts)
    assertEquals(AttemptGate.Open, counter.gate())
  }

  @Test
  fun `a process killed mid attempt still counts`() {
    fail(5)
    counter.begin()
    val reopened = AttemptCounter(store, clock)
    assertEquals(6, reopened.failedAttempts)
  }
}
