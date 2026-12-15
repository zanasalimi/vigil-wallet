package app.vigil.signer.logic

import java.nio.ByteBuffer
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

private class MemoryStore(var state: ByteArray? = null, var writes: Int = 0) : AttemptStore {
  override fun read(): ByteArray? = state

  override fun write(state: ByteArray) {
    this.state = state
    writes += 1
  }
}

private class FakeClock(var uptime: Long = 100, var boot: Long = 5, var wall: Long = 1_700_000_000) : BootClock {
  override fun now() = AttemptClock(wall, boot, uptime)
}

class AttemptCounterTest {
  private val core = ModelAttemptCore()
  private val clock = FakeClock()
  private val store = MemoryStore()
  private val counter = AttemptCounter(store, core, clock)

  private fun provisioned() = counter.initialize()

  // Waits out any delay first, as a user would, then fails one second after the attempt starts.
  private fun fail(times: Int) = repeat(times) {
    (counter.gate() as? AttemptGate.LockedOut)?.let { clock.uptime += it.remainingMillis / 1000 }
    counter.begin()
    clock.uptime += 1
  }

  @Test
  fun `a missing record is locked out at the longest delay, not zero attempts`() {
    assertEquals(AttemptGate.LockedOut(3_600_000), counter.gate())
    assertThrows(LockedOutException::class.java) { counter.begin() }
  }

  @Test
  fun `a record that cannot be read is locked out like a missing one`() {
    val unreadable = object : AttemptStore {
      override fun read(): ByteArray? = throw IllegalStateException("cannot unwrap")

      override fun write(state: ByteArray) = Unit
    }
    assertEquals(AttemptGate.LockedOut(3_600_000), AttemptCounter(unreadable, core, clock).gate())
  }

  @Test
  fun `a core that fails closes the gate instead of opening it`() {
    val broken = object : AttemptCore by core {
      override fun waitSecs(state: ByteArray, clock: AttemptClock): Long = throw IllegalStateException("library")

      override fun begin(state: ByteArray, clock: AttemptClock): AttemptCheck = throw IllegalStateException("library")

      override fun passwordRequired(state: ByteArray, clock: AttemptClock): Boolean = throw IllegalStateException("library")
    }
    val closed = AttemptCounter(store, broken, clock)
    assertEquals(AttemptGate.LockedOut(3_600_000), closed.gate())
    assertThrows(LockedOutException::class.java) { closed.begin() }
    assertTrue(closed.passwordRequired())
  }

  @Test
  fun `provisioning creates a record that leaves the gate open and needs no password yet`() {
    provisioned()
    assertEquals(AttemptGate.Open, counter.gate())
    assertEquals(0, counter.failedAttempts)
    assertFalse(counter.passwordRequired())
  }

  @Test
  fun `the first ten attempts are free`() {
    provisioned()
    fail(9)
    assertEquals(AttemptGate.Open, counter.gate())
    fail(1)
    assertEquals(10, counter.failedAttempts)
    assertEquals(AttemptGate.LockedOut(29_000), counter.gate())
  }

  @Test
  fun `waits grow from 30 seconds to an hour and then stay there`() {
    provisioned()
    fail(10)
    val waits = (0 until 6).map {
      val locked = (counter.gate() as AttemptGate.LockedOut).remainingMillis
      clock.uptime += locked / 1000
      counter.begin()
      clock.uptime += 1
      locked
    }
    assertEquals(listOf(29_000L, 59_000L, 299_000L, 899_000L, 3_599_000L, 3_599_000L), waits)
  }

  @Test
  fun `begin refuses while locked out without counting`() {
    provisioned()
    fail(10)
    val before = counter.failedAttempts
    val refused = assertThrows(LockedOutException::class.java) { counter.begin() }
    assertEquals(29_000, refused.remainingMillis)
    assertEquals(before, counter.failedAttempts)
  }

  @Test
  fun `the attempt is stored before the check runs`() {
    provisioned()
    val writes = store.writes
    counter.begin()
    assertEquals(writes + 1, store.writes)
    assertEquals(1, AttemptStateView.failures(store.state!!))
  }

  @Test
  fun `a restart starts the current wait again in full`() {
    provisioned()
    fail(10)
    clock.boot += 1
    clock.uptime = 5
    assertEquals(AttemptGate.LockedOut(30_000), counter.gate())
  }

  @Test
  fun `moving the wall clock shortens no wait`() {
    provisioned()
    fail(10)
    clock.wall += 100_000
    assertEquals(AttemptGate.LockedOut(29_000), counter.gate())
  }

