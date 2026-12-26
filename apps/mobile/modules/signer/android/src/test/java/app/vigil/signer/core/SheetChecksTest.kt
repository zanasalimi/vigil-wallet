package app.vigil.signer.core

import app.vigil.signer.logic.OutcomeKind
import app.vigil.signer.ui.Copy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SheetChecksTest {
  private val transaction = TransactionView(
    to = "0x1111111111111111111111111111111111111111",
    value = SheetAmount("0.05 ETH", readable = true),
    transfer = null,
    nonce = 41UL,
    gasLimit = 21_000UL,
    feeCap = SheetAmount("0.0000052 ETH", readable = true),
    l1FeeEstimate = null,
    dataHex = "",
  )

  private fun model(
    kind: RequestKind = RequestKind.Transaction,
    requester: String? = "app.example.org",
    simulation: SimulationView = SimulationView.Success(emptyList(), emptyList()),
    tx: TransactionView? = transaction,
    lines: List<SheetLine> = emptyList(),
    reasons: List<String> = emptyList(),
    intent: String? = null,
    intentResult: IntentComparison? = null,
  ) = SheetModel(
    kind = kind,
    requester = requester,
    from = "0x3333333333333333333333333333333333333333",
    chainId = 8453UL,
    chainName = "Base",
    lines = lines,
    reasons = reasons,
    simulation = simulation,
    transaction = tx,
    message = null,
    verdictExpiresAt = null,
    intent = intent,
    intentResult = intentResult,
  )

  private fun marks(sheet: SheetModel, outcome: OutcomeKind, overlay: Boolean = false) =
    SheetChecks.checks(sheet, outcome, overlay, deviceWarning = false).map { it.mark }

  @Test
  fun `a clean safe transaction passes every check`() {
    assertEquals(listOf(CheckMark.Pass, CheckMark.Pass), marks(model(), OutcomeKind.Safe))
    assertEquals(Copy.FINDINGS_NONE, SheetChecks.checks(model(), OutcomeKind.Safe, false, false).last().value)
  }

  @Test
  fun `a caution outcome never shows only passes`() {
    for (outcome in listOf(OutcomeKind.Caution, OutcomeKind.Guarded, OutcomeKind.Blocked)) {
      assertTrue("$outcome", CheckMark.Pass != marks(model(), outcome).last())
    }
  }

  @Test
  fun `every pinned warning is counted in the findings`() {
    val sheet = model(reasons = listOf("Calls a function Vigil does not recognise", "First time on this contract"))
    val findings = SheetChecks.checks(sheet, OutcomeKind.Caution, false, false).last()
    assertEquals(CheckMark.Warn, findings.mark)
    assertEquals(Copy.findingsSome(2), findings.value)
  }

  @Test
  fun `a red line or a blocked outcome fails the findings`() {
    val red = model(lines = listOf(SheetLine(LineSeverity.Red, "raw_eth_sign", "Looks like a hash")))
    assertEquals(CheckMark.Fail, marks(red, OutcomeKind.Caution).last())
    assertEquals(CheckMark.Fail, marks(model(reasons = listOf("x")), OutcomeKind.Blocked).last())
  }

  @Test
  fun `something drawn over the sheet fails the findings even on a safe outcome`() {
    assertEquals(CheckMark.Fail, marks(model(), OutcomeKind.Safe, overlay = true).last())
  }

  @Test
  fun `the simulation line says what the server found`() {
    assertEquals(CheckMark.Fail, marks(model(simulation = SimulationView.Reverted("out of gas")), OutcomeKind.Caution).first())
    assertEquals(CheckMark.Warn, marks(model(simulation = SimulationView.Failed), OutcomeKind.Caution).first())
    assertEquals(CheckMark.Warn, marks(model(simulation = SimulationView.None), OutcomeKind.Caution).first())
  }

  @Test
  fun `a message has no simulation line`() {
    val message = model(kind = RequestKind.PersonalMessage, simulation = SimulationView.None, tx = null)
    assertFalse(SheetChecks.checks(message, OutcomeKind.Caution, false, false).any { it.title == Copy.CHECK_SIMULATED })
  }

  @Test
  fun `the answer the user gave is its own check`() {
    val matched = model(intent = "Swap USDC for ETH", intentResult = IntentComparison.Matched)
    val line = SheetChecks.checks(matched, OutcomeKind.Safe, false, false)[1]
    assertEquals(CheckMark.Pass, line.mark)
    assertEquals("Swap USDC for ETH", line.value)
    val mismatch = model(intent = "Claim an airdrop", intentResult = IntentComparison.Mismatch)
    assertEquals(CheckMark.Fail, SheetChecks.checks(mismatch, OutcomeKind.Blocked, false, false)[1].mark)
  }

  @Test
  fun `the title follows the request`() {
    assertEquals(Copy.TITLE_TRANSACTION, SheetChecks.title(model()))
    assertEquals(Copy.TITLE_REVIEW, SheetChecks.title(model(requester = null)))
    assertEquals(Copy.TITLE_SIGNATURE, SheetChecks.title(model(kind = RequestKind.TypedData)))
    assertEquals(Copy.TITLE_VAULT, SheetChecks.title(model(kind = RequestKind.SafeTx)))
  }

  @Test
  fun `the status line follows the outcome`() {
    assertEquals(Copy.STATUS_SAFE, SheetChecks.status(OutcomeKind.Safe))
    assertEquals(Copy.STATUS_CAUTION, SheetChecks.status(OutcomeKind.Caution))
    assertEquals(Copy.STATUS_BLOCKED, SheetChecks.status(OutcomeKind.Blocked))
  }

  @Test
  fun `a described pick is a note and never a passing row`() {
    val sheet = model(intent = "Something else: sign a message", intentResult = IntentComparison.Described)
    assertEquals(IntentStatus.Acknowledged, SheetFacts.intentCheck(sheet)?.status)
  }

  @Test
  fun `an acknowledged pick is a note and never a passing row`() {
    val sheet = model(intent = "Let Uniswap use 100 USDC", intentResult = IntentComparison.Acknowledged)
    assertEquals(SheetFacts.intentCheck(sheet)?.status, IntentStatus.Acknowledged)
    val titles = SheetChecks.checks(sheet, OutcomeKind.Safe, overlay = false, deviceWarning = false).map { it.title }
    assertFalse(Copy.INTENT_MATCHES in titles)
  }

  @Test
  fun `a mismatch from a decoy is a failed row`() {
    val sheet = model(intent = "Claim an airdrop", intentResult = IntentComparison.Mismatch)
    val row = SheetChecks.checks(sheet, OutcomeKind.Blocked, overlay = false, deviceWarning = false).first { it.title == Copy.INTENT_MATCHES }
    assertEquals(CheckMark.Fail, row.mark)
  }

  @Test
  fun `an asked question puts What it does in the middle and never the user's own words as a pass`() {
    val does = IntentAnswer.doesCheck(approvalOptions, AnswerCheck.Passed)
    val sheet = model(intent = "Let Uniswap use 100 USDC", intentResult = IntentComparison.Acknowledged)
    val rows = SheetChecks.checks(sheet, OutcomeKind.Safe, overlay = false, deviceWarning = false, does = does)
    assertEquals(listOf(Copy.CHECK_SIMULATED, Copy.CHECK_DOES, Copy.CHECK_FINDINGS), rows.map { it.title })
    assertEquals("Up to 100 USDC", rows[1].value)
  }

  @Test
  fun `not sure turns the middle row amber instead of adding the older unsure row`() {
    val does = IntentAnswer.doesCheck(approvalOptions, AnswerCheck.Unsure)
    val sheet = model(intent = "you weren't sure", intentResult = IntentComparison.Unsure)
    val rows = SheetChecks.checks(sheet, OutcomeKind.Caution, overlay = false, deviceWarning = false, does = does)
    assertEquals(3, rows.size)
    assertEquals(CheckMark.Warn, rows[1].mark)
    assertEquals(Copy.CHECK_DOES_UNSURE, rows[1].value)
  }

  @Test
  fun `the close control follows the outcome a pick leads to`() {
    assertEquals(Copy.REJECT, SheetChecks.closeLabel(OutcomeKind.Safe))
    assertEquals(Copy.REJECT, SheetChecks.closeLabel(OutcomeKind.Caution))
    assertEquals(Copy.CLOSE, SheetChecks.closeLabel(OutcomeKind.Blocked))
    assertEquals("sign-close", SheetChecks.closeTestId(OutcomeKind.Blocked))
    assertEquals("sign-reject", SheetChecks.closeTestId(OutcomeKind.Guarded))
  }
}
