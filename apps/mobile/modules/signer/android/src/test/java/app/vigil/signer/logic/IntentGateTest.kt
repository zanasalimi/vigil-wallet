package app.vigil.signer.logic

import app.vigil.signer.core.IntentComparison
import app.vigil.signer.core.airdropChip
import app.vigil.signer.core.approvalOptions
import app.vigil.signer.core.choiceResult
import app.vigil.signer.core.derivedChip
import app.vigil.signer.core.notSureChip
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class IntentGateTest {
  private val chips = approvalOptions.chips
  private val derived = derivedChip.id
  private val airdrop = airdropChip.id

  private fun result(blocked: Boolean, status: IntentComparison? = null, outcome: OutcomeKind = OutcomeKind.Safe) =
    choiceResult(blocked = blocked, status = status, outcome = outcome)

  @Test
  fun `nothing is signable before a pick`() {
    val gate = IntentGate(chips)
    assertFalse(gate.signable)
    assertNull(gate.cleared)
  }

  @Test
  fun `a pick alone clears nothing until the core has compared it`() {
    val gate = IntentGate(chips)
    assertTrue(gate.pick(derived))
    assertEquals(IntentState.Comparing(derived), gate.state)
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
    gate.pick(derived)
    gate.compared(result(blocked = false, status = IntentComparison.Acknowledged))
    assertTrue(gate.signable)
    assertEquals(derived, gate.cleared?.chipId)
    assertFalse("a second pick after clearing is refused", gate.pick(airdrop))
    assertEquals(derived, gate.cleared?.chipId)
  }

  @Test
  fun `a blocked pick asks again in the same sheet and signs nothing`() {
    val gate = IntentGate(chips)
    gate.pick(airdrop)
    gate.compared(result(blocked = true, status = IntentComparison.Mismatch, outcome = OutcomeKind.Blocked))
    assertFalse(gate.signable)
    assertTrue(gate.state is IntentState.Repick)
    assertTrue(gate.pick(derived))
    gate.compared(result(blocked = false, status = IntentComparison.Acknowledged))
    assertEquals(derived, gate.cleared?.chipId)
  }

  @Test
  fun `a comparison that failed leaves the user asked and nothing cleared`() {
    val gate = IntentGate(chips)
    gate.pick(derived)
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
    gate.pick(notSureChip.id)
    gate.compared(result(blocked = false, status = IntentComparison.Unsure, outcome = OutcomeKind.Caution))
    assertTrue(gate.cleared?.result?.holdRequired == true)
  }

  @Test
  fun `a decoy never clears the sheet, even if the core did not block it`() {
    val gate = IntentGate(chips)
    gate.pick(airdrop)
    gate.compared(result(blocked = false, status = IntentComparison.Acknowledged))
    assertFalse(gate.signable)
    assertTrue(gate.state is IntentState.Repick)
  }

  @Test
  fun `a repick goes through the comparison again and only that result clears`() {
    val gate = IntentGate(chips)
    gate.pick(airdrop)
    gate.compared(result(blocked = true, status = IntentComparison.Mismatch, outcome = OutcomeKind.Blocked))
    assertTrue(gate.pick(derived))
    assertFalse("a pick alone clears nothing", gate.signable)
    gate.compared(result(blocked = false, status = IntentComparison.Acknowledged))
    assertTrue(gate.signable)
  }
}
