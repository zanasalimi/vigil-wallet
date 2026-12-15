package app.vigil.signer.logic

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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

private class FakeClock(var now: Long = 0, var boot: String = "boot-1", var wall: Long = 1_700_000_000_000) : BootClock {
  override fun elapsedMillis(): Long = now

  override fun bootId(): String = boot

  override fun wallMillis(): Long = wall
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
  fun `nine failures leave the gate open and the tenth closes it for thirty seconds`() {
    fail(9)
    assertEquals(AttemptGate.Open, counter.gate())
    fail(1)
    assertEquals(AttemptGate.LockedOut(30_000 - 1_000), counter.gate())
  }

  @Test
  fun `a locked out attempt is refused and not counted`() {
    fail(10)
    val writes = store.writes
    assertThrows(LockedOutException::class.java) { counter.begin() }
    assertEquals(writes, store.writes)
    assertEquals(10, counter.failedAttempts)
  }

  @Test
  fun `the gate reopens once the delay has passed`() {
    fail(10)
    clock.now += 29_000
    assertEquals(AttemptGate.Open, counter.gate())
  }

  @Test
  fun `a reboot restarts the current delay in full`() {
    fail(11)
    clock.now = 10_000_000
    clock.boot = "boot-2"
    assertEquals(AttemptGate.LockedOut(60_000), counter.gate())
  }

  @Test
  fun `a clock that runs backwards cannot shorten the wait`() {
    fail(10)
    clock.now = 0
    assertTrue(counter.gate() is AttemptGate.LockedOut)
  }

  @Test
  fun `a correct password resets the counter and nothing is ever erased`() {
    fail(13)
    clock.now += 900_000
    counter.begin()
    counter.passwordSucceeded()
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

  @Test
  fun `a biometric unlock resets the counter too`() {
    fail(3)
    counter.biometricSucceeded()
    assertEquals(0, counter.failedAttempts)
  }
}

private const val HOUR = 3_600_000L

class PasswordRequiredTest {
  private val store = MemoryStore()
  private val clock = FakeClock(now = 5_000)
  private val counter = AttemptCounter(store, clock).also { it.initialize() }

  @Test
  fun `a freshly provisioned wallet has just had its password set`() {
    assertFalse(counter.passwordRequired())
  }

  @Test
  fun `no record, or a record from before passwords were stamped, asks for the password`() {
    assertTrue(AttemptCounter(MemoryStore(), clock).passwordRequired())
    assertTrue(AttemptCounter(MemoryStore(AttemptRecord(0, 0, "boot-1")), clock).passwordRequired())
  }

  @Test
  fun `a restart asks for the password`() {
    clock.boot = "boot-2"
    clock.now = 1_000
    assertTrue(counter.passwordRequired())
  }

  @Test
  fun `seventy two hours on the boot clock ask for the password`() {
    clock.now += 72 * HOUR - 1
    assertFalse(counter.passwordRequired())
    clock.now += 1
    assertTrue(counter.passwordRequired())
  }

  @Test
  fun `seventy two hours on the wall clock ask for the password even if the boot clock disagrees`() {
    clock.wall += 72 * HOUR
    assertTrue(counter.passwordRequired())
  }

  @Test
  fun `a wall clock moved back does not extend the time`() {
    clock.wall -= 100 * HOUR
    clock.now += 72 * HOUR
    assertTrue(counter.passwordRequired())
  }

  @Test
  fun `five failed biometric tries ask for the password and a biometric success forgives fewer`() {
    repeat(4) { counter.biometricFailed() }
    assertFalse(counter.passwordRequired())
    counter.biometricSucceeded()
    repeat(4) { counter.biometricFailed() }
    assertFalse(counter.passwordRequired())
    counter.biometricFailed()
    assertTrue(counter.passwordRequired())
  }

  @Test
  fun `a biometric unlock does not restart the seventy two hours`() {
    clock.now += 71 * HOUR
    counter.biometricSucceeded()
    clock.now += HOUR
    assertTrue(counter.passwordRequired())
  }

  @Test
  fun `a password unlock clears every reason`() {
    clock.now += 80 * HOUR
    repeat(5) { counter.biometricFailed() }
    counter.begin()
    counter.passwordSucceeded()
    assertFalse(counter.passwordRequired())
  }

  @Test
  fun `a counted check that is not the password clears the count and keeps the rest`() {
    counter.biometricFailed()
    counter.begin()
    counter.cleared()
    assertEquals(0, store.record?.attempts)
    assertEquals(1, store.record?.biometricFailures)
    assertEquals(5_000L, store.record?.passwordAt?.elapsedMillis)
  }

  @Test
  fun `wrong attempts keep the stamp and the biometric count`() {
    counter.biometricFailed()
    counter.begin()
    assertEquals(1, store.record?.biometricFailures)
    assertEquals(5_000L, store.record?.passwordAt?.elapsedMillis)
  }
}
