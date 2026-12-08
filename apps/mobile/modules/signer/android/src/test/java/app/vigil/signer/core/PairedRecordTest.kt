package app.vigil.signer.core

import org.junit.Assert.assertThrows
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PairedRecordTest {
  private val vault = VaultPin(
    chainId = 84532uL,
    safe = "0x52908400098527886E0F7030069857D2E4169EE7",
    delay = "0x8617E340B3D01FA5F11F306F4090FD50E238070D",
    canceller = "0xde709f2102306220921060314715629080e2fb77",
  )
  private val peer = PairedPeer(
    role = PairedRole.Guardian,
    own = "0x27b1fdb04752bbc536007a920d24acb045561c26",
    peer = "0x3c9229289a6125f7fdf1885a77bb12c37a8d3b4a",
    peerLabel = "Pixel 8",
    chainId = 84532uL,
    cooldownSecs = 86_400u,
    expirationSecs = 604_800u,
    createdAt = 1_765_000_000uL,
  )

  private fun text(bytes: ByteArray) = bytes.toString(Charsets.UTF_8)

  @Test
  fun `a document nobody wrote to reads as nothing paired`() {
    assertEquals(PairedRecord.empty, PairedRecord.read(null))
    assertEquals(PairedRecord.empty, PairedRecord.read(byteArrayOf()))
    assertEquals(PairedRecord.empty, PairedRecord.read(byteArrayOf(0xA0.toByte())))
    assertEquals(PairedRecord.empty, PairedRecord.read("""{"v":1,"persona":{}}""".toByteArray()))
  }

  @Test
  fun `a record survives a write and a read`() {
    val record = PairedRecord(peer, listOf(vault))
    val document = PairedRecord.write("""{"v":1,"persona":{"a":1}}""".toByteArray(), record)
    assertEquals(record, PairedRecord.read(document))
    assertTrue(text(document).contains(""""persona":{"a":1}"""))
  }

  @Test
  fun `writing into an empty store produces a document the app can open`() {
    for (empty in listOf(null, byteArrayOf(), byteArrayOf(0xA0.toByte()))) {
      val document = PairedRecord.write(empty, PairedRecord(null, listOf(vault)))
      assertTrue(text(document).contains(""""v":1"""))
      assertEquals(listOf(vault), PairedRecord.read(document).vaults)
    }
  }

  @Test
  fun `a malformed document reads as nothing paired and fails closed`() {
    assertEquals(PairedRecord.empty, PairedRecord.read("not json".toByteArray()))
    assertEquals(PairedRecord.empty, PairedRecord.read("""{"native":"x"}""".toByteArray()))
    val badAddress = """{"native":{"vaults":[{"chainId":"1","safe":"0x12","delay":"${vault.delay}","canceller":"${vault.canceller}"}]}}"""
    assertEquals(PairedRecord.empty, PairedRecord.read(badAddress.toByteArray()))
    val badChain = """{"native":{"vaults":[{"chainId":"1.5","safe":"${vault.safe}","delay":"${vault.delay}","canceller":"${vault.canceller}"}]}}"""
    assertEquals(PairedRecord.empty, PairedRecord.read(badChain.toByteArray()))
  }

  @Test
  fun `one bad entry discards the whole list rather than pinning the rest`() {
    val good = """{"chainId":"84532","safe":"${vault.safe}","delay":"${vault.delay}","canceller":"${vault.canceller}"}"""
    val bad = """{"chainId":"84532","safe":"nope","delay":"${vault.delay}","canceller":"${vault.canceller}"}"""
    assertTrue(PairedRecord.read("""{"native":{"vaults":[$good,$bad]}}""".toByteArray()).vaults.isEmpty())
  }

  @Test
  fun `an over-full list reads as nothing for signing but is an error for a write`() {
    val entries = (1..9).joinToString(",") {
      """{"chainId":"$it","safe":"${vault.safe}","delay":"${vault.delay}","canceller":"${vault.canceller}"}"""
    }
    val document = """{"native":{"vaults":[$entries]}}""".toByteArray()
    assertThrows(PairedRecordUnreadable::class.java) { PairedRecord.readStrict(document) }
    assertThrows(PairedRecordUnreadable::class.java) { PairedRecord.readStrict("""{"native":"x"}""".toByteArray()) }
  }

  @Test
  fun `a document with no native section is a phone paired with nobody, not an error`() {
    assertEquals(PairedRecord.empty, PairedRecord.readStrict(null))
    assertEquals(PairedRecord.empty, PairedRecord.readStrict("""{"v":1}""".toByteArray()))
  }

  @Test
  fun `a full list takes no ninth pin and keeps the peer`() {
    val full = (1..8).fold(PairedRecord(peer, emptyList())) { record, id -> record.withVault(vault.copy(chainId = id.toULong())) }
    assertEquals(8, full.vaults.size)
    assertEquals(PairFailureCode.VaultsFull, assertThrows(PairFailure::class.java) { full.withVault(vault.copy(chainId = 99uL)) }.code)
    assertEquals(full, full.withVault(vault.copy(chainId = 3uL)))
  }

  @Test
  fun `more vaults than a persona can have are refused`() {
    val entries = (1..9).joinToString(",") {
      """{"chainId":"$it","safe":"${vault.safe}","delay":"${vault.delay}","canceller":"${vault.canceller}"}"""
    }
    assertTrue(PairedRecord.read("""{"native":{"vaults":[$entries]}}""".toByteArray()).vaults.isEmpty())
  }

  @Test
  fun `a write from the app cannot replace what the native side stored`() {
    val stored = PairedRecord.write("""{"v":1}""".toByteArray(), PairedRecord(peer, listOf(vault)))
    val forged = """{"v":1,"persona":{"x":2},"native":{"vaults":[{"chainId":"1","safe":"${vault.safe}","delay":"${vault.safe}","canceller":"${vault.safe}"}]}}"""
    val merged = PairedRecord.carryOver(stored, forged.toByteArray())
    assertEquals(PairedRecord(peer, listOf(vault)), PairedRecord.read(merged))
    assertTrue(text(merged).contains(""""persona":{"x":2}"""))
  }

  @Test
  fun `a forged record is dropped when nothing was stored`() {
    val forged = """{"v":1,"native":{"vaults":[{"chainId":"1","safe":"${vault.safe}","delay":"${vault.safe}","canceller":"${vault.safe}"}]}}"""
    val merged = PairedRecord.carryOver(null, forged.toByteArray())
    assertEquals(PairedRecord.empty, PairedRecord.read(merged))
  }

  @Test
  fun `an incoming document that is not a json object is refused so the native section survives`() {
    val stored = PairedRecord.write("""{"v":1}""".toByteArray(), PairedRecord(peer, listOf(vault)))
    for (junk in listOf("{{", "", "[1]", "42", "\"text\"").map { it.toByteArray() } + byteArrayOf(0xA0.toByte())) {
      assertThrows(UnreadableDocument::class.java) { PairedRecord.carryOver(stored, junk) }
    }
  }

  @Test
  fun `the same vault is not pinned twice`() {
    val once = PairedRecord(null, emptyList()).withVault(vault)
    assertEquals(once, once.withVault(vault.copy(safe = vault.safe.lowercase())))
    assertEquals(1, once.vaults.size)
  }

  @Test
  fun `pinning keeps the peer and a second chain adds an entry`() {
    val record = PairedRecord(peer, listOf(vault)).withVault(vault.copy(chainId = 1uL))
    assertEquals(2, record.vaults.size)
    assertEquals(peer, record.peer)
    assertNull(PairedRecord.empty.peer)
  }
}
