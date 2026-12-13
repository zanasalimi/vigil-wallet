package app.vigil.signer.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

private const val MAIN = "0x3c9229289a6125f7fdf1885a77bb12c37a8d3b4a"
private const val GUARDIAN = "0x27b1fdb04752bbc536007a920d24acb045561c26"
private const val SAFE = "0x52908400098527886E0F7030069857D2E4169EE7"
private const val OTHER_SAFE = "0x00000000000000000000000000000000000000a1"
private const val CHAIN = 84532uL

private fun peer(role: PairedRole) = PairedPeer(
  role = role,
  own = if (role == PairedRole.Guardian) GUARDIAN else MAIN,
  peer = if (role == PairedRole.Guardian) MAIN else GUARDIAN,
  peerLabel = "Pixel 8",
  chainId = CHAIN,
  cooldownSecs = 86_400u,
  expirationSecs = 604_800u,
  createdAt = 1_765_000_000uL,
  account = 0u,
  peerPubkey = "02" + "11".repeat(32),
  transcript = "ab".repeat(32),
)

private fun pin(safe: String = SAFE, guardian: String = GUARDIAN, chainId: ULong = CHAIN, owner: String = MAIN) =
  VaultPin(chainId, safe, "0x8617E340B3D01FA5F11F306F4090FD50E238070D", "0xde709f2102306220921060314715629080e2fb77", guardian, owner)

private fun tx(safe: String = SAFE) =
  VaultRequest.Safe(safe, "0x70997970C51812dc3A010C7d01b50e0d17dc79C8", "1", ByteArray(0), SafeOperationData.Call, "4")

private class Store(var record: PairedRecord) : PairedStore {
  override fun read() = record

  override fun write(record: PairedRecord) {
    this.record = record
  }
}

private class FakeCore : ReleaseCore {
  val calls = mutableListOf<String>()
  var vaultsSeen: List<VaultPin> = emptyList()

  override fun signRelease(peer: PairedPeer, chainId: ULong, tx: VaultRequest.Safe, ownerSignature: ByteArray): List<String> {
    calls += "sign"
    return listOf("vgp1:1/1:REQUEST")
  }

  override fun readRelease(peer: PairedPeer, parts: List<String>, vaults: List<VaultPin>): ReleasedRequest {
    calls += "read"
    vaultsSeen = vaults
    return ReleasedRequest(CHAIN, tx(), ByteArray(32))
  }

  override fun answerRelease(peer: PairedPeer, chainId: ULong, tx: VaultRequest.Safe, signature: ByteArray): List<String> {
    calls += "answer"
    return listOf("vgp1:1/1:ANSWER")
  }

  override fun readAnswer(peer: PairedPeer, chainId: ULong, tx: VaultRequest.Safe, parts: List<String>): ByteArray {
    calls += "accept"
    return ByteArray(65)
  }
}

class ReleaseFlowTest {
  private fun flow(role: PairedRole?, vaults: List<VaultPin> = listOf(pin()), provisional: List<String> = emptyList(), core: FakeCore = FakeCore()) =
    ReleaseFlow(Store(PairedRecord(role?.let(::peer), vaults, provisional = provisional)), core) to core

  private fun failure(block: () -> Unit): PairFailureCode = assertThrows(PairFailure::class.java, block).code

  @Test
  fun `the main phone builds a request for a vault it recognises`() {
    val (flow, core) = flow(PairedRole.Main)
    assertEquals(listOf("vgp1:1/1:REQUEST"), flow.request(CHAIN, tx(), ByteArray(65)))
    assertEquals(listOf("sign"), core.calls)
  }

  @Test
  fun `nothing is built or read without a pairing`() {
    val (flow, core) = flow(null)
    assertEquals(PairFailureCode.NotAvailable, failure { flow.request(CHAIN, tx(), ByteArray(65)) })
    assertEquals(PairFailureCode.NotAvailable, failure { flow.read(listOf("x")) })
    assertEquals(PairFailureCode.NotAvailable, failure { flow.answer(CHAIN, tx(), ByteArray(65)) })
    assertEquals(PairFailureCode.NotAvailable, failure { flow.accept(CHAIN, tx(), listOf("x")) })
    assertEquals(emptyList<String>(), core.calls)
  }

  @Test
  fun `each side takes only its own part`() {
    val (main, mainCore) = flow(PairedRole.Main)
    assertEquals(PairFailureCode.NotAvailable, failure { main.read(listOf("x")) })
    assertEquals(PairFailureCode.NotAvailable, failure { main.answer(CHAIN, tx(), ByteArray(65)) })
    val (guardian, guardianCore) = flow(PairedRole.Guardian)
    assertEquals(PairFailureCode.NotAvailable, failure { guardian.request(CHAIN, tx(), ByteArray(65)) })
    assertEquals(PairFailureCode.NotAvailable, failure { guardian.accept(CHAIN, tx(), listOf("x")) })
    assertEquals(emptyList<String>(), mainCore.calls + guardianCore.calls)
  }

