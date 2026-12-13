package app.vigil.signer.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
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

private const val NEW_GUARDIAN = "0x1111111111111111111111111111111111111111"

private class FakePairing(
  private val role: PairedRole,
  private val fail: PairFailureCode? = null,
  private val confirmed: PairedPeer = peerFor(role),
) : CorePairing {
  var closed = false
  var accepted: List<String>? = null

  override fun frames() = listOf("vgp1:1/1:abc")

  override fun accept(parts: List<String>) {
    fail?.let { throw PairFailure(it) }
    accepted = parts
  }

  override fun code() = "042917"

  override fun confirm(matches: Boolean) = if (matches) confirmed else null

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
    confirmed: (PairedRole) -> PairedPeer = ::peerFor,
    began: MutableList<Triple<PairedRole, UInt, PairingSettings?>> = mutableListOf(),
    holds: (ULong, VaultConfigData, List<ByteArray>) -> Boolean = { _, _, _ -> true },
    checked: MutableList<Pair<ULong, VaultConfigData>> = mutableListOf(),
  ) = PairingFlow(
    begin = { role, account, _, settings ->
      began.add(Triple(role, account, settings))
      FakePairing(role, fail, confirmed(role)).also(made::add)
    },
    store = store,
    plan = { _, _ -> planned },
    signPlan = { _, salt -> listOf("vgp1:1/1:SIGNED" + salt.size) },
    holds = { chain, config, snapshot -> checked += chain to config; holds(chain, config, snapshot) },
    ownerOf = { MAIN },
  )

  private val reads = listOf(ByteArray(1))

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
    val full = (1..PairedRecord.MAX_VAULTS).fold(PairedRecord(peerFor(PairedRole.Guardian), emptyList())) { record, id ->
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
    assertEquals(listOf(next.key), store.record.provisional)
  }

  @Test
  fun `a checked vault keeps its pin when the next attempt starts`() {
    val store = MemoryStore(PairedRecord(peerFor(PairedRole.Main), emptyList()))
    val flow = flow(store)
    flow.pinOwn(plan())
    flow.verified(84532uL, plan().safe, reads)
    val next = plan().pin().copy(safe = "0x" + "12".repeat(20))
    flow.pinOwn(PlannedVault(84532uL, MAIN, GUARDIAN, 86_400u, 604_800u, next.safe, next.delay, next.canceller))
    assertEquals(listOf(plan().pin(), next), store.record.vaults)
    assertEquals(listOf(next.key), store.record.provisional)
  }

  @Test
  fun `a verified vault is promoted and its plan salt is spent`() {
    val store = MemoryStore(PairedRecord(peerFor(PairedRole.Main), emptyList()))
    val flow = flow(store)
    flow.pinOwn(plan())
    flow.verified(84532uL, plan().safe.lowercase(), reads)
    assertEquals(emptyList<String>(), store.record.provisional)
    assertEquals("", store.record.peer?.planSalt)
    assertEquals(listOf(plan().pin()), store.record.vaults)
  }

  @Test
  fun `verifying a vault that was never pinned is refused and changes nothing`() {
    val store = MemoryStore(PairedRecord(peerFor(PairedRole.Main), emptyList()))
    val before = store.record
    assertEquals(PairFailureCode.PlanMismatch, assertThrows(PairFailure::class.java) { flow(store).verified(84532uL, plan().safe, reads) }.code)
    assertEquals(before, store.record)
  }

  @Test
  fun `a vault is promoted only when the core accepts the reads as the pinned vault`() {
    val store = MemoryStore(PairedRecord(peerFor(PairedRole.Main), emptyList()))
    val checked = mutableListOf<Pair<ULong, VaultConfigData>>()
    flow(store, holds = { _, _, _ -> false }, checked = checked).apply {
      pinOwn(plan())
      assertEquals(PairFailureCode.PlanMismatch, assertThrows(PairFailure::class.java) { verified(84532uL, plan().safe, reads) }.code)
    }
    assertEquals(listOf(plan().pin().key), store.record.provisional)
    assertEquals("00".repeat(32), store.record.peer?.planSalt)
    // What the core is asked is the pin this phone stored and the settings it paired with, never what the app says.
    assertEquals(
      listOf(84532uL to VaultConfigData(plan().safe, plan().delay, plan().canceller, MAIN, GUARDIAN, 86_400u, 604_800u)),
      checked,
    )
  }

  @Test
  fun `a guardian checks the vault against the owner its pin records`() {
    val store = MemoryStore(PairedRecord(peerFor(PairedRole.Guardian), emptyList()))
    val checked = mutableListOf<Pair<ULong, VaultConfigData>>()
    flow(store, checked = checked).apply {
      join(listOf("vgp1:1/1:plan"))
      verified(84532uL, plan().safe, reads)
    }
    assertEquals(MAIN, checked.single().second.owner)
    assertEquals(GUARDIAN, checked.single().second.guardian)
    assertEquals(emptyList<String>(), store.record.provisional)
  }

  @Test
  fun `a later plan does not take the place of a guardian's unchecked pin`() {
    val store = MemoryStore(PairedRecord(peerFor(PairedRole.Guardian), emptyList()))
    var next = 0
    val flow = PairingFlow(
      begin = { role, _, _, _ -> FakePairing(role) },
      store = store,
      plan = { _, _ -> plan().copy(safe = "0x" + "%040x".format(0x1000 + next++)) },
      signPlan = { _, _ -> emptyList() },
    )
    flow.join(listOf("p"))
    flow.join(listOf("p"))
    assertEquals(2, store.record.vaults.size)
    assertEquals(store.record.vaults.map { it.key }, store.record.provisional)
  }

  private val newCanceller = "0x2222222222222222222222222222222222222222"

  private fun afterOf(pin: VaultPin) = pin.copy(guardian = NEW_GUARDIAN, canceller = newCanceller)

  @Test
  fun `a replacement signed here is staged, and the pin changes only once the old guardian signed and the core accepts the reads`() {
    val checked = plan().pin()
    val store = MemoryStore(PairedRecord(peerFor(PairedRole.Main), listOf(checked)).withSuccessor(successorPeer()))
    val seen = mutableListOf<Pair<ULong, VaultConfigData>>()
    val flow = flow(store, checked = seen)
    flow.stageReplacement(afterOf(checked), "7")
    assertEquals(listOf(checked), store.record.vaults)
    store.record = store.record.withCosigned(checked.key)
    flow.replaced(84532uL, checked.safe.lowercase(), reads)
    assertEquals(listOf(afterOf(checked)), store.record.vaults)
    assertNull(store.record.replacement)
    // The reads are held against the staged pin, so the app cannot name another guardian or canceller.
    assertEquals(NEW_GUARDIAN, seen.single().second.guardian)
    assertEquals(newCanceller, seen.single().second.canceller)
  }

  @Test
  fun `an earlier attempt that runs after a retry is the pin that applies`() {
    val checked = plan().pin()
    val store = MemoryStore(PairedRecord(peerFor(PairedRole.Main), listOf(checked)).withSuccessor(successorPeer()))
    // Only the first attempt's canceller is on the chain.
    val flow = flow(store, holds = { _, config, _ -> config.canceller == newCanceller })
    flow.stageReplacement(afterOf(checked), "7")
    store.record = store.record.withCosigned(checked.key)
    flow.stageReplacement(afterOf(checked).copy(canceller = "0x3333333333333333333333333333333333333333"), "7")
    // The retry was not co-signed, but the attempt that ran was.
    assertEquals(false, store.record.cosigned)
    flow.replaced(84532uL, checked.safe.lowercase(), reads)
    assertEquals(listOf(afterOf(checked)), store.record.vaults)
    assertNull(store.record.replacement)
    assertEquals(emptyList<StagedAttempt>(), store.record.superseded)
  }

  @Test
  fun `no staged attempt matching the chain leaves the record alone`() {
    val checked = plan().pin()
    val store = MemoryStore(PairedRecord(peerFor(PairedRole.Main), listOf(checked)).withSuccessor(successorPeer()))
    val flow = flow(store, holds = { _, _, _ -> false })
    flow.stageReplacement(afterOf(checked), "7")
    flow.stageReplacement(afterOf(checked).copy(canceller = "0x3333333333333333333333333333333333333333"), "7")
    val before = store.record
    assertEquals(PairFailureCode.PlanMismatch, assertThrows(PairFailure::class.java) { flow.replaced(84532uL, checked.safe.lowercase(), reads) }.code)
    assertEquals(before, store.record)
  }

  @Test
  fun `the ninth attempt for one step is refused and a later step starts afresh`() {
    val checked = plan().pin()
    val store = MemoryStore(PairedRecord(peerFor(PairedRole.Main), listOf(checked)).withSuccessor(successorPeer()))
    val flow = flow(store)
    for (attempt in 0 until PairedRecord.MAX_ATTEMPTS) {
      flow.stageReplacement(afterOf(checked).copy(canceller = "0x%040x".format(0x5000 + attempt)), "7")
    }
    assertEquals(PairedRecord.MAX_ATTEMPTS - 1, store.record.superseded.size)
    assertEquals(
      PairFailureCode.AttemptsExhausted,
      assertThrows(PairFailure::class.java) { flow.stageReplacement(afterOf(checked), "7") }.code,
    )
    flow.stageReplacement(afterOf(checked), "8")
    assertEquals(emptyList<StagedAttempt>(), store.record.superseded)
    assertEquals("8", store.record.stagedNonce)
  }

  @Test
  fun `the app saying the chain shows a replacement is not enough without the old guardian's signature`() {
    val checked = plan().pin()
    val store = MemoryStore(PairedRecord(peerFor(PairedRole.Main), listOf(checked)).withSuccessor(successorPeer()))
    val flow = flow(store)
    flow.stageReplacement(afterOf(checked), "7")
    val refused = assertThrows(PairFailure::class.java) { flow.replaced(84532uL, checked.safe, reads) }
    assertEquals(PairFailureCode.PlanMismatch, refused.code)
    assertEquals(listOf(checked), store.record.vaults)
    assertEquals(peerFor(PairedRole.Main), store.record.peer)
  }

  @Test
  fun `a replacement the core does not recognise on the chain leaves the old pin`() {
    val checked = plan().pin()
    val store = MemoryStore(PairedRecord(peerFor(PairedRole.Main), listOf(checked)).withSuccessor(successorPeer()))
    val flow = flow(store, holds = { _, _, _ -> false })
    flow.stageReplacement(afterOf(checked), "7")
    store.record = store.record.withCosigned(checked.key)
    val refused = assertThrows(PairFailure::class.java) { flow.replaced(84532uL, checked.safe, reads) }
    assertEquals(PairFailureCode.PlanMismatch, refused.code)
    assertEquals(listOf(checked), store.record.vaults)
    assertEquals(checked.guardian, store.record.peer?.peer)
  }

  @Test
  fun `confirming a replacement again after it was applied is not an error`() {
    val checked = plan().pin()
    val store = MemoryStore(PairedRecord(peerFor(PairedRole.Main), listOf(checked)).withSuccessor(successorPeer()))
    val flow = flow(store)
    flow.stageReplacement(afterOf(checked), "7")
    store.record = store.record.withCosigned(checked.key)
    flow.replaced(84532uL, checked.safe, reads)
    flow.replaced(84532uL, checked.safe, reads)
    assertEquals(listOf(afterOf(checked)), store.record.vaults)
  }

  @Test
  fun `reads of the old vault do not confirm a replacement that was applied`() {
    val checked = plan().pin()
    val store = MemoryStore(PairedRecord(peerFor(PairedRole.Main), listOf(checked)).withSuccessor(successorPeer()))
    val seen = mutableListOf<Pair<ULong, VaultConfigData>>()
    val flow = flow(store, holds = { _, config, _ -> config.guardian == checked.guardian }, checked = seen)
    flow.stageReplacement(afterOf(checked), "7")
    store.record = store.record.withCosigned(checked.key)
    assertThrows(PairFailure::class.java) { flow.replaced(84532uL, checked.safe, reads) }
  }

  @Test
  fun `abandoning drops the unchecked pin and the plan salt but never a checked pin`() {
    val checked = plan().pin().copy(chainId = 1uL)
    val store = MemoryStore(PairedRecord(peerFor(PairedRole.Main), listOf(checked)).withSuccessor(successorPeer()))
    val flow = flow(store)
    flow.pinOwn(plan())
    flow.abandon()
    assertEquals(listOf(checked), store.record.vaults)
    assertEquals(emptyList<String>(), store.record.provisional)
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
    newGuardian: String = NEW_GUARDIAN,
    proposed: VaultRequest.Safe? = null,
  ) = VaultRequest.ReplaceGuardian(
    VaultConfigData(safe, "0x" + "aa".repeat(20), "0x" + "bb".repeat(20), "0x" + "cc".repeat(20), "0x" + "dd".repeat(20), 1u, 1u),
    owners, modules, newGuardian, "7", proposed,
  )

  /** What the guardian is sent: the owner's transaction, which its signer will only sign if the core rebuilds it. */
  private val ownersTx = VaultRequest.Safe("0x" + "11".repeat(20), "0x" + "22".repeat(20), "0", byteArrayOf(1), SafeOperationData.DelegateCall, "7")

  private fun successorPeer() = peerFor(PairedRole.Main).copy(peer = NEW_GUARDIAN, peerLabel = "Pixel 9", transcript = "cd".repeat(32))

  /** A main phone that paired the new guardian first: the old guardian is still the pairing in force. */
  private fun checkedRecord() =
    PairedRecord(peerFor(PairedRole.Main), listOf(plan().pin())).withSuccessor(successorPeer())

  private fun refused(code: PairFailureCode, request: VaultRequest.ReplaceGuardian, record: PairedRecord, chainId: ULong = 84532uL) {
    assertEquals(code, assertThrows(PairFailure::class.java) { PairingRules.replaceable(request, chainId, record) }.code)
  }

  @Test
  fun `a guardian replacement is rebuilt from the stored vault and pairings`() {
    val rebuilt = PairingRules.replaceable(replace(), 84532uL, checkedRecord())
    assertEquals(VaultConfigData(plan().safe, plan().delay, plan().canceller, MAIN, GUARDIAN, 86_400u, 604_800u), rebuilt.config)
    assertEquals(listOf(GUARDIAN, MAIN), rebuilt.owners)
    assertEquals(listOf(plan().canceller, plan().delay), rebuilt.modules)
    assertEquals(NEW_GUARDIAN, rebuilt.newGuardian)
  }

  @Test
  fun `a guardian refuses a replacement without the owner's transaction, and the owner refuses one with it`() {
    refused(PairFailureCode.PlanMismatch, replace(), guardianRecord())
    refused(PairFailureCode.PlanMismatch, replace(proposed = ownersTx), checkedRecord())
  }

  @Test
  fun `the owner's proposed transaction is carried through the rebuild untouched`() {
    val proposed = VaultRequest.Safe(plan().safe, MAIN, "0", byteArrayOf(1, 2), SafeOperationData.DelegateCall, "7")
    val sent = VaultRequest.ReplaceGuardian(replace().config, replace().owners, replace().modules, NEW_GUARDIAN, "7", proposed)
    assertSame(proposed, PairingRules.replaceable(sent, 84532uL, guardianRecord()).proposed)
  }

  @Test
  fun `the old owner set comes from the recorded guardian even after the new one paired first`() {
    val record = checkedRecord()
    assertEquals(GUARDIAN, record.peer?.peer)
    refused(PairFailureCode.PlanMismatch, replace(owners = listOf(NEW_GUARDIAN, MAIN)), record)
    refused(PairFailureCode.PlanMismatch, replace(owners = listOf(GUARDIAN, NEW_GUARDIAN)), record)
  }

  @Test
  fun `a replacement names only the guardian that paired for it`() {
    refused(PairFailureCode.PlanMismatch, replace(newGuardian = "0x3333333333333333333333333333333333333333"), checkedRecord())
    refused(PairFailureCode.PlanMismatch, replace(newGuardian = GUARDIAN), checkedRecord())
    refused(PairFailureCode.PlanMismatch, replace(newGuardian = MAIN.uppercase().replace("0X", "0x")), checkedRecord())
  }

  @Test
  fun `a replacement before the new guardian paired is not available`() {
    refused(PairFailureCode.NotAvailable, replace(), PairedRecord(peerFor(PairedRole.Main), listOf(plan().pin())))
  }

  @Test
  fun `a pairing for another account or other settings is not one to replace with`() {
    val record = PairedRecord(peerFor(PairedRole.Main), listOf(plan().pin()))
    refused(PairFailureCode.PlanMismatch, replace(), record.withSuccessor(successorPeer().copy(account = 1u)))
    refused(PairFailureCode.PlanMismatch, replace(), record.withSuccessor(successorPeer().copy(own = "0x" + "44".repeat(20))))
    refused(PairFailureCode.PlanMismatch, replace(), record.withSuccessor(successorPeer().copy(cooldownSecs = 172_800u)))
    refused(PairFailureCode.PlanMismatch, replace(), record.withSuccessor(successorPeer().copy(role = PairedRole.Guardian)))
  }

  @Test
  fun `a pin that does not record the guardian in force is not one to replace`() {
    val unrecorded = PairedRecord(peerFor(PairedRole.Main), listOf(plan().pin().copy(guardian = VaultPin.NO_GUARDIAN))).withSuccessor(successorPeer())
    refused(PairFailureCode.PlanMismatch, replace(), unrecorded)
    val other = PairedRecord(peerFor(PairedRole.Main), listOf(plan().pin().copy(guardian = "0x" + "55".repeat(20)))).withSuccessor(successorPeer())
    refused(PairFailureCode.PlanMismatch, replace(owners = listOf("0x" + "55".repeat(20), MAIN)), other)
  }

  @Test
  fun `a replacement cannot name a vault that is not pinned`() {
    refused(PairFailureCode.PlanMismatch, replace(safe = "0x" + "99".repeat(20)), checkedRecord())
  }

  @Test
  fun `a replacement with other owners or modules than the stored ones is refused`() {
    val stranger = "0x1111111111111111111111111111111111111111"
    for (request in listOf(
      replace(owners = listOf(stranger, MAIN)),
      replace(owners = listOf(MAIN)),
      replace(owners = listOf(MAIN, MAIN)),
      replace(owners = listOf(GUARDIAN, MAIN, stranger)),
      replace(modules = listOf(plan().delay, stranger)),
    )) {
      refused(PairFailureCode.PlanMismatch, request, checkedRecord())
    }
  }

  @Test
  fun `a vault whose pin was never checked is not one to replace a guardian in`() {
    val record = checkedRecord().withProvisional(plan().pin().copy(safe = "0x" + "99".repeat(20)))
    refused(PairFailureCode.PlanMismatch, replace(safe = "0x" + "99".repeat(20)), record)
  }

  @Test
  fun `a replacement needs a paired phone on the paired network`() {
    refused(PairFailureCode.NotAvailable, replace(), checkedRecord(), chainId = 1uL)
    refused(PairFailureCode.NotAvailable, replace(), PairedRecord.empty)
  }

  private fun guardianRecord() = PairedRecord(peerFor(PairedRole.Guardian), listOf(plan().pin()))

  @Test
  fun `the guardian being replaced rebuilds the same request from its own pin and pairing`() {
    val rebuilt = PairingRules.replaceable(replace(proposed = ownersTx), 84532uL, guardianRecord())
    assertEquals(VaultConfigData(plan().safe, plan().delay, plan().canceller, MAIN, GUARDIAN, 86_400u, 604_800u), rebuilt.config)
    assertEquals(listOf(GUARDIAN, MAIN), rebuilt.owners)
    assertEquals(NEW_GUARDIAN, rebuilt.newGuardian)
  }

  @Test
  fun `a guardian will not approve a replacement that keeps itself or names the owner`() {
    refused(PairFailureCode.PlanMismatch, replace(newGuardian = GUARDIAN, proposed = ownersTx), guardianRecord())
    refused(PairFailureCode.PlanMismatch, replace(newGuardian = MAIN, proposed = ownersTx), guardianRecord())
    refused(PairFailureCode.PlanMismatch, replace(newGuardian = VaultPin.NO_GUARDIAN, proposed = ownersTx), guardianRecord())
  }

  @Test
  fun `a guardian that is not the recorded one for the vault refuses to replace it`() {
    val someoneElse = PairedRecord(peerFor(PairedRole.Guardian), listOf(plan().pin().copy(guardian = "0x" + "55".repeat(20))))
    refused(PairFailureCode.PlanMismatch, replace(), someoneElse)
    refused(PairFailureCode.PlanMismatch, replace(owners = listOf(NEW_GUARDIAN, MAIN), proposed = ownersTx), guardianRecord())
    refused(PairFailureCode.PlanMismatch, replace(safe = "0x" + "99".repeat(20), proposed = ownersTx), guardianRecord())
  }

  @Test
  fun `a replacement pairing is kept beside the pairing in force`() {
    val store = MemoryStore(PairedRecord(peerFor(PairedRole.Main), listOf(plan().pin())))
    val began = mutableListOf<Triple<PairedRole, UInt, PairingSettings?>>()
    val flow = flow(store, confirmed = { successorPeer() }, began = began)
    flow.beginReplacement("iPhone 15")
    runBlocking { flow.compare { true } }
    assertEquals(listOf(Triple(PairedRole.Main, 0u, settings)), began)
    assertEquals(GUARDIAN, store.record.peer?.peer)
    assertEquals(successorPeer(), store.record.successor)
  }

  @Test
  fun `a replacement pairing takes its account and settings from the pairing in force`() {
    val store = MemoryStore(PairedRecord(peerFor(PairedRole.Main).copy(account = 3u, cooldownSecs = 172_800u), listOf(plan().pin())))
    val began = mutableListOf<Triple<PairedRole, UInt, PairingSettings?>>()
    flow(store, began = began).beginReplacement("iPhone 15")
    assertEquals(listOf(Triple(PairedRole.Main, 3u, PairingSettings(84532uL, 172_800u, 604_800u))), began)
  }

  @Test
  fun `a replacement pairing is refused without a main pairing and a checked vault`() {
    for (record in listOf(
      PairedRecord.empty,
      PairedRecord(peerFor(PairedRole.Guardian), listOf(plan().pin())),
      PairedRecord(peerFor(PairedRole.Main), emptyList()),
      PairedRecord(peerFor(PairedRole.Main), emptyList()).withProvisional(plan().pin()),
    )) {
      val flow = flow(MemoryStore(record))
      assertEquals(PairFailureCode.NotAvailable, assertThrows(PairFailure::class.java) { flow.beginReplacement("iPhone 15") }.code)
    }
  }

  @Test
  fun `pairing again with the guardian already in force is not a replacement`() {
    val store = MemoryStore(PairedRecord(peerFor(PairedRole.Main), listOf(plan().pin())))
    val flow = flow(store)
    flow.beginReplacement("iPhone 15")
    val refused = assertThrows(PairFailure::class.java) { runBlocking { flow.compare { true } } }
    assertEquals(PairFailureCode.SameKey, refused.code)
    assertNull(store.record.successor)
  }

  @Test
  fun `a replacement pairing whose codes differ stores nothing`() {
    val store = MemoryStore(PairedRecord(peerFor(PairedRole.Main), listOf(plan().pin())))
    val flow = flow(store, confirmed = { successorPeer() })
    flow.beginReplacement("iPhone 15")
    assertNull(runBlocking { flow.compare { false } })
    assertNull(store.record.successor)
  }

  @Test
  fun `a plain pairing after a cancelled replacement pairing is a plain pairing`() {
    val store = MemoryStore(PairedRecord(peerFor(PairedRole.Main), listOf(plan().pin())))
    val flow = flow(store)
    flow.beginReplacement("iPhone 15")
    flow.cancel()
    flow.begin(PairedRole.Main, 0u, "iPhone 15", settings)
    runBlocking { flow.compare { true } }
    assertEquals(GUARDIAN, store.record.peer?.peer)
    assertNull(store.record.successor)
  }

  @Test
  fun `a pairing with someone else is refused while a checked vault depends on the one in force`() {
    for (role in PairedRole.entries) {
      val record = PairedRecord(peerFor(role), listOf(plan().pin()))
      val store = MemoryStore(record)
      val flow = flow(store, confirmed = { peerFor(it).copy(peer = "0x" + "77".repeat(20), peerPubkey = "03" + "33".repeat(32)) })
      flow.begin(role, 0u, "Other phone", if (role == PairedRole.Main) settings else null)
      val refused = assertThrows(PairFailure::class.java) { runBlocking { flow.compare { true } } }
      assertEquals(PairFailureCode.NotAvailable, refused.code)
      assertEquals(record, store.record)
    }
  }

  @Test
  fun `pairing again with the same phone is fine, and so is a first pairing change before any vault is checked`() {
    val checked = MemoryStore(PairedRecord(peerFor(PairedRole.Guardian), listOf(plan().pin())))
    val again = peerFor(PairedRole.Guardian).copy(peerPubkey = "03" + "44".repeat(32), transcript = "ef".repeat(32))
    flow(checked, confirmed = { again }).apply {
      begin(PairedRole.Guardian, 0u, "Pixel 8", null)
      runBlocking { compare { true } }
    }
    assertEquals(again, checked.record.peer)
    assertEquals(listOf(plan().pin()), checked.record.vaults)

    val none = MemoryStore(PairedRecord(peerFor(PairedRole.Main), emptyList()).withProvisional(plan().pin()))
    flow(none, confirmed = { successorPeer() }).apply {
      begin(PairedRole.Main, 0u, "iPhone 15", settings)
      runBlocking { compare { true } }
    }
    assertEquals(NEW_GUARDIAN, none.record.peer?.peer)
  }

  @Test
  fun `the guardian that was replaced keeps the vault naming the new guardian, and the main phone takes the new pairing`() {
    val guardian = MemoryStore(guardianRecord())
    val guardianFlow = flow(guardian)
    guardianFlow.stageReplacement(afterOf(plan().pin()), "7")
    guardianFlow.replaced(84532uL, plan().safe, reads)
    assertEquals(listOf(afterOf(plan().pin())), guardian.record.vaults)
    assertNull(guardian.record.replacement)

    val main = MemoryStore(checkedRecord())
    val mainFlow = flow(main)
    mainFlow.stageReplacement(afterOf(plan().pin()), "7")
    main.record = main.record.withCosigned(plan().pin().key)
    mainFlow.replaced(84532uL, plan().safe, reads)
    assertEquals(NEW_GUARDIAN, main.record.peer?.peer)
    assertNull(main.record.successor)
  }

  @Test
  fun `a guardian claimed to be replaced without having signed a replacement keeps its pin`() {
    val guardian = MemoryStore(guardianRecord())
    val refused = assertThrows(PairFailure::class.java) { flow(guardian).replaced(84532uL, plan().safe, reads) }
    assertEquals(PairFailureCode.PlanMismatch, refused.code)
    assertEquals(listOf(plan().pin()), guardian.record.vaults)
  }

  private fun moved(record: PairedRecord, signed: MutableList<VaultPin> = mutableListOf()): PairingFlow =
    PairingFlow(
      begin = { role, _, _, _ -> FakePairing(role) },
      store = MemoryStore(record),
      plan = { _, _ -> plan() },
      signPlan = { _, _ -> emptyList() },
      signMove = { _, pin ->
        signed += pin
        listOf("vgp1:1/1:MOVED")
      },
    )

  private fun afterReplacement() = PairedRecord(
    peerFor(PairedRole.Main).copy(peer = NEW_GUARDIAN, peerLabel = "Pixel 9"),
    listOf(plan().pin().copy(guardian = NEW_GUARDIAN)),
  )

  @Test
  fun `the vault is handed to the guardian the pin and the pairing both name`() {
    val signed = mutableListOf<VaultPin>()
    assertEquals(listOf("vgp1:1/1:MOVED"), moved(afterReplacement(), signed).moveFrame(84532uL, plan().safe.lowercase()))
    assertEquals(listOf(plan().pin().copy(guardian = NEW_GUARDIAN)), signed)
  }

  @Test
  fun `a vault is not handed over while its pin still names another guardian`() {
    val signed = mutableListOf<VaultPin>()
    val before = PairedRecord(peerFor(PairedRole.Main).copy(peer = NEW_GUARDIAN), listOf(plan().pin()))
    assertEquals(PairFailureCode.PlanMismatch, assertThrows(PairFailure::class.java) { moved(before, signed).moveFrame(84532uL, plan().safe) }.code)
    assertEquals(emptyList<VaultPin>(), signed)
  }

  @Test
  fun `only the main phone hands over a vault it has checked, on its own network`() {
    val guardian = PairedRecord(peerFor(PairedRole.Guardian), listOf(plan().pin()))
    val unchecked = afterReplacement().copy(provisional = listOf(plan().pin().key))
    for ((record, chain, safe) in listOf(
      Triple(guardian, 84532uL, plan().safe),
      Triple(afterReplacement(), 1uL, plan().safe),
      Triple(afterReplacement(), 84532uL, "0x" + "99".repeat(20)),
      Triple(unchecked, 84532uL, plan().safe),
      Triple(PairedRecord.empty, 84532uL, plan().safe),
    )) {
      val signed = mutableListOf<VaultPin>()
      assertThrows(PairFailure::class.java) { moved(record, signed).moveFrame(chain, safe) }
      assertEquals(emptyList<VaultPin>(), signed)
    }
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

  private suspend fun recover(
    store: MemoryStore,
    guardian: String = GUARDIAN,
    holds: Boolean = true,
    answer: Boolean = true,
    asked: MutableList<String> = mutableListOf(),
  ): VaultPin? =
    flow(store, holds = { _, _, _ -> holds }).recovered(
      84532uL, 0u, plan().safe, plan().delay, plan().canceller, guardian, 86_400u, reads,
    ) { address ->
      asked += address
      answer
    }

  @Test
  fun `a recovered vault is pinned natively once the user vouches for its guardian`() {
    val store = MemoryStore()
    val asked = mutableListOf<String>()
    val pin = runBlocking { recover(store, asked = asked) }
    assertEquals(plan().pin(), pin)
    assertEquals(listOf(plan().pin()), store.record.vaults)
    assertEquals(emptyList<String>(), store.record.provisional)
    assertEquals(listOf(GUARDIAN), asked)
  }

  @Test
  fun `a recovered vault is checked against the owner this phone derives, not one the app names`() {
    val checked = mutableListOf<Pair<ULong, VaultConfigData>>()
    val store = MemoryStore()
    runBlocking {
      flow(store, checked = checked).recovered(84532uL, 0u, plan().safe, plan().delay, plan().canceller, GUARDIAN, 86_400u, reads) { true }
    }
    assertEquals(VaultConfigData(plan().safe, plan().delay, plan().canceller, MAIN, GUARDIAN, 86_400u, 604_800u), checked.single().second)
  }

  @Test
  fun `a recovered vault the user does not vouch for is not pinned`() {
    val store = MemoryStore()
    assertNull(runBlocking { recover(store, answer = false) })
    assertEquals(PairedRecord.empty, store.record)
  }

  @Test
  fun `a recovered vault the core does not accept is refused before the user is asked`() {
    val store = MemoryStore()
    val asked = mutableListOf<String>()
    val refused = assertThrows(PairFailure::class.java) { runBlocking { recover(store, holds = false, asked = asked) } }
    assertEquals(PairFailureCode.PlanMismatch, refused.code)
    assertEquals(emptyList<String>(), asked)
    assertEquals(PairedRecord.empty, store.record)
  }

  @Test
  fun `a recovered vault with the guardian this phone is paired with needs no question`() {
    val store = MemoryStore(PairedRecord(peerFor(PairedRole.Main), emptyList()))
    val asked = mutableListOf<String>()
    assertEquals(plan().pin(), runBlocking { recover(store, asked = asked) })
    assertEquals(emptyList<String>(), asked)
  }

  @Test
  fun `a recovered vault is not taken by a guardian install`() {
    val store = MemoryStore(PairedRecord(peerFor(PairedRole.Guardian), emptyList()))
    val refused = assertThrows(PairFailure::class.java) { runBlocking { recover(store) } }
    assertEquals(PairFailureCode.NotAvailable, refused.code)
  }

  @Test
  fun `a vault that is already pinned with another guardian is not overwritten by a recovery`() {
    val pinned = plan().pin().copy(guardian = "0x" + "55".repeat(20))
    val store = MemoryStore(PairedRecord(null, listOf(pinned)))
    val refused = assertThrows(PairFailure::class.java) { runBlocking { recover(store) } }
    assertEquals(PairFailureCode.PlanMismatch, refused.code)
    assertEquals(listOf(pinned), store.record.vaults)
  }

  private suspend fun recoverGuardian(
    store: MemoryStore,
    owner: String = GUARDIAN,
    holds: Boolean = true,
    answer: Boolean = true,
    asked: MutableList<String> = mutableListOf(),
    checked: MutableList<Pair<ULong, VaultConfigData>> = mutableListOf(),
  ): VaultPin? =
    flow(store, holds = { _, _, _ -> holds }, checked = checked).recoveredAsGuardian(
      84532uL, plan().safe, plan().delay, plan().canceller, owner, 86_400u, reads,
    ) { address ->
      asked += address
      answer
    }

  // In these tests this phone's derived account is MAIN and the chain's other owner is GUARDIAN.
  private val restoredPin = VaultPin(84532uL, plan().safe, plan().delay, plan().canceller, MAIN, GUARDIAN)

  @Test
  fun `a restored guardian pins the vault once the user vouches for the owner`() {
    val store = MemoryStore()
    val asked = mutableListOf<String>()
    val checked = mutableListOf<Pair<ULong, VaultConfigData>>()
    assertEquals(restoredPin, runBlocking { recoverGuardian(store, asked = asked, checked = checked) })
    assertEquals(listOf(restoredPin), store.record.vaults)
    assertEquals(emptyList<String>(), store.record.provisional)
    assertEquals(listOf(GUARDIAN), asked)
    assertEquals(VaultConfigData(plan().safe, plan().delay, plan().canceller, GUARDIAN, MAIN, 86_400u, 604_800u), checked.single().second)
  }

  @Test
  fun `a restored guardian holds a pairing that no signature can be checked against`() {
    val store = MemoryStore()
    runBlocking { recoverGuardian(store) }
    val peer = store.record.peer
    assertEquals(PairedRole.Guardian, peer?.role)
    assertEquals(MAIN, peer?.own)
    assertEquals(GUARDIAN, peer?.peer)
    assertEquals(86_400u, peer?.cooldownSecs)
    assertEquals(604_800u, peer?.expirationSecs)
    assertEquals(PairedPeer.RESTORED_PUBKEY, peer?.peerPubkey)
    assertEquals(PairedPeer.RESTORED_TRANSCRIPT, peer?.transcript)
  }

  @Test
  fun `a restored guardian is not pinned when the user does not vouch`() {
    val store = MemoryStore()
    assertNull(runBlocking { recoverGuardian(store, answer = false) })
    assertEquals(PairedRecord.empty, store.record)
  }

  @Test
  fun `a restored guardian is refused before the question when the core does not accept the reads`() {
    val store = MemoryStore()
    val asked = mutableListOf<String>()
    val refused = assertThrows(PairFailure::class.java) { runBlocking { recoverGuardian(store, holds = false, asked = asked) } }
    assertEquals(PairFailureCode.PlanMismatch, refused.code)
    assertEquals(emptyList<String>(), asked)
    assertEquals(PairedRecord.empty, store.record)
  }

  @Test
  fun `a restored guardian refuses an owner that is this phone itself`() {
    val refused = assertThrows(PairFailure::class.java) { runBlocking { recoverGuardian(MemoryStore(), owner = MAIN) } }
    assertEquals(PairFailureCode.PlanMismatch, refused.code)
  }

  @Test
  fun `a main phone does not take a restored guardian role`() {
    val store = MemoryStore(PairedRecord(peerFor(PairedRole.Main), emptyList()))
    val refused = assertThrows(PairFailure::class.java) { runBlocking { recoverGuardian(store) } }
    assertEquals(PairFailureCode.NotAvailable, refused.code)
  }

  @Test
  fun `a restored guardian keeps the pairing it already has and asks nothing for a vault it knows`() {
    val paired = peerFor(PairedRole.Guardian).copy(own = MAIN, peer = GUARDIAN)
    val store = MemoryStore(PairedRecord(paired, listOf(restoredPin)))
    val asked = mutableListOf<String>()
    assertEquals(restoredPin, runBlocking { recoverGuardian(store, asked = asked) })
    assertEquals(emptyList<String>(), asked)
    assertEquals(paired, store.record.peer)
  }

  @Test
  fun `a restored guardian does not replace the pairing it holds with another main phone`() {
    val paired = peerFor(PairedRole.Guardian).copy(own = MAIN, peer = NEW_GUARDIAN)
    val store = MemoryStore(PairedRecord(paired, emptyList()))
    val refused = assertThrows(PairFailure::class.java) { runBlocking { recoverGuardian(store) } }
    assertEquals(PairFailureCode.PlanMismatch, refused.code)
    assertEquals(paired, store.record.peer)
  }

  private suspend fun forget(
    store: MemoryStore,
    confirmed: Boolean = true,
    authorized: Boolean = true,
    steps: MutableList<String> = mutableListOf(),
    asked: MutableList<Boolean> = mutableListOf(),
  ): Boolean =
    flow(store).forgotten(
      84532uL,
      plan().safe,
      confirm = { stillGuarding -> asked += stillGuarding; steps += "confirm"; confirmed },
      authorize = { steps += "authorize"; authorized },
    )

  private fun guarding() = PairedRecord(peerFor(PairedRole.Guardian), listOf(plan().pin()))

  @Test
  fun `forgetting a vault this phone still guards needs the dialog and then the PIN`() {
    val store = MemoryStore(guarding())
    val steps = mutableListOf<String>()
    assertTrue(runBlocking { forget(store, steps = steps) })
    assertEquals(listOf("confirm", "authorize"), steps)
    assertEquals(emptyList<VaultPin>(), store.record.vaults)
    assertEquals(PairedRole.Guardian, store.record.peer?.role)
  }

  @Test
  fun `a vault is kept when the dialog is declined or the PIN fails`() {
    for ((confirmed, authorized) in listOf(false to true, true to false)) {
      val store = MemoryStore(guarding())
      assertFalse(runBlocking { forget(store, confirmed, authorized) })
      assertEquals(guarding(), store.record)
    }
  }

  @Test
  fun `the PIN is not asked when the dialog is declined`() {
    val steps = mutableListOf<String>()
    runBlocking { forget(MemoryStore(guarding()), confirmed = false, steps = steps) }
    assertEquals(listOf("confirm"), steps)
  }

  @Test
  fun `a vault handed to a new guardian is forgotten without the PIN`() {
    val handed = plan().pin().copy(guardian = NEW_GUARDIAN)
    val store = MemoryStore(PairedRecord(peerFor(PairedRole.Guardian), listOf(handed)))
    val steps = mutableListOf<String>()
    assertTrue(runBlocking { forget(store, steps = steps) })
    assertEquals(listOf("confirm"), steps)
    assertEquals(emptyList<VaultPin>(), store.record.vaults)
  }

  @Test
  fun `the dialog is told whether this phone still guards the vault`() {
    val stillGuarding = mutableListOf<Boolean>()
    runBlocking { forget(MemoryStore(guarding()), asked = stillGuarding) }
    val handed = plan().pin().copy(guardian = NEW_GUARDIAN)
    runBlocking { forget(MemoryStore(PairedRecord(peerFor(PairedRole.Guardian), listOf(handed))), asked = stillGuarding) }
    assertEquals(listOf(true, false), stillGuarding)
  }

  @Test
  fun `forgetting clears the unchecked mark and a staged replacement of that vault`() {
    val pin = plan().pin()
    val store = MemoryStore(PairedRecord(peerFor(PairedRole.Guardian), listOf(pin), provisional = listOf(pin.key), replacement = pin.copy(guardian = NEW_GUARDIAN)))
    assertTrue(runBlocking { forget(store) })
    assertEquals(emptyList<String>(), store.record.provisional)
    assertNull(store.record.replacement)
  }

  @Test
  fun `a vault this phone does not recognise cannot be forgotten`() {
    val store = MemoryStore(PairedRecord(peerFor(PairedRole.Guardian), emptyList()))
    val refused = assertThrows(PairFailure::class.java) { runBlocking { forget(store) } }
    assertEquals(PairFailureCode.NotAvailable, refused.code)
  }
}
