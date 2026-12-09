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
    account = 0u,
    peerPubkey = "02" + "11".repeat(32),
    transcript = "ab".repeat(32),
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

  @Test
  fun `the filter inserts survive a write and a read with the rest of the record`() {
    val record = PairedRecord(peer, listOf(vault), filterInserts = "aW5zZXJ0cw==")
    val document = PairedRecord.write("""{"v":1}""".toByteArray(), record)
    assertEquals(record, PairedRecord.read(document))
    assertEquals("aW5zZXJ0cw==", PairedRecord.read(document).filterInserts)
    assertEquals("", PairedRecord.empty.filterInserts)
  }

  @Test
  fun `inserts that are not base64 or are far too long make the section unreadable`() {
    val tooLong = "A".repeat(PairedRecord.MAX_INSERTS_CHARS + 4)
    for (bad in listOf("not base64!", tooLong)) {
      val document = """{"native":{"vaults":[],"filterInserts":"$bad"}}""".toByteArray()
      assertThrows(PairedRecordUnreadable::class.java) { PairedRecord.readStrict(document) }
    }
  }

  @Test
  fun `the inserts to take out come from the sealed section, never from what the app sends`() {
    val sealed = PairedRecord.write("""{"v":1,"persona":{"filterInserts":"bGVnYWN5"}}""".toByteArray(), PairedRecord(null, emptyList(), filterInserts = "c2VhbGVk"))
    assertEquals("c2VhbGVk", PairedRecord.previousInserts(sealed))
  }

  @Test
  fun `a store from before the move hands over the app's old inserts once`() {
    val old = """{"v":1,"persona":{"filterInserts":"bGVnYWN5"}}""".toByteArray()
    assertEquals("bGVnYWN5", PairedRecord.previousInserts(old))
    assertEquals("", PairedRecord.previousInserts("""{"v":1,"persona":{"filterInserts":""}}""".toByteArray()))
    assertEquals("", PairedRecord.previousInserts(null))
    assertEquals("", PairedRecord.previousInserts("""{"v":1,"persona":{"filterInserts":"not base64!"}}""".toByteArray()))
  }

  @Test
  fun `a peer with a key or transcript of the wrong shape makes the section unreadable`() {
    val written = text(PairedRecord.write(null, PairedRecord(peer, emptyList())))
    for (broken in listOf(
      written.replace(peer.peerPubkey, "02zz"),
      written.replace(peer.transcript, "ab"),
      written.replace(""""account":"0"""", """"account":"2147483648""""),
    )) {
      assertThrows(PairedRecordUnreadable::class.java) { PairedRecord.readStrict(broken.toByteArray()) }
    }
  }

  @Test
  fun `the account, key and transcript survive a write and a read`() {
    val record = PairedRecord(peer.copy(account = 3u), emptyList())
    assertEquals(record, PairedRecord.read(PairedRecord.write(null, record)))
  }

  @Test
  fun `the provisional pin and the plan salt survive a write and a read`() {
    val record = PairedRecord(peer.copy(planSalt = "11".repeat(32)), emptyList()).withProvisional(vault)
    assertEquals(vault.key, record.provisional)
    assertEquals(record, PairedRecord.read(PairedRecord.write(null, record)))
  }

  @Test
  fun `a provisional mark with no such pin or a malformed salt reads as nothing paired`() {
    val dangling = """{"native":{"vaults":[],"provisional":"1:0xabc"}}"""
    assertEquals(PairedRecord.empty, PairedRecord.read(dangling.toByteArray()))
    val written = text(PairedRecord.write(null, PairedRecord(peer, emptyList())))
    val badSalt = written.replace(""""transcript":""", """"planSalt":"zz","transcript":""")
    assertEquals(PairedRecord.empty, PairedRecord.read(badSalt.toByteArray()))
  }

  private fun staged() = PairedRecord(main, listOf(vault)).withSuccessor(successor).withReplacement(after)

  private val newGuardian = "0x1111111111111111111111111111111111111111"
  private val after = vault.copy(guardian = newGuardian, canceller = "0x2222222222222222222222222222222222222222")

  @Test
  fun `a staged replacement leaves the recorded pin as it is until the chain has confirmed it`() {
    val record = staged()
    assertEquals(listOf(vault), record.vaults)
    assertEquals(after, record.replacement)
  }

  @Test
  fun `a confirmed replacement swaps the guardian and the canceller and clears the stage`() {
    val record = staged().replaced(vault.key, newGuardian, after.canceller)
    assertEquals(listOf(after), record.vaults)
    assertNull(record.replacement)
  }

  @Test
  fun `a confirmation for another guardian or another vault changes nothing`() {
    val staged = staged()
    assertEquals(staged, staged.replaced(vault.key, "0x3333333333333333333333333333333333333333", after.canceller))
    assertEquals(staged, staged.replaced(vault.key, newGuardian, vault.canceller))
    assertEquals(staged, staged.replaced(vault.copy(chainId = 1uL).key, newGuardian, after.canceller))
    val none = PairedRecord(peer, listOf(vault))
    assertEquals(none, none.replaced(vault.key, newGuardian, after.canceller))
  }

  @Test
  fun `a replacement is staged only for a vault that passed the chain check`() {
    assertEquals(PairFailureCode.PlanMismatch, assertThrows(PairFailure::class.java) { PairedRecord(peer, emptyList()).withReplacement(after) }.code)
    val unchecked = PairedRecord(peer, emptyList()).withProvisional(vault)
    assertEquals(PairFailureCode.PlanMismatch, assertThrows(PairFailure::class.java) { unchecked.withReplacement(after) }.code)
  }

  @Test
  fun `a staged replacement survives a write and a read, and one for no vault reads as nothing paired`() {
    val record = staged()
    assertEquals(record, PairedRecord.read(PairedRecord.write(null, record)))
    val written = text(PairedRecord.write(null, PairedRecord(peer, emptyList())))
    val orphan = written.replace(""""vaults":[]""", """"vaults":[],"replacement":{"chainId":"1","safe":"${vault.safe}","delay":"${vault.delay}","canceller":"${vault.canceller}","guardian":"$newGuardian"}""")
    assertEquals(PairedRecord.empty, PairedRecord.read(orphan.toByteArray()))
  }

  @Test
  fun `a provisional pin survives taking another pin`() {
    val provisional = PairedRecord(peer, emptyList()).withProvisional(vault)
    assertEquals(vault.key, provisional.withVault(vault.copy(chainId = 1uL)).provisional)
  }

  @Test
  fun `replacing the provisional pin frees its place in a full list`() {
    val full = (1..7).fold(PairedRecord(peer, emptyList())) { record, id -> record.withVault(vault.copy(chainId = id.toULong())) }
    val first = full.withProvisional(vault.copy(chainId = 50uL))
    val second = first.withProvisional(vault.copy(chainId = 51uL))
    assertEquals(8, second.vaults.size)
    assertEquals(vault.copy(chainId = 51uL), second.vaults.last())
    assertEquals(PairFailureCode.VaultsFull, assertThrows(PairFailure::class.java) { second.promoted(vault.copy(chainId = 51uL).key).withProvisional(vault.copy(chainId = 52uL)) }.code)
  }

  private val main = peer.copy(role = PairedRole.Main, own = peer.peer, peer = peer.own, peerLabel = "iPhone 15", planSalt = "")
  private val successor = main.copy(peer = newGuardian, peerLabel = "Pixel 9", peerPubkey = "03" + "22".repeat(32), transcript = "cd".repeat(32))

  @Test
  fun `a pairing made for a replacement is kept beside the one in force`() {
    val record = PairedRecord(main, listOf(vault)).withSuccessor(successor)
    assertEquals(main, record.peer)
    assertEquals(successor, record.successor)
    assertEquals(record, PairedRecord.read(PairedRecord.write(null, record)))
  }

  @Test
  fun `a newer replacement pairing takes the place of an older one`() {
    val other = successor.copy(peer = "0x3333333333333333333333333333333333333333")
    assertEquals(other, PairedRecord(main, listOf(vault)).withSuccessor(successor).withSuccessor(other).successor)
  }

  @Test
  fun `a confirmed replacement makes the new guardian's pairing the one in force`() {
    val record = PairedRecord(main, listOf(vault)).withSuccessor(successor).withReplacement(after)
      .replaced(vault.key, newGuardian, after.canceller)
    assertEquals(successor, record.peer)
    assertNull(record.successor)
    assertEquals(listOf(after), record.vaults)
  }

  @Test
  fun `a replacement with no pairing for that guardian leaves the old pairing and pin`() {
    val unpaired = PairedRecord(main, listOf(vault)).withReplacement(after)
    assertEquals(unpaired, unpaired.replaced(vault.key, newGuardian, after.canceller))
    val other = PairedRecord(main, listOf(vault)).withSuccessor(successor.copy(peer = "0x3333333333333333333333333333333333333333")).withReplacement(after)
    assertEquals(other, other.replaced(vault.key, newGuardian, after.canceller))
  }

  @Test
  fun `the guardian that was replaced forgets the vault once the chain shows the new one`() {
    val record = PairedRecord(peer, listOf(vault)).withReplacement(after)
    val gone = record.handedOver(vault.key, newGuardian, after.canceller)
    assertEquals(emptyList<VaultPin>(), gone.vaults)
    assertNull(gone.replacement)
    assertEquals(record, record.handedOver(vault.key, "0x3333333333333333333333333333333333333333", after.canceller))
    assertEquals(record, record.handedOver(vault.key, newGuardian, vault.canceller))
  }

  @Test
  fun `a successor that cannot be read makes the whole record read as nothing paired`() {
    val written = text(PairedRecord.write(null, PairedRecord(main, listOf(vault)).withSuccessor(successor)))
    val bad = written.replace("cd".repeat(32), "zz")
    assertEquals(PairedRecord.empty, PairedRecord.read(bad.toByteArray()))
  }
}
