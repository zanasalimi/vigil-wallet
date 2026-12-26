package app.vigil.signer.hardware

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SealedInstallFactsTest {
  private val files = MemoryFiles()
  private val facts = SealedInstallFacts(files, MaskWrapper())

  @Test
  fun `nothing is seen on a new install`() {
    assertNull(facts.warningSeen())
  }

  @Test
  fun `the set comes back as saved and is replaced by the next one`() {
    facts.saveWarningSeen(6)
    assertEquals(6, facts.warningSeen())
    facts.saveWarningSeen(0x7fffffff)
    assertEquals(0x7fffffff, facts.warningSeen())
  }

  @Test
  fun `a restart reads the same file`() {
    facts.saveWarningSeen(3)
    assertEquals(3, SealedInstallFacts(files, MaskWrapper()).warningSeen())
  }

  @Test
  fun `a record that cannot be opened reads as never seen`() {
    facts.saveWarningSeen(3)
    files.files["install.facts"] = ByteArray(2)
    assertNull(facts.warningSeen())
    val failing = object : Wrapper {
      override fun wrap(plain: ByteArray) = plain

      override fun unwrap(wrapped: ByteArray): ByteArray = throw IllegalStateException("key changed")
    }
    files.files["install.facts"] = ByteArray(4)
    assertNull(SealedInstallFacts(files, failing).warningSeen())
  }

  @Test
  fun `the record is a single wrapped file`() {
    facts.saveWarningSeen(1)
    assertEquals(listOf("install.facts"), files.names())
  }
}
