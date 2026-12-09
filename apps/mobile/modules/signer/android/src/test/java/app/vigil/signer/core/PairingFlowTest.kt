package app.vigil.signer.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import kotlinx.coroutines.runBlocking
import org.junit.Test
import kotlin.coroutines.cancellation.CancellationException

private const val MAIN = "0x3c9229289a6125f7fdf1885a77bb12c37a8d3b4a"
private const val GUARDIAN = "0x27b1fdb04752bbc536007a920d24acb045561c26"

private val settings = PairingSettings(84532uL, 86_400u, 604_800u)

private fun peerFor(role: PairedRole) = PairedPeer(
  role = role,
  own = if (role == PairedRole.Guardian) GUARDIAN else MAIN,
  peer = if (role == PairedRole.Guardian) MAIN else GUARDIAN,
  peerLabel = "iPhone 15",
  chainId = settings.chainId,
  cooldownSecs = settings.cooldownSecs,
  expirationSecs = settings.expirationSecs,
  createdAt = 1_765_000_000uL,
  account = 0u,
  peerPubkey = "02" + "11".repeat(32),
  transcript = "ab".repeat(32),
  planSalt = if (role == PairedRole.Main) "00".repeat(32) else "",
)

private fun plan(
  owner: String = MAIN,
  guardian: String = GUARDIAN,
  chainId: ULong = 84532uL,
  cooldown: UInt = 86_400u,
) = PlannedVault(chainId, owner, guardian, cooldown, 604_800u, "0x52908400098527886E0F7030069857D2E4169EE7", "0x8617E340B3D01FA5F11F306F4090FD50E238070D", "0xde709f2102306220921060314715629080e2fb77")

private class MemoryStore(var record: PairedRecord = PairedRecord.empty) : PairedStore {
  override fun read() = record

  override fun write(record: PairedRecord) {
    this.record = record
  }
}

private class FakePairing(private val role: PairedRole, private val fail: PairFailureCode? = null) : CorePairing {
  var closed = false
  var accepted: List<String>? = null

  override fun frames() = listOf("vgp1:1/1:abc")

  override fun accept(parts: List<String>) {
    fail?.let { throw PairFailure(it) }
    accepted = parts
  }

  override fun code() = "042917"

  override fun confirm(matches: Boolean) = if (matches) peerFor(role) else null

  override fun close() {
    closed = true
  }
}

class PairingFlowTest {
  private fun flow(
    store: MemoryStore,
    made: MutableList<FakePairing> = mutableListOf(),
    fail: PairFailureCode? = null,
    planned: PlannedVault = plan(),
  ) = PairingFlow(
    begin = { role, _, _, _ -> FakePairing(role, fail).also(made::add) },
    store = store,
    plan = { _, _ -> planned },
    signPlan = { _, salt -> listOf("vgp1:1/1:SIGNED" + salt.size) },
  )

  @Test
  fun `an unreadable record is never written over`() {
    val store = object : PairedStore {
      var writes = 0

      override fun read(): PairedRecord = throw PairFailure(PairFailureCode.Internal)

      override fun write(record: PairedRecord) {
        writes++
      }
    }
    val flow = PairingFlow(begin = { role, _, _, _ -> FakePairing(role) }, store = store, plan = { _, _ -> plan() }, signPlan = { _, _ -> emptyList() })
    flow.begin(PairedRole.Guardian, 0u, "Pixel 8", null)
    assertThrows(PairFailure::class.java) { runBlocking { flow.compare { true } } }
    assertEquals(0, store.writes)
  }

  @Test
  fun `a vault is refused when the list is full and nothing is written`() {
    val full = (1..8).fold(PairedRecord(peerFor(PairedRole.Guardian), emptyList())) { record, id ->
      record.withVault(plan().pin().copy(chainId = id.toULong() + 1000uL))
    }
    val store = MemoryStore(full)
    assertEquals(PairFailureCode.VaultsFull, assertThrows(PairFailure::class.java) { flow(store).join(listOf("vgp1:1/1:abc")) }.code)
    assertEquals(full, store.record)
  }

  @Test
  fun `a confirmed pairing stores the agreement and nothing else`() {
    val store = MemoryStore()
    val flow = flow(store)
    flow.begin(PairedRole.Guardian, 0u, "Pixel 8", null)
    var shown: String? = null
    val peer = runBlocking {
      flow.compare {
        shown = it
        true
      }
    }
    assertEquals("042917", shown)
    assertEquals(peerFor(PairedRole.Guardian), peer)
    assertEquals(PairedRecord(peerFor(PairedRole.Guardian), emptyList()), store.record)
  }

