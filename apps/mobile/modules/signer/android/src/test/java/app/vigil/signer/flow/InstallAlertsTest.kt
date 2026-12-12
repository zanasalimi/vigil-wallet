package app.vigil.signer.flow

import app.vigil.signer.core.FeedPage
import app.vigil.signer.core.FilterEntry
import app.vigil.signer.core.FilterSession
import app.vigil.signer.core.FilterUpdate
import app.vigil.signer.core.KeyFailure
import app.vigil.signer.core.KeyFailureCode
import app.vigil.signer.core.Provisioned
import app.vigil.signer.core.WakeCore
import app.vigil.signer.hardware.BioBlob
import app.vigil.signer.hardware.MaskWrapper
import app.vigil.signer.hardware.MemoryFiles
import app.vigil.signer.hardware.Vault
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private val salt = ByteArray(32) { 5 }
private val filter = ByteArray(128) { 6 }

private class RecordingCore(private val verdicts: (FeedPage) -> Boolean) : WakeCore {
  val calls = mutableListOf<Triple<FeedPage, ByteArray, ByteArray>>()

  override fun wakeMatches(page: FeedPage, installSalt: ByteArray, filter: ByteArray): Boolean {
    calls += Triple(page, installSalt, filter)
    return verdicts(page)
  }
}

private class RecordingSession(private val result: FilterUpdate) : FilterSession {
  var seen: List<Any>? = null

  override fun updateFilter(installSalt: ByteArray, filter: ByteArray, previousInserts: ByteArray, own: List<FilterEntry>): FilterUpdate {
    seen = listOf(installSalt, filter, previousInserts, own)
    return result
  }

  override fun decoyAddress(index: UInt): String = error("unused")
}

private fun page(tag: Int) = FeedPage(ByteArray(3) { tag.toByte() }, ByteArray(32) { tag.toByte() })

class InstallAlertsTest {
  private val files = MemoryFiles()
  private val vault = Vault(files, MaskWrapper()).also {
    it.writeProvisioned(Provisioned(ByteArray(582), ByteArray(582), ByteArray(64), ByteArray(64), salt, filter), ByteArray(BioBlob.SIZE))
  }

  @Test
  fun `the cache is text that comes back as it went in, with no persona open`() {
    val alerts = InstallAlerts(vault, RecordingCore { false })
    assertEquals("", alerts.loadFlags())
    alerts.saveFlags("{\"v\":1,\"cursor\":\"7\",\"note\":\"é\"}")
    assertEquals("{\"v\":1,\"cursor\":\"7\",\"note\":\"é\"}", alerts.loadFlags())
  }

  @Test
  fun `an install with no cache file reads as none`() {
    files.delete(Vault.FLAGS)
    assertNull(InstallAlerts(vault, RecordingCore { false }).loadFlags())
  }

  @Test
  fun `a wake is tested against the install salt and filter`() {
    val core = RecordingCore { true }
    assertTrue(InstallAlerts(vault, core).wakeMatches(listOf(page(1))))
    assertArrayEquals(salt, core.calls.single().second)
    assertArrayEquals(filter, core.calls.single().third)
  }

  @Test
  fun `any page that matches is enough and later pages are not read`() {
    val core = RecordingCore { it.envelope[0].toInt() == 2 }
    assertTrue(InstallAlerts(vault, core).wakeMatches(listOf(page(1), page(2), page(3))))
    assertEquals(2, core.calls.size)
  }

  @Test
  fun `no page matching says no`() {
    assertFalse(InstallAlerts(vault, RecordingCore { false }).wakeMatches(listOf(page(1), page(2))))
    assertFalse(InstallAlerts(vault, RecordingCore { false }).wakeMatches(emptyList()))
  }

  @Test
  fun `a page that does not verify counts as nothing and the others still decide`() {
    val core = RecordingCore {
      if (it.envelope[0].toInt() == 1) throw KeyFailure(KeyFailureCode.Internal) else true
    }
    assertTrue(InstallAlerts(vault, core).wakeMatches(listOf(page(1), page(2))))
    val none = RecordingCore { throw KeyFailure(KeyFailureCode.Internal) }
    assertFalse(InstallAlerts(vault, none).wakeMatches(listOf(page(1))))
  }

  @Test
  fun `a filter update stores the new filter, returns the inserts and writes nothing else`() {
    val updated = FilterUpdate(ByteArray(128) { 9 }, ByteArray(8192) { 3 })
    val session = RecordingSession(updated)
    val entries = listOf(FilterEntry("1", "0xabc"))
    val inserts = InstallAlerts(vault, RecordingCore { false }).updateFilter(session, ByteArray(4) { 1 }, entries)
    assertArrayEquals(updated.inserts, inserts)
    assertArrayEquals(updated.filter, vault.filter())
    assertEquals(setOf(Vault.FILTER), files.writes.last())
    val seen = session.seen!!
    assertArrayEquals(salt, seen[0] as ByteArray)
    assertArrayEquals(filter, seen[1] as ByteArray)
    assertArrayEquals(ByteArray(4) { 1 }, seen[2] as ByteArray)
    assertEquals(entries, seen[3])
  }

  @Test
  fun `a failed filter update leaves the stored filter alone`() {
    val session = object : FilterSession {
      override fun updateFilter(installSalt: ByteArray, filter: ByteArray, previousInserts: ByteArray, own: List<FilterEntry>): FilterUpdate =
        throw KeyFailure(KeyFailureCode.Internal)

      override fun decoyAddress(index: UInt): String = error("unused")
    }
    val before = files.files.getValue(Vault.FILTER).copyOf()
    try {
      InstallAlerts(vault, RecordingCore { false }).updateFilter(session, ByteArray(0), emptyList())
    } catch (_: KeyFailure) {
    }
    assertArrayEquals(before, files.files.getValue(Vault.FILTER))
  }

  @Test
  fun `pages from JavaScript are decoded and bad ones are left out`() {
    val good = mapOf("envelope" to "AQID", "requestHash" to "ab".repeat(32))
    val pages = InstallAlerts.pagesFrom(
      listOf(
        good,
        mapOf("envelope" to "AQID", "requestHash" to "ab"),
        mapOf("envelope" to "***", "requestHash" to "ab".repeat(32)),
        mapOf("envelope" to 5, "requestHash" to "ab".repeat(32)),
        mapOf("requestHash" to "ab".repeat(32)),
      ),
    )
    assertEquals(1, pages.size)
    assertArrayEquals(byteArrayOf(1, 2, 3), pages.single().envelope)
    assertArrayEquals(ByteArray(32) { 0xab.toByte() }, pages.single().requestHash)
  }
}
