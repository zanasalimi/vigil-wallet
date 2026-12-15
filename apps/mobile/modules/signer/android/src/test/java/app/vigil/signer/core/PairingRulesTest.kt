package app.vigil.signer.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

private const val OWNER = "0x00000000000000000000000000000000000000a1"
private const val GUARDIAN = "0x00000000000000000000000000000000000000b2"
private const val NEXT = "0x00000000000000000000000000000000000000b3"
private const val SAFE = "0x00000000000000000000000000000000000000c3"
private const val DELAY = "0x00000000000000000000000000000000000000d4"
private const val CANCELLER = "0x00000000000000000000000000000000000000e5"
private const val CHAIN = 11155111UL
private val OWN_ID = ByteArray(32) { 3 }
private val PEER_ID = ByteArray(32) { 5 }
private val SETTINGS = PairingSettings(CHAIN, 86_400u, 604_800u)

private fun pin(guardian: String = GUARDIAN) = VaultPin(VaultRole.Owner, CHAIN, SAFE, DELAY, CANCELLER, guardian, OWNER)

private fun pairing(id: ByteArray, role: VaultRole, own: String, peer: String, settings: PairingSettings = SETTINGS) =
  BookPairing(id, role, PairKeyRef.Account(2u), own, peer, "Other phone", "Sam", settings, 1u, false)

private fun view(
  role: VaultRole = VaultRole.Owner,
  state: PinStatus = PinStatus.Checked,
  guardian: String = GUARDIAN,
  extra: List<BookPairing> = listOf(pairing(PEER_ID, VaultRole.Owner, OWNER, NEXT)),
) = BookView(
  listOf(pairing(OWN_ID, role, OWNER, guardian)) + extra,
  listOf(BookVault(OWN_ID, role, state, pin(guardian), legacyKey = false)),
  emptyList(),
)

private fun request(
  newGuardian: String = NEXT,
  owners: List<String> = listOf(OWNER, GUARDIAN),
  modules: List<String> = listOf(DELAY, CANCELLER),
  proposed: VaultRequest.Safe? = null,
) = VaultRequest.ReplaceGuardian(
  VaultConfigData("0xdead", DELAY, CANCELLER, OWNER, GUARDIAN, 1u, 1u),
  owners, modules, newGuardian, "7", proposed,
)

private val PROPOSED = VaultRequest.Safe(SAFE, DELAY, "0", ByteArray(0), SafeOperationData.DelegateCall, "7")

private fun code(block: () -> Unit) = assertThrows(PairFailure::class.java) { block() }.code

class PairingRulesTest {
  private fun owned(replace: VaultRequest.ReplaceGuardian = request(), view: BookView = view()) =
    PairingRules.replaceable(replace.withSafe(), CHAIN, view)

  private fun VaultRequest.ReplaceGuardian.withSafe() =
    VaultRequest.ReplaceGuardian(config.copy(safe = SAFE), owners, modules, newGuardian, safeNonce, proposed, own)

  @Test
  fun `an owner replacement takes the vault terms from the pin and pairing, never from the request`() {
    val built = owned()
    assertEquals(GUARDIAN, built.config.guardian)
    assertEquals(CANCELLER, built.config.canceller)
    assertEquals(DELAY, built.config.delay)
    assertEquals(86_400u, built.config.cooldownSecs)
    assertEquals(604_800u, built.config.expirationSecs)
    assertEquals(NEXT, built.newGuardian)
    assertNull(built.proposed)
  }

  @Test
  fun `owners and modules keep the order the safe lists them in, spelled as stored`() {
    val built = owned(request(owners = listOf(GUARDIAN.uppercase().replace("0X", "0x"), OWNER), modules = listOf(CANCELLER, DELAY)))
    assertEquals(listOf(GUARDIAN, OWNER), built.owners)
    assertEquals(listOf(CANCELLER, DELAY), built.modules)
  }

  @Test
  fun `a list that is not the stored set is refused`() {
    assertEquals(PairFailureCode.PlanMismatch, code { owned(request(owners = listOf(OWNER, OWNER))) })
    assertEquals(PairFailureCode.PlanMismatch, code { owned(request(owners = listOf(OWNER))) })
    assertEquals(PairFailureCode.PlanMismatch, code { owned(request(modules = listOf(DELAY, NEXT))) })
  }

  @Test
  fun `a vault that is not checked or not in the book is refused`() {
    assertEquals(PairFailureCode.PlanMismatch, code { owned(view = view(state = PinStatus.Provisional)) })
    assertEquals(PairFailureCode.PlanMismatch, code { owned(view = view(state = PinStatus.Inactive("0x1"))) })
    assertEquals(PairFailureCode.PlanMismatch, code { PairingRules.replaceable(request(), CHAIN + 1u, view()) })
  }

  @Test
  fun `a new guardian that is the current guardian, the owner or the zero address is refused`() {
    for (bad in listOf(GUARDIAN, OWNER, VaultPin.NO_GUARDIAN)) {
      assertEquals(PairFailureCode.PlanMismatch, code { owned(request(newGuardian = bad)) })
    }
  }

  @Test
  fun `a vault with no guardian to replace is refused`() {
    assertEquals(PairFailureCode.PlanMismatch, code { owned(view = view(guardian = VaultPin.NO_GUARDIAN)) })
  }

  @Test
  fun `an owner may only name a guardian it paired with for this vault's terms`() {
    assertEquals(PairFailureCode.NotAvailable, code { owned(view = view(extra = emptyList())) })
    val otherTerms = pairing(PEER_ID, VaultRole.Owner, OWNER, NEXT, PairingSettings(CHAIN, 172_800u, 604_800u))
    assertEquals(PairFailureCode.NotAvailable, code { owned(view = view(extra = listOf(otherTerms))) })
    val guardianSide = pairing(PEER_ID, VaultRole.Guardian, OWNER, NEXT)
    assertEquals(PairFailureCode.NotAvailable, code { owned(view = view(extra = listOf(guardianSide))) })
  }

  @Test
  fun `an owner may not bring a transaction to match and a guardian must`() {
    assertEquals(PairFailureCode.PlanMismatch, code { owned(request(proposed = PROPOSED)) })
    val guarded = view(role = VaultRole.Guardian, extra = emptyList())
    assertEquals(PairFailureCode.PlanMismatch, code { owned(view = guarded) })
  }

  @Test
  fun `a guardian replacement keeps the owner's transaction and needs no pairing with the new guardian`() {
    val guarded = view(role = VaultRole.Guardian, extra = emptyList())
    val built = owned(request(proposed = PROPOSED), guarded)
    assertTrue(built.proposed === PROPOSED)
    assertEquals(NEXT, built.newGuardian)
  }

  @Test
  fun `the book's own replacement travels on with the rebuilt request`() {
    val own = OwnReplacement(byteArrayOf(1), PairingRecord(PairedRole.Main, OWNER, NEXT, ByteArray(33), "Other phone", "Sam", SETTINGS, 1u, PEER_ID))
    val withOwn = VaultRequest.ReplaceGuardian(request().config.copy(safe = SAFE), request().owners, request().modules, NEXT, "7", null, own)
    assertTrue(PairingRules.replaceable(withOwn, CHAIN, view()).own === own)
  }
}