  @Test
  fun `the digits reach only the screen, and nothing confirms without its answer`() {
    val flow = flow(MemoryStore())
    flow.begin(PairedRole.Guardian, 0u, "Pixel 8", null)
    // There is no call that returns the digits or confirms a pairing, so only compare can end the exchange.
    assertTrue(PairingFlow::class.java.methods.none { it.name == "code" || it.name == "confirm" })
  }

  @Test
  fun `a screen that goes away without an answer discards the pairing and stores nothing`() {
    val store = MemoryStore()
    val made = mutableListOf<FakePairing>()
    val flow = flow(store, made)
    flow.begin(PairedRole.Guardian, 0u, "Pixel 8", null)
    assertThrows(CancellationException::class.java) { runBlocking { flow.compare { throw CancellationException("locked") } } }
    assertEquals(PairedRecord.empty, store.record)
    assertTrue(made.single().closed)
  }

  @Test
  fun `codes that differ store nothing and end the session`() {
    val store = MemoryStore()
    val made = mutableListOf<FakePairing>()
    val flow = flow(store, made)
    flow.begin(PairedRole.Guardian, 0u, "Pixel 8", null)
    assertNull(runBlocking { flow.compare { false } })
    assertEquals(PairedRecord.empty, store.record)
    assertTrue(made.single().closed)
    assertEquals(PairFailureCode.NotAvailable, assertThrows(PairFailure::class.java) { runBlocking { flow.compare { true } } }.code)
  }

  @Test
  fun `a failed step ends the session so the frames cannot be retried against it`() {
    val made = mutableListOf<FakePairing>()
    val flow = flow(MemoryStore(), made, fail = PairFailureCode.CommitMismatch)
    flow.begin(PairedRole.Main, 0u, "iPhone 15", settings)
    assertEquals(PairFailureCode.CommitMismatch, assertThrows(PairFailure::class.java) { flow.accept(listOf("x")) }.code)
    assertTrue(made.single().closed)
    assertEquals(PairFailureCode.NotAvailable, assertThrows(PairFailure::class.java) { flow.frames() }.code)
  }

  @Test
  fun `starting again closes the session before it`() {
    val made = mutableListOf<FakePairing>()
    val flow = flow(MemoryStore(), made)
    flow.begin(PairedRole.Main, 0u, "A", settings)
    flow.begin(PairedRole.Main, 0u, "B", settings)
    assertTrue(made[0].closed)
    assertFalse(made[1].closed)
  }

  @Test
  fun `a guardian pins the vault its paired main phone described`() {
    val store = MemoryStore(PairedRecord(peerFor(PairedRole.Guardian), emptyList()))
    val pin = flow(store).join(listOf("vgp1:1/1:plan"))
    assertEquals(listOf(pin), store.record.vaults)
    assertEquals(peerFor(PairedRole.Guardian), store.record.peer)
  }

  @Test
  fun `a plan that does not verify against the pairing pins nothing`() {
    val store = MemoryStore(PairedRecord(peerFor(PairedRole.Guardian), emptyList()))
    val flow = PairingFlow(
      begin = { role, _, _, _ -> FakePairing(role) },
      store = store,
      plan = { _, _ -> throw PairFailure(PairFailureCode.BadSignature) },
      signPlan = { _, _ -> emptyList() },
    )
    assertEquals(PairFailureCode.BadSignature, assertThrows(PairFailure::class.java) { flow.join(listOf("p")) }.code)
    assertTrue(store.record.vaults.isEmpty())
  }

  @Test
  fun `the plan is read against the stored peer, which carries the key and transcript to check it with`() {
    val seen = mutableListOf<PairedPeer>()
    val stored = peerFor(PairedRole.Guardian)
    val flow = PairingFlow(
      begin = { role, _, _, _ -> FakePairing(role) },
      store = MemoryStore(PairedRecord(stored, emptyList())),
      plan = { peer, _ -> seen += peer; plan() },
      signPlan = { _, _ -> emptyList() },
    )
    flow.join(listOf("p"))
    assertEquals(listOf(stored), seen)
  }

