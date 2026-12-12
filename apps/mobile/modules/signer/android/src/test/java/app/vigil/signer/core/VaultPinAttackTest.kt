package app.vigil.signer.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

private const val OWNER = "0x3c9229289a6125f7fdf1885a77bb12c37a8d3b4a"
private const val GUARDIAN = "0x27b1fdb04752bbc536007a920d24acb045561c26"

private val mainPeer = PairedPeer(
  role = PairedRole.Main,
  own = OWNER,
  peer = GUARDIAN,
  peerLabel = "Guardian",
  chainId = 84532uL,
  cooldownSecs = 86_400u,
  expirationSecs = 604_800u,
  createdAt = 1_765_000_000uL,
  account = 0u,
  peerPubkey = "02" + "11".repeat(32),
  transcript = "ab".repeat(32),
)

private class SaltStore(var record: PairedRecord) : PairedStore {
  override fun read() = record

  override fun write(record: PairedRecord) {
    this.record = record
  }
}

private fun create(salt: ByteArray) = VaultRequest.Create(
  owner = OWNER,
  guardian = GUARDIAN,
  cooldownSecs = 86_400u,
  salt = salt,
  nonce = 0uL,
  maxFeePerGas = "1000000000",
  maxPriorityFeePerGas = "1000000",
)

/**
 * The salt decides the Safe, Delay and canceller addresses. The guardian pins the vault named by the
 * plan frame the main phone signed; if the main phone then signs a creation with another salt, the
 * deployed vault is one the guardian does not recognise, so the guardian cannot cancel a withdrawal
 * from it while the main phone shows it as protected. Native code must hold the salt it signed into
 * the plan and refuse a creation with any other.
 */
class VaultSaltAttackTest {
  @Test
  fun `a creation with a salt other than the one the guardian joined is refused`() {
    val store = SaltStore(PairedRecord(mainPeer, emptyList()))
    val flow = PairingFlow(
      begin = { _, _, _, _ -> throw PairFailure(PairFailureCode.NotAvailable) },
      store = store,
      plan = { _, _ -> throw PairFailure(PairFailureCode.NotAvailable) },
      signPlan = { _, salt -> listOf("vgp1:1/1:" + salt.size) },
    )
    val joined = ByteArray(32) { 0x11 }
    val swapped = ByteArray(32) { 0x22 }
    flow.plan(joined)

    val refused = assertThrows(PairFailure::class.java) {
      PairingRules.creatable(create(swapped), 84532uL, store.read().peer)
    }
    assertEquals(PairFailureCode.PlanMismatch, refused.code)
  }

  @Test
  fun `a creation before any plan was shown to the guardian is refused`() {
    val store = SaltStore(PairedRecord(mainPeer, emptyList()))
    val refused = assertThrows(PairFailure::class.java) {
      PairingRules.creatable(create(ByteArray(32) { 0x33 }), 84532uL, store.read().peer)
    }
    assertEquals(PairFailureCode.PlanMismatch, refused.code)
  }
}

/**
 * Every setup attempt pins a vault on both phones before anything is deployed. A creation that reverts
 * (a front-run of the predicted addresses, a fee spike, a dropped transaction) leaves its pin behind and
 * the app asks for a new salt. The guardian keeps every pin it was given, because any of them may be a
 * vault that did get deployed, but a few abandoned attempts must not lock it out of the next plan either:
 * once the list is full the oldest unchecked pin makes room, and a checked pin never does.
 */
class StalePinAttackTest {
  private fun guardianPeer() = mainPeer.copy(role = PairedRole.Guardian, own = GUARDIAN, peer = OWNER)

  private fun planned(index: Int) = PlannedVault(
    84532uL, OWNER, GUARDIAN, 86_400u, 604_800u,
    "0x" + "%040x".format(0x1000 + index),
    "0x" + "%040x".format(0x2000 + index),
    "0x" + "%040x".format(0x3000 + index),
  )

  @Test
  fun `abandoned setups do not lock the guardian out of the next vault`() {
    val store = SaltStore(PairedRecord(guardianPeer(), emptyList()))
    var next = 0
    val flow = PairingFlow(
      begin = { _, _, _, _ -> throw PairFailure(PairFailureCode.NotAvailable) },
      store = store,
      plan = { _, _ -> planned(next++) },
      signPlan = { _, _ -> emptyList() },
    )
    repeat(PairedRecord.MAX_VAULTS) { flow.join(listOf("vgp1:1/1:plan")) }

    // None of them was ever deployed; the next plan is the one the user is finishing now.
    flow.join(listOf("vgp1:1/1:plan"))
    assertEquals(planned(PairedRecord.MAX_VAULTS).pin(), store.read().vaults.last())
    assertEquals(PairedRecord.MAX_VAULTS, store.read().vaults.size)
  }

  @Test
  fun `a vault that was deployed before the next plan arrived is still one the guardian can cancel for`() {
    val store = SaltStore(PairedRecord(guardianPeer(), emptyList()))
    var next = 0
    val flow = PairingFlow(
      begin = { _, _, _, _ -> throw PairFailure(PairFailureCode.NotAvailable) },
      store = store,
      plan = { _, _ -> planned(next++) },
      signPlan = { _, _ -> emptyList() },
    )
    // The guardian never opened its vault screen between the two plans, so the first was never marked checked.
    flow.join(listOf("vgp1:1/1:plan"))
    flow.join(listOf("vgp1:1/1:plan"))
    assertEquals(listOf(planned(0).pin(), planned(1).pin()), store.read().vaults)
  }

  @Test
  fun `a checked pin is never given up to make room for a plan`() {
    val checked = (0 until PairedRecord.MAX_VAULTS).map { planned(it).pin() }
    val store = SaltStore(checked.fold(PairedRecord(guardianPeer(), emptyList())) { record, pin -> record.withVault(pin) })
    val flow = PairingFlow(
      begin = { _, _, _, _ -> throw PairFailure(PairFailureCode.NotAvailable) },
      store = store,
      plan = { _, _ -> planned(99) },
      signPlan = { _, _ -> emptyList() },
    )
    assertEquals(PairFailureCode.VaultsFull, assertThrows(PairFailure::class.java) { flow.join(listOf("vgp1:1/1:plan")) }.code)
    assertEquals(checked, store.read().vaults)
  }
}