  @Test
  fun `a transaction for a vault this phone does not recognise never reaches the core`() {
    val (main, core) = flow(PairedRole.Main)
    assertEquals(PairFailureCode.PlanMismatch, failure { main.request(CHAIN, tx(OTHER_SAFE), ByteArray(65)) })
    assertEquals(PairFailureCode.PlanMismatch, failure { main.accept(CHAIN, tx(OTHER_SAFE), listOf("x")) })
    // The same Safe address on another network is another vault.
    assertEquals(PairFailureCode.PlanMismatch, failure { main.request(1uL, tx(), ByteArray(65)) })
    val (guardian, guardianCore) = flow(PairedRole.Guardian)
    assertEquals(PairFailureCode.PlanMismatch, failure { guardian.answer(CHAIN, tx(OTHER_SAFE), ByteArray(65)) })
    assertEquals(emptyList<String>(), core.calls + guardianCore.calls)
  }

  @Test
  fun `a vault that has not passed the chain check is not one to release from`() {
    val (main, core) = flow(PairedRole.Main, provisional = listOf(pin().key))
    assertEquals(PairFailureCode.PlanMismatch, failure { main.request(CHAIN, tx(), ByteArray(65)) })
    val (guardian, guardianCore) = flow(PairedRole.Guardian, provisional = listOf(pin().key))
    assertEquals(PairFailureCode.PlanMismatch, failure { guardian.answer(CHAIN, tx(), ByteArray(65)) })
    assertEquals(emptyList<String>(), core.calls + guardianCore.calls)
  }

  @Test
  fun `the guardian answers only for a vault that records this phone as its guardian`() {
    val (guardian, core) = flow(PairedRole.Guardian, vaults = listOf(pin(guardian = "0x0000000000000000000000000000000000000001")))
    assertEquals(PairFailureCode.PlanMismatch, failure { guardian.answer(CHAIN, tx(), ByteArray(65)) })
    assertEquals(emptyList<String>(), core.calls)
  }

  @Test
  fun `a vault of another owner is not released from, on either phone`() {
    val stranger = "0x1111111111111111111111111111111111111111"
    val (guardian, guardianCore) = flow(PairedRole.Guardian, vaults = listOf(pin(owner = stranger)))
    assertEquals(PairFailureCode.PlanMismatch, failure { guardian.answer(CHAIN, tx(), ByteArray(65)) })
    guardian.read(listOf("x"))
    assertEquals(emptyList<VaultPin>(), guardianCore.vaultsSeen)
    val (main, mainCore) = flow(PairedRole.Main, vaults = listOf(pin(owner = stranger)))
    assertEquals(PairFailureCode.PlanMismatch, failure { main.request(CHAIN, tx(), ByteArray(65)) })
    assertEquals(PairFailureCode.PlanMismatch, failure { main.accept(CHAIN, tx(), listOf("x")) })
    assertEquals(emptyList<String>(), mainCore.calls + guardianCore.calls.filter { it != "read" })
  }

  @Test
  fun `the guardian's signature for the vault whose replacement is staged is remembered`() {
    val after = pin(guardian = "0x1111111111111111111111111111111111111111")
    val record = PairedRecord(peer(PairedRole.Main), listOf(pin())).withReplacement(after, "7")
    val store = Store(record)
    val flow = ReleaseFlow(store, FakeCore())
    flow.accept(CHAIN, tx(), listOf("x"))
    assertEquals(true, store.record.cosigned)
    val plain = Store(PairedRecord(peer(PairedRole.Main), listOf(pin())))
    ReleaseFlow(plain, FakeCore()).accept(CHAIN, tx(), listOf("x"))
    assertEquals(false, plain.record.cosigned)
  }

  @Test
  fun `the core is told about the pinned vaults only`() {
    val unchecked = pin(OTHER_SAFE)
    val (guardian, core) = flow(PairedRole.Guardian, vaults = listOf(pin(), unchecked), provisional = listOf(unchecked.key))
    guardian.read(listOf("x"))
    assertEquals(listOf(pin()), core.vaultsSeen)
  }

  @Test
  fun `a request read by a guardian is for the network it paired on`() {
    val core = object : ReleaseCore by FakeCore() {
      override fun readRelease(peer: PairedPeer, parts: List<String>, vaults: List<VaultPin>) =
        ReleasedRequest(1uL, tx(), ByteArray(32))
    }
    val flow = ReleaseFlow(Store(PairedRecord(peer(PairedRole.Guardian), listOf(pin()))), core)
    assertEquals(PairFailureCode.PlanMismatch, failure { flow.read(listOf("x")) })
  }
}
