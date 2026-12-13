package app.vigil.signer.core

import org.json.JSONObject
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
    guardian = "0x27b1fdb04752bbc536007a920d24acb045561c26",
    owner = "0x3c9229289a6125f7fdf1885a77bb12c37a8d3b4a",
  )

  private fun entry(chain: String = "1", safe: String = vault.safe) =
    """{"chainId":"$chain","safe":"$safe","delay":"${vault.delay}","canceller":"${vault.canceller}","guardian":"${vault.guardian}","owner":"${vault.owner}"}"""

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
    assertEquals(PairedRecord.empty, PairedRecord.read("""{"native":{"vaults":[${entry(safe = "0x12")}]}}""".toByteArray()))
    assertEquals(PairedRecord.empty, PairedRecord.read("""{"native":{"vaults":[${entry(chain = "1.5")}]}}""".toByteArray()))
    for (sign in listOf("+1", "-1")) {
      assertEquals(PairedRecord.empty, PairedRecord.read("""{"native":{"vaults":[${entry(chain = sign)}]}}""".toByteArray()))
    }
  }

  @Test
  fun `one bad entry discards the whole list rather than pinning the rest`() {
    val good = entry("84532")
    val bad = entry("84532", safe = "nope")
    assertTrue(PairedRecord.read("""{"native":{"vaults":[$good,$bad]}}""".toByteArray()).vaults.isEmpty())
  }

  @Test
  fun `an over-full list reads as nothing for signing but is an error for a write`() {
    val entries = (1..PairedRecord.MAX_VAULTS + 1).joinToString(",") { entry("$it") }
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
  fun `a full list takes no further pin and keeps the peer`() {
    val full = (1..PairedRecord.MAX_VAULTS).fold(PairedRecord(peer, emptyList())) { record, id -> record.withVault(vault.copy(chainId = id.toULong())) }
    assertEquals(PairedRecord.MAX_VAULTS, full.vaults.size)
    assertEquals(PairFailureCode.VaultsFull, assertThrows(PairFailure::class.java) { full.withVault(vault.copy(chainId = 99uL)) }.code)
    assertEquals(full, full.withVault(vault.copy(chainId = 3uL)))
  }

  @Test
  fun `more vaults than a persona can have are refused`() {
    val entries = (1..PairedRecord.MAX_VAULTS + 1).joinToString(",") { entry("$it") }
    assertTrue(PairedRecord.read("""{"native":{"vaults":[$entries]}}""".toByteArray()).vaults.isEmpty())
  }

  @Test
  fun `a write from the app cannot replace what the native side stored`() {
    val stored = PairedRecord.write("""{"v":1}""".toByteArray(), PairedRecord(peer, listOf(vault)))
    val forged = """{"v":1,"persona":{"x":2},"native":{"vaults":[${entry()}]}}"""
    val merged = PairedRecord.carryOver(stored, forged.toByteArray())
    assertEquals(PairedRecord(peer, listOf(vault)), PairedRecord.read(merged))
    assertTrue(text(merged).contains(""""persona":{"x":2}"""))
  }

  @Test
  fun `a forged record is dropped when nothing was stored`() {
    val forged = """{"v":1,"native":{"vaults":[${entry()}]}}"""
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
  fun `a store from before the inserts moved here hands over nothing`() {
    val old = """{"v":1,"persona":{"filterInserts":"bGVnYWN5"}}""".toByteArray()
    assertEquals("", PairedRecord.previousInserts(old))
    assertEquals("", PairedRecord.previousInserts(null))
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
    assertEquals(listOf(vault.key), record.provisional)
    assertEquals(record, PairedRecord.read(PairedRecord.write(null, record)))
  }

  @Test
  fun `a provisional mark with no such pin or a malformed salt reads as nothing paired`() {
    val dangling = """{"native":{"vaults":[],"provisional":["1:0xabc"]}}"""
    assertEquals(PairedRecord.empty, PairedRecord.read(dangling.toByteArray()))
    val written = text(PairedRecord.write(null, PairedRecord(peer, emptyList())))
    val badSalt = written.replace(""""transcript":""", """"planSalt":"zz","transcript":""")
    assertEquals(PairedRecord.empty, PairedRecord.read(badSalt.toByteArray()))
  }

  private val newGuardian = "0x1111111111111111111111111111111111111111"
  private val after = vault.copy(guardian = newGuardian, canceller = "0x2222222222222222222222222222222222222222")
  private val main = peer.copy(role = PairedRole.Main, own = peer.peer, peer = peer.own, peerLabel = "iPhone 15", planSalt = "")
  private val successor = main.copy(peer = newGuardian, peerLabel = "Pixel 9", peerPubkey = "03" + "22".repeat(32), transcript = "cd".repeat(32))

  private fun staged() = PairedRecord(main, listOf(vault)).withSuccessor(successor).withReplacement(after, "7")

  @Test
  fun `a staged replacement leaves the recorded pin as it is until the chain has confirmed it`() {
    val record = staged()
    assertEquals(listOf(vault), record.vaults)
    assertEquals(after, record.replacement)
  }

  @Test
  fun `a confirmed replacement swaps the guardian and the canceller and clears the stage`() {
    val record = staged().withCosigned(vault.key).replaced(vault.key)
    assertEquals(listOf(after), record.vaults)
    assertNull(record.replacement)
    assertEquals(false, record.cosigned)
  }

  @Test
  fun `a replacement is not applied before the old guardian's signature arrived`() {
    val staged = staged()
    assertEquals(staged, staged.replaced(vault.key))
  }

  @Test
  fun `a signature for another vault does not count, and neither does a confirmation for another vault`() {
    val staged = staged()
    assertEquals(staged, staged.withCosigned(vault.copy(chainId = 1uL).key))
    val signed = staged.withCosigned(vault.key)
    assertEquals(signed, signed.replaced(vault.copy(chainId = 1uL).key))
    val none = PairedRecord(peer, listOf(vault))
    assertEquals(none, none.withCosigned(vault.key))
    assertEquals(none, none.replaced(vault.key))
  }

  @Test
  fun `staging again starts over, because the signature was for the earlier replacement`() {
    val signed = staged().withCosigned(vault.key)
    assertTrue(signed.cosigned)
    assertEquals(false, signed.withReplacement(after, "7").cosigned)
  }

  @Test
  fun `a replacement is staged only for a vault that passed the chain check and keeps its owner`() {
    assertEquals(PairFailureCode.PlanMismatch, assertThrows(PairFailure::class.java) { PairedRecord(peer, emptyList()).withReplacement(after, "7") }.code)
    val unchecked = PairedRecord(peer, emptyList()).withProvisional(vault)
    assertEquals(PairFailureCode.PlanMismatch, assertThrows(PairFailure::class.java) { unchecked.withReplacement(after, "7") }.code)
    val other = PairedRecord(peer, listOf(vault))
    assertEquals(PairFailureCode.PlanMismatch, assertThrows(PairFailure::class.java) { other.withReplacement(after.copy(owner = newGuardian), "7") }.code)
  }

  @Test
  fun `a staged replacement survives a write and a read, and one for no vault reads as nothing paired`() {
    val record = staged().withCosigned(vault.key)
    assertEquals(record, PairedRecord.read(PairedRecord.write(null, record)))
    val written = text(PairedRecord.write(null, PairedRecord(peer, emptyList())))
    val orphan = written.replace(""""vaults":[]""", """"vaults":[],"replacement":{"chainId":"1","safe":"${vault.safe}","delay":"${vault.delay}","canceller":"${vault.canceller}","guardian":"$newGuardian","owner":"${vault.owner}"}""")
    assertEquals(PairedRecord.empty, PairedRecord.read(orphan.toByteArray()))
    val loose = written.replace(""""vaults":[]""", """"vaults":[],"cosigned":true""")
    assertEquals(PairedRecord.empty, PairedRecord.read(loose.toByteArray()))
  }

  @Test
  fun `a provisional pin survives taking another pin`() {
    val provisional = PairedRecord(peer, emptyList()).withProvisional(vault)
    assertEquals(listOf(vault.key), provisional.withVault(vault.copy(chainId = 1uL)).provisional)
  }

  @Test
  fun `the main phone's new attempt frees the place of the one before it`() {
    val full = (1..PairedRecord.MAX_VAULTS - 1).fold(PairedRecord(main, emptyList())) { record, id -> record.withVault(vault.copy(chainId = id.toULong())) }
    val first = full.withProvisional(vault.copy(chainId = 50uL))
    val second = first.withProvisional(vault.copy(chainId = 51uL))
    assertEquals(PairedRecord.MAX_VAULTS, second.vaults.size)
    assertEquals(vault.copy(chainId = 51uL), second.vaults.last())
    assertEquals(listOf(vault.copy(chainId = 51uL).key), second.provisional)
    assertEquals(PairFailureCode.VaultsFull, assertThrows(PairFailure::class.java) { second.promoted(vault.copy(chainId = 51uL).key).withProvisional(vault.copy(chainId = 52uL)) }.code)
  }

  @Test
  fun `a guardian keeps an unchecked pin when the next plan arrives`() {
    val next = vault.copy(chainId = 2uL)
    val record = PairedRecord(peer, emptyList()).withProvisional(vault).withProvisional(next)
    assertEquals(listOf(vault, next), record.vaults)
    assertEquals(listOf(vault.key, next.key), record.provisional)
  }

  @Test
  fun `a full guardian list gives up its oldest unchecked pin only to make room`() {
    val pins = (1..PairedRecord.MAX_VAULTS).map { vault.copy(chainId = it.toULong()) }
    val full = pins.fold(PairedRecord(peer, emptyList())) { record, pin -> record.withProvisional(pin) }
    val extra = vault.copy(chainId = 99uL)
    val next = full.withProvisional(extra)
    assertEquals(pins.drop(1) + extra, next.vaults)
    assertEquals(next.vaults.map { it.key }, next.provisional)
    val checked = pins.fold(PairedRecord(peer, emptyList())) { record, pin -> record.withVault(pin) }
    assertEquals(PairFailureCode.VaultsFull, assertThrows(PairFailure::class.java) { checked.withProvisional(extra) }.code)
  }

  @Test
  fun `a guardian's abandon call leaves its unchecked pins alone`() {
    val record = PairedRecord(peer, emptyList()).withProvisional(vault)
    assertEquals(record, record.abandoned())
  }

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
    val record = staged().withCosigned(vault.key).replaced(vault.key)
    assertEquals(successor, record.peer)
    assertNull(record.successor)
    assertEquals(listOf(after), record.vaults)
  }

  @Test
  fun `a replacement with no pairing for that guardian leaves the old pairing and pin`() {
    val unpaired = PairedRecord(main, listOf(vault)).withReplacement(after, "7").withCosigned(vault.key)
    assertEquals(unpaired, unpaired.replaced(vault.key))
    val other = PairedRecord(main, listOf(vault)).withSuccessor(successor.copy(peer = "0x3333333333333333333333333333333333333333")).withReplacement(after, "7").withCosigned(vault.key)
    assertEquals(other, other.replaced(vault.key))
  }

  @Test
  fun `the guardian that was replaced keeps the vault, now naming the new guardian, so it can no longer sign for it`() {
    val record = PairedRecord(peer, listOf(vault)).withReplacement(after, "7")
    val gone = record.handedOver(vault.key)
    assertEquals(listOf(after), gone.vaults)
    assertNull(gone.replacement)
    assertEquals(record, record.handedOver(vault.copy(chainId = 1uL).key))
    assertEquals(PairedRecord(peer, listOf(vault)), PairedRecord(peer, listOf(vault)).handedOver(vault.key))
  }

  @Test
  fun `a successor that cannot be read makes the whole record read as nothing paired`() {
    val written = text(PairedRecord.write(null, PairedRecord(main, listOf(vault)).withSuccessor(successor)))
    val bad = written.replace("cd".repeat(32), "zz")
    assertEquals(PairedRecord.empty, PairedRecord.read(bad.toByteArray()))
  }

  @Test
  fun `a pin without its guardian or owner is not a pin`() {
    for (field in listOf("guardian", "owner")) {
      // The platform's JSON object has no fixed key order, so the field is taken out of the parsed document.
      val document = JSONObject(text(PairedRecord.write(null, PairedRecord(peer, listOf(vault)))))
      document.getJSONObject("native").getJSONArray("vaults").getJSONObject(0).remove(field)
      assertEquals(field, PairedRecord.empty, PairedRecord.read(document.toString().toByteArray()))
    }
  }

  @Test
  fun `a value of the wrong type is unreadable, never coerced`() {
    val written = text(PairedRecord.write(null, PairedRecord(peer, listOf(vault))))
    for (broken in listOf(
      written.replace(""""cooldownSecs":"86400"""", """"cooldownSecs":86400"""),
      written.replace(""""cooldownSecs":"86400"""", """"cooldownSecs":"4294967296""""),
      written.replace(""""cooldownSecs":"86400"""", """"cooldownSecs":"+86400""""),
      written.replace(""""role":"guardian"""", """"role":"stranger""""),
      written.replace(""""vaults":[""", """"vaults":5,"x":["""),
      written.replace(""""peer":{""", """"peer":[],"x":{"""),
    )) {
      assertThrows(PairedRecordUnreadable::class.java) { PairedRecord.readStrict(broken.toByteArray()) }
    }
  }
}
