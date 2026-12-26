package app.vigil.signer.logic

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SecretEventsTest {
  private val outcomes = listOf(
    SecretOutcome.Unlocked(mustSetPassword = true),
    SecretOutcome.Unlocked(mustSetPassword = false),
    SecretOutcome.Wrong(triesLeft = 2),
    SecretOutcome.LockedOut(30_000),
    SecretOutcome.Weak,
    SecretOutcome.Mismatch,
    SecretOutcome.DifferentRequired,
    SecretOutcome.Done,
    SecretOutcome.Cancelled,
    SecretOutcome.Failed,
  )

  @Test
  fun `every outcome goes out under its contract name`() {
    assertEquals(
      listOf("unlocked", "unlocked", "wrong", "locked_out", "weak", "mismatch", "different_required", "done", "cancelled", "failed"),
      outcomes.map { it.toEvent()["outcome"] },
    )
  }

  @Test
  fun `a result carries only the outcome, the wait and the migration flag`() {
    val allowed = setOf("outcome", "remainingMs", "mustSetPassword")
    outcomes.forEach { outcome ->
      val event = outcome.toEvent()
      assertTrue("$event", allowed.containsAll(event.keys))
      event.values.forEach { value -> assertTrue("$event", value is String || value is Boolean || value is Long) }
    }
  }

  @Test
  fun `the tries left stay in the native view`() {
    assertEquals(mapOf("outcome" to "wrong"), SecretOutcome.Wrong(triesLeft = 1).toEvent())
  }

  @Test
  fun `locked out tells how long, and unlocked tells whether a password must be set`() {
    assertEquals(mapOf("outcome" to "locked_out", "remainingMs" to 30_000L), SecretOutcome.LockedOut(30_000).toEvent())
    assertEquals(mapOf("outcome" to "unlocked", "mustSetPassword" to true), SecretOutcome.Unlocked(true).toEvent())
  }

  @Test
  fun `a submit in progress carries a flag and nothing else`() {
    assertEquals(mapOf("submitting" to true), submittingEvent(true))
    assertEquals(mapOf("submitting" to false), submittingEvent(false))
  }

  @Test
  fun `the confirm purpose and the erase label are in the contract`() {
    assertEquals(SecretPurpose.Confirm, SecretPurpose.fromWire("confirm"))
    assertEquals(SubmitLabel.Erase, SubmitLabel.fromWire("erase"))
  }

  @Test
  fun `the replace purpose and the new labels are in the contract`() {
    assertEquals(SecretPurpose.Replace, SecretPurpose.fromWire("replace"))
    assertEquals(SubmitLabel.Set, SubmitLabel.fromWire("set"))
    assertEquals(SubmitLabel.Change, SubmitLabel.fromWire("change"))
    assertEquals(SubmitLabel.Second, SubmitLabel.fromWire("second"))
  }

  @Test
  fun `replacing shows the rules and the meter, like any other new password`() {
    assertTrue(SecretPurpose.Replace.choosesPassword)
    assertNull(stateEvent(SecretPurpose.Replace, empty = false))
  }

  @Test
  fun `emptiness is reported only for the steps that enable a Next button`() {
    assertEquals(mapOf("empty" to true), stateEvent(SecretPurpose.Set, empty = true))
    assertEquals(mapOf("empty" to false), stateEvent(SecretPurpose.ConfirmSet, empty = false))
    assertEquals(mapOf("empty" to false), stateEvent(SecretPurpose.Second, empty = false))
    listOf(SecretPurpose.Unlock, SecretPurpose.Change, SecretPurpose.SignFallback, SecretPurpose.Erase, SecretPurpose.Confirm).forEach {
      assertNull(stateEvent(it, empty = false))
    }
  }

  @Test
  fun `the backup file password reports emptiness and only a score`() {
    assertEquals(SecretPurpose.BackupFile, SecretPurpose.fromWire("backup_file"))
    assertEquals(false, SecretPurpose.BackupFile.choosesPassword)
    assertEquals(mapOf("empty" to true), stateEvent(SecretPurpose.BackupFile, empty = true))
    assertEquals(mapOf("empty" to true, "score" to 0), scoreEvent(0))
    assertEquals(mapOf("empty" to false, "score" to 3), scoreEvent(3))
  }

  @Test
  fun `purposes and labels read from their wire names and nothing else`() {
    SecretPurpose.entries.forEach { assertEquals(it, SecretPurpose.fromWire(it.wire)) }
    SubmitLabel.entries.forEach { assertEquals(it, SubmitLabel.fromWire(it.wire)) }
    assertNull(SecretPurpose.fromWire("Unlock"))
    assertNull(SubmitLabel.fromWire("Unlock Vigil"))
  }

  @Test
  fun `a placeholder reads from its key, and anything else is not one`() {
    Placeholder.entries.forEach { assertEquals(it, Placeholder.fromWire(it.wire)) }
    assertNull(Placeholder.fromWire("Second password"))
  }

  @Test
  fun `rules and the meter show only where a new password is chosen`() {
    assertEquals(
      setOf(SecretPurpose.Set, SecretPurpose.Change, SecretPurpose.Second, SecretPurpose.Replace),
      SecretPurpose.entries.filter { it.choosesPassword }.toSet(),
    )
  }
}
