package app.vigil.signer.logic

import java.security.ProviderException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PresenceRepairTest {
  private var discarded = 0

  private fun repair(create: () -> ByteArray, seal: (ByteArray) -> SecretOutcome, discard: () -> Unit = { discarded++ }) =
    PresenceRepair.attempt(create, seal, discard)

  @Test
  fun `a sealed key is kept`() {
    assertTrue(repair({ ByteArray(65) }, { SecretOutcome.Done }))
    assertEquals(0, discarded)
  }

  @Test
  fun `a key that cannot be made never throws and leaves nothing behind`() {
    assertFalse(repair({ throw ProviderException("busy") }, { SecretOutcome.Done }))
    assertEquals(1, discarded)
  }

  @Test
  fun `a seal that throws drops the new key`() {
    assertFalse(repair({ ByteArray(65) }, { throw IllegalStateException("core") }))
    assertEquals(1, discarded)
  }

  @Test
  fun `a seal that fails drops the new key`() {
    assertFalse(repair({ ByteArray(65) }, { SecretOutcome.Mismatch }))
    assertEquals(1, discarded)
  }

  @Test
  fun `a cleanup that throws still never reaches the caller`() {
    assertFalse(repair({ throw ProviderException("busy") }, { SecretOutcome.Done }, { throw ProviderException("gone") }))
  }

  @Test
  fun `the next attempt works after a failed one`() {
    assertFalse(repair({ throw ProviderException("busy") }, { SecretOutcome.Done }))
    assertTrue(repair({ ByteArray(65) }, { SecretOutcome.Done }))
  }

  @Test
  fun `a password copy is wiped when the work throws`() {
    val copy = byteArrayOf(1, 2, 3)
    try {
      withWiped(copy) { throw IllegalStateException("panic") }
    } catch (expected: IllegalStateException) {
      // the copy must be gone either way
    }
    assertTrue(copy.all { it == 0.toByte() })
  }
}