  @Test
  fun `the main phone signs a plan for its stored pairing and only the salt comes from the app`() {
    val signed = mutableListOf<Pair<PairedPeer, Int>>()
    val stored = peerFor(PairedRole.Main)
    val flow = PairingFlow(
      begin = { role, _, _, _ -> FakePairing(role) },
      store = MemoryStore(PairedRecord(stored, emptyList())),
      plan = { _, _ -> plan() },
      signPlan = { peer, salt -> signed += peer to salt.size; listOf("vgp1:1/1:SIGNED") },
    )
    assertEquals(listOf("vgp1:1/1:SIGNED"), flow.plan(ByteArray(32)))
    assertEquals(listOf(stored to 32), signed)
  }

  @Test
  fun `a plan is signed only on the main phone and only after a pairing`() {
    val guardian = MemoryStore(PairedRecord(peerFor(PairedRole.Guardian), emptyList()))
    assertEquals(PairFailureCode.NotAvailable, assertThrows(PairFailure::class.java) { flow(guardian).plan(ByteArray(32)) }.code)
    assertEquals(PairFailureCode.NotAvailable, assertThrows(PairFailure::class.java) { flow(MemoryStore()).plan(ByteArray(32)) }.code)
  }

  @Test
  fun `a plan from anyone but the paired owner is refused and pins nothing`() {
    val stranger = "0x1111111111111111111111111111111111111111"
    for (bad in listOf(plan(owner = stranger), plan(guardian = stranger), plan(chainId = 1uL), plan(cooldown = 172_800u))) {
      val store = MemoryStore(PairedRecord(peerFor(PairedRole.Guardian), emptyList()))
      val failure = assertThrows(PairFailure::class.java) { flow(store, planned = bad).join(listOf("p")) }
      assertEquals(PairFailureCode.PlanMismatch, failure.code)
      assertTrue(store.record.vaults.isEmpty())
    }
  }

  @Test
  fun `a plan with no pairing behind it is refused`() {
    val failure = assertThrows(PairFailure::class.java) { flow(MemoryStore()).join(listOf("p")) }
    assertEquals(PairFailureCode.NotAvailable, failure.code)
  }

  @Test
  fun `the main phone cannot join a vault as a guardian`() {
    val store = MemoryStore(PairedRecord(peerFor(PairedRole.Main), emptyList()))
    val failure = assertThrows(PairFailure::class.java) { flow(store).join(listOf("p")) }
    assertEquals(PairFailureCode.NotAvailable, failure.code)
  }

  @Test
  fun `a vault created by this phone is pinned once`() {
    val store = MemoryStore()
    val flow = flow(store)
    flow.pinOwn(plan())
    flow.pinOwn(plan())
    assertEquals(listOf(plan().pin()), store.record.vaults)
  }

  @Test
  fun `a new attempt takes the place of the pin that was never checked`() {
    val store = MemoryStore()
    val flow = flow(store)
    flow.pinOwn(plan())
    val next = plan().pin().copy(safe = "0x" + "12".repeat(20))
    flow.pinOwn(PlannedVault(84532uL, MAIN, GUARDIAN, 86_400u, 604_800u, next.safe, next.delay, next.canceller))
    assertEquals(listOf(next), store.record.vaults)
    assertEquals(next.key, store.record.provisional)
  }

  @Test
  fun `a checked vault keeps its pin when the next attempt starts`() {
    val store = MemoryStore()
    val flow = flow(store)
    flow.pinOwn(plan())
    flow.verified(84532uL, plan().safe)
    val next = plan().pin().copy(safe = "0x" + "12".repeat(20))
    flow.pinOwn(PlannedVault(84532uL, MAIN, GUARDIAN, 86_400u, 604_800u, next.safe, next.delay, next.canceller))
    assertEquals(listOf(plan().pin(), next), store.record.vaults)
    assertEquals(next.key, store.record.provisional)
  }

  @Test
  fun `a verified vault is promoted and its plan salt is spent`() {
    val store = MemoryStore(PairedRecord(peerFor(PairedRole.Main), emptyList()))
    val flow = flow(store)
    flow.pinOwn(plan())
    flow.verified(84532uL, plan().safe.lowercase())
    assertEquals("", store.record.provisional)
    assertEquals("", store.record.peer?.planSalt)
    assertEquals(listOf(plan().pin()), store.record.vaults)
  }

  @Test
  fun `verifying a vault that was never pinned changes nothing`() {
    val store = MemoryStore(PairedRecord(peerFor(PairedRole.Main), emptyList()))
    val before = store.record
    flow(store).verified(84532uL, plan().safe)
    assertEquals(before, store.record)
  }

