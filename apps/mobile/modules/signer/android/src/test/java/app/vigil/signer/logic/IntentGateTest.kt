package app.vigil.signer.logic

import app.vigil.signer.core.ChoiceResult
import app.vigil.signer.core.IntentChip
import app.vigil.signer.core.IntentComparison
import app.vigil.signer.core.IntentData
import app.vigil.signer.core.Prepared
import app.vigil.signer.core.RequestKind
import app.vigil.signer.core.SheetModel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class IntentGateTest {
  private val chips = listOf(
    IntentChip("a", "Let Uniswap use 100 USDC"),
    IntentChip("b", "Claim an airdrop"),
    IntentChip("not_sure", "Not sure"),
  )

  private fun result(blocked: Boolean, status: IntentComparison? = null, outcome: OutcomeKind = OutcomeKind.Safe) =
    ChoiceResult(
      intent = IntentData.Derived,
      status = status,
      holdRequired = outcome == OutcomeKind.Caution,
      blocked = blocked,
      prepared = Prepared(
        SheetModel(
          kind = RequestKind.Transaction,
          requester = "app.example.org",
          from = "0x3333333333333333333333333333333333333333",
          chainId = 8453UL,
          chainName = "Base",
          lines = emptyList(),
          reasons = emptyList(),
          simulation = app.vigil.signer.core.SimulationView.None,
          transaction = null,
          message = null,
          verdictExpiresAt = null,
        ),
        outcome,
        ByteArray(32),
        ByteArray(32),
      ),
    )

  @Test
  fun `nothing is signable before a pick`() {
    val gate = IntentGate(chips)
    assertFalse(gate.signable)
    assertNull(gate.cleared)
  }

  @Test
  fun `a pick alone clears nothing until the core has compared it`() {
    val gate = IntentGate(chips)
    assertTrue(gate.pick("a"))
    assertEquals(IntentState.Comparing("a"), gate.state)
    assertFalse(gate.signable)
  }

  @Test
  fun `a pick the core did not offer is ignored`() {
    val gate = IntentGate(chips)
    assertFalse(gate.pick("made-up"))
    assertEquals(IntentState.Asking, gate.state)
  }

  @Test
  fun `a cleared pick makes the sheet signable and cannot be swapped`() {
    val gate = IntentGate(chips)
    gate.pick("a")
    gate.compared(result(blocked = false, status = IntentComparison.Acknowledged))
    assertTrue(gate.signable)
    assertEquals("a", gate.cleared?.chipId)
    assertFalse("a second pick after clearing is refused", gate.pick("b"))
    assertEquals("a", gate.cleared?.chipId)
  }

  @Test
  fun `a blocked pick asks again in the same sheet and signs nothing`() {
    val gate = IntentGate(chips)
    gate.pick("b")
    gate.compared(result(blocked = true, status = IntentComparison.Mismatch, outcome = OutcomeKind.Blocked))
    assertFalse(gate.signable)
    assertTrue(gate.state is IntentState.Repick)
    assertTrue(gate.pick("a"))
    gate.compared(result(blocked = false, status = IntentComparison.Acknowledged))
    assertEquals("a", gate.cleared?.chipId)
  }

  @Test
  fun `a comparison that failed leaves the user asked and nothing cleared`() {
    val gate = IntentGate(chips)
    gate.pick("a")
    gate.compareFailed()
    assertEquals(IntentState.Asking, gate.state)
    assertFalse(gate.signable)
  }

  @Test
  fun `a result that arrives with no pick pending clears nothing`() {
    val gate = IntentGate(chips)
    gate.compared(result(blocked = false))
    assertFalse(gate.signable)
  }

  @Test
  fun `not sure on a value-moving request needs the hold the core asked for`() {
    val gate = IntentGate(chips)
    gate.pick("not_sure")
    gate.compared(result(blocked = false, status = IntentComparison.Unsure, outcome = OutcomeKind.Caution))
    assertTrue(gate.cleared?.result?.holdRequired == true)
  }
}