  @Test
  fun `a correct password clears the count and a biometric unlock does not`() {
    provisioned()
    fail(4)
    counter.biometricSucceeded()
    assertEquals(4, counter.failedAttempts)
    counter.passwordSucceeded()
    assertEquals(0, counter.failedAttempts)
  }

  @Test
  fun `ensure open throws while locked out and counts nothing`() {
    provisioned()
    counter.ensureOpen()
    fail(10)
    val before = store.state!!.copyOf()
    assertThrows(LockedOutException::class.java) { counter.ensureOpen() }
    assertArrayEquals(before, store.state)
  }

  @Test
  fun `the password is asked after a restart, after 72 hours and after five failed scans`() {
    provisioned()
    assertFalse(counter.passwordRequired())
    clock.uptime += 72 * 3_600 - 1
    clock.wall += 72 * 3_600 - 1
    assertFalse(counter.passwordRequired())
    clock.uptime += 1
    assertTrue(counter.passwordRequired())
    counter.passwordSucceeded()
    assertFalse(counter.passwordRequired())
    clock.wall += 72 * 3_600
    assertTrue(counter.passwordRequired())
    counter.passwordSucceeded()
    repeat(4) { counter.biometricFailed() }
    assertFalse(counter.passwordRequired())
    counter.biometricFailed()
    assertTrue(counter.passwordRequired())
    counter.passwordSucceeded()
    clock.boot += 1
    assertTrue(counter.passwordRequired())
  }

  @Test
  fun `a wall clock moved back asks for the password`() {
    provisioned()
    clock.wall -= 10
    assertTrue(counter.passwordRequired())
  }

  // The record the counter wrote before the core kept it.
  private fun legacy(attempts: Int, boot: String = "5", biometricFailures: Int? = null): ByteArray {
    val bootBytes = boot.toByteArray()
    val buffer = ByteBuffer.allocate(64)
    buffer.putInt(attempts).putLong(123).put(bootBytes.size.toByte()).put(bootBytes)
    if (biometricFailures != null) {
      buffer.put(1).putLong(1_700_000_000_000).putLong(9_000).put(bootBytes.size.toByte()).put(bootBytes).putInt(biometricFailures)
    }
    return buffer.array().copyOf(buffer.position())
  }

  @Test
  fun `an old record keeps its count when it is converted, and the conversion is stored`() {
    store.state = legacy(6, biometricFailures = 2)
    assertEquals(6, counter.failedAttempts)
    assertEquals(AttemptStateView.LENGTH, store.state!!.size)
    assertEquals(AttemptGate.Open, counter.gate())
    assertTrue("the password is asked once more", counter.passwordRequired())
  }

  @Test
  fun `an old record without a stamp converts too`() {
    store.state = legacy(3)
    assertEquals(3, counter.failedAttempts)
  }

  @Test
  fun `an old record in a wait never converts to free attempts`() {
    store.state = legacy(12, biometricFailures = 0)
    assertEquals(12, counter.failedAttempts)
    // The conversion cannot tell how much of the wait has run, so the current one starts again.
    assertEquals(AttemptGate.LockedOut(300_000), counter.gate())
    assertThrows(LockedOutException::class.java) { counter.begin() }
  }

  @Test
  fun `a huge old count converts to the longest wait`() {
    store.state = legacy(Int.MAX_VALUE - 1)
    assertEquals(AttemptGate.LockedOut(3_600_000), counter.gate())
  }

  @Test
  fun `old failed scans carry over until the password is entered`() {
    store.state = legacy(0, biometricFailures = 5)
    assertTrue(counter.passwordRequired())
    counter.passwordSucceeded()
    assertFalse(counter.passwordRequired())
  }

  @Test
  fun `bytes that are neither format read as the longest wait`() {
    store.state = byteArrayOf(9, 9, 9)
    assertEquals(AttemptGate.LockedOut(3_600_000), counter.gate())
    store.state = ByteArray(AttemptStateView.LENGTH) { 7 }
    assertEquals(AttemptGate.LockedOut(3_600_000), counter.gate())
  }

  @Test
  fun `a negative old count is not an old record`() {
    store.state = legacy(-1)
    assertEquals(Int.MAX_VALUE, counter.failedAttempts)
  }

  @Test
  fun `a failed write of the conversion still answers from the converted state`() {
    val raw = legacy(7)
    val failing = object : AttemptStore {
      override fun read(): ByteArray = raw

      override fun write(state: ByteArray) = throw IllegalStateException("disk")
    }
    assertEquals(7, AttemptCounter(failing, core, clock).failedAttempts)
  }
}