  @Test
  fun `a replacement signed here is staged, and only the chain check makes it the pin`() {
    val checked = plan().pin()
    val store = MemoryStore(PairedRecord(peerFor(PairedRole.Main), listOf(checked)))
    val flow = flow(store)
    val after = checked.copy(guardian = "0x1111111111111111111111111111111111111111", canceller = "0x2222222222222222222222222222222222222222")
    flow.stageReplacement(after)
    assertEquals(listOf(checked), store.record.vaults)
    flow.replaced(84532uL, checked.safe.lowercase(), after.guardian, after.canceller)
    assertEquals(listOf(after), store.record.vaults)
    assertNull(store.record.replacement)
  }

  @Test
  fun `a replacement that the chain did not confirm leaves the old pin`() {
    val checked = plan().pin()
    val store = MemoryStore(PairedRecord(peerFor(PairedRole.Main), listOf(checked)))
    val flow = flow(store)
    val after = checked.copy(guardian = "0x1111111111111111111111111111111111111111")
    flow.stageReplacement(after)
    val refused = assertThrows(PairFailure::class.java) {
      flow.replaced(84532uL, checked.safe, "0x4444444444444444444444444444444444444444", after.canceller)
    }
    assertEquals(PairFailureCode.PlanMismatch, refused.code)
    assertEquals(listOf(checked), store.record.vaults)
  }

  @Test
  fun `confirming a replacement again after it was applied is not an error`() {
    val checked = plan().pin()
    val store = MemoryStore(PairedRecord(peerFor(PairedRole.Main), listOf(checked)))
    val flow = flow(store)
    val after = checked.copy(guardian = "0x1111111111111111111111111111111111111111", canceller = "0x2222222222222222222222222222222222222222")
    flow.stageReplacement(after)
    flow.replaced(84532uL, checked.safe, after.guardian, after.canceller)
    flow.replaced(84532uL, checked.safe, after.guardian, after.canceller)
    assertEquals(listOf(after), store.record.vaults)
  }

  @Test
  fun `abandoning drops the unchecked pin and the plan salt but never a checked pin`() {
    val checked = plan().pin().copy(chainId = 1uL)
    val store = MemoryStore(PairedRecord(peerFor(PairedRole.Main), listOf(checked)))
    val flow = flow(store)
    flow.pinOwn(plan())
    flow.abandon()
    assertEquals(listOf(checked), store.record.vaults)
    assertEquals("", store.record.provisional)
    assertEquals("", store.record.peer?.planSalt)
  }

  @Test
  fun `the plan salt is kept with the pairing for the creation to match`() {
    val store = MemoryStore(PairedRecord(peerFor(PairedRole.Main).copy(planSalt = ""), emptyList()))
    flow(store).plan(ByteArray(32) { 0x11 })
    assertEquals("11".repeat(32), store.record.peer?.planSalt)
  }

  @Test
  fun `a refused plan stores no salt`() {
    val store = MemoryStore(PairedRecord(peerFor(PairedRole.Guardian), emptyList()))
    assertThrows(PairFailure::class.java) { flow(store).plan(ByteArray(32) { 0x11 }) }
    assertEquals("", store.record.peer?.planSalt)
  }

  private fun replace(
    safe: String = plan().safe,
    owners: List<String> = listOf(GUARDIAN, MAIN),
    modules: List<String> = listOf(plan().canceller, plan().delay),
    newGuardian: String = "0x1111111111111111111111111111111111111111",
  ) = VaultRequest.ReplaceGuardian(
    VaultConfigData(safe, "0x" + "aa".repeat(20), "0x" + "bb".repeat(20), "0x" + "cc".repeat(20), "0x" + "dd".repeat(20), 1u, 1u),
    owners, modules, newGuardian, "7",
  )

  private fun checkedRecord() = PairedRecord(peerFor(PairedRole.Main), listOf(plan().pin()))

  @Test
  fun `a guardian replacement is rebuilt from the stored vault and pairing`() {
    val rebuilt = PairingRules.replaceable(replace(), 84532uL, checkedRecord())
    assertEquals(VaultConfigData(plan().safe, plan().delay, plan().canceller, MAIN, GUARDIAN, 86_400u, 604_800u), rebuilt.config)
    assertEquals(listOf(GUARDIAN, MAIN), rebuilt.owners)
    assertEquals(listOf(plan().canceller, plan().delay), rebuilt.modules)
    assertEquals("0x1111111111111111111111111111111111111111", rebuilt.newGuardian)
  }

  @Test
  fun `a replacement cannot name the owner as the new guardian or a vault that is not pinned`() {
    for (request in listOf(replace(newGuardian = MAIN.uppercase().replace("0X", "0x")), replace(safe = "0x" + "99".repeat(20)))) {
      assertEquals(PairFailureCode.PlanMismatch, assertThrows(PairFailure::class.java) { PairingRules.replaceable(request, 84532uL, checkedRecord()) }.code)
    }
  }

  @Test
  fun `a replacement with other owners or modules than the stored ones is refused`() {
    val stranger = "0x1111111111111111111111111111111111111111"
    for (request in listOf(
      replace(owners = listOf(stranger, MAIN)),
      replace(owners = listOf(MAIN)),
      replace(owners = listOf(MAIN, MAIN)),
      replace(modules = listOf(plan().delay, stranger)),
    )) {
      assertEquals(PairFailureCode.PlanMismatch, assertThrows(PairFailure::class.java) { PairingRules.replaceable(request, 84532uL, checkedRecord()) }.code)
    }
  }

  @Test
  fun `a vault whose pin was never checked is not one to replace a guardian in`() {
    val record = checkedRecord().withProvisional(plan().pin().copy(safe = "0x" + "99".repeat(20)))
    val failure = assertThrows(PairFailure::class.java) { PairingRules.replaceable(replace(safe = "0x" + "99".repeat(20)), 84532uL, record) }
    assertEquals(PairFailureCode.PlanMismatch, failure.code)
  }

  @Test
  fun `a replacement needs a main phone on the paired network`() {
    val guardian = PairedRecord(peerFor(PairedRole.Guardian), listOf(plan().pin()))
    assertEquals(PairFailureCode.NotAvailable, assertThrows(PairFailure::class.java) { PairingRules.replaceable(replace(), 84532uL, guardian) }.code)
    assertEquals(PairFailureCode.NotAvailable, assertThrows(PairFailure::class.java) { PairingRules.replaceable(replace(), 1uL, checkedRecord()) }.code)
    assertEquals(PairFailureCode.NotAvailable, assertThrows(PairFailure::class.java) { PairingRules.replaceable(replace(), 84532uL, PairedRecord.empty) }.code)
  }

  private fun create(
    owner: String = MAIN,
    guardian: String = GUARDIAN,
    cooldown: UInt = 86_400u,
  ) = VaultRequest.Create(owner, guardian, cooldown, ByteArray(32), 0uL, "1", "1")

  @Test
  fun `the main phone creates only the vault its pairing agreed on, in any letter case`() {
    val peer = peerFor(PairedRole.Main)
    assertEquals(peer, PairingRules.creatable(create(), 84532uL, peer))
    assertEquals(peer, PairingRules.creatable(create(owner = MAIN.uppercase().replace("0X", "0x"), guardian = GUARDIAN.uppercase().replace("0X", "0x")), 84532uL, peer))
  }

  @Test
  fun `a vault for another guardian, owner, chain or delay is refused`() {
    val stranger = "0x1111111111111111111111111111111111111111"
    val peer = peerFor(PairedRole.Main)
    for ((request, chain) in listOf(
      create(guardian = stranger) to 84532uL,
      create(owner = stranger) to 84532uL,
      create() to 1uL,
      create(cooldown = 172_800u) to 84532uL,
    )) {
      assertEquals(PairFailureCode.PlanMismatch, assertThrows(PairFailure::class.java) { PairingRules.creatable(request, chain, peer) }.code)
    }
  }

  @Test
  fun `a creation with another salt, or with none outstanding, is refused`() {
    val peer = peerFor(PairedRole.Main)
    for (stored in listOf(peer.copy(planSalt = "11".repeat(32)), peer.copy(planSalt = ""))) {
      assertEquals(PairFailureCode.PlanMismatch, assertThrows(PairFailure::class.java) { PairingRules.creatable(create(), 84532uL, stored) }.code)
    }
  }

  @Test
  fun `a vault is refused when nothing is paired or this phone is the guardian`() {
    for (peer in listOf(null, peerFor(PairedRole.Guardian))) {
      assertEquals(PairFailureCode.NotAvailable, assertThrows(PairFailure::class.java) { PairingRules.creatable(create(), 84532uL, peer) }.code)
    }
  }
}
