package app.vigil.signer.core

import app.vigil.signer.logic.OutcomeKind
import app.vigil.signer.ui.Copy

enum class CheckMark { Pass, Warn, Fail }

/** One line of the sheet's checks list: what was checked, how it came out and the short answer. */
data class SheetCheck(val title: String, val mark: CheckMark, val value: String)

/**
 * What the sheet's title, checks and status line say, read only from the core's own output. A
 * check can make the sheet look worse than its outcome, never better: the findings line counts
 * every warning the sheet pins, so a Caution or Blocked outcome never shows three passes.
 */
object SheetChecks {
  fun title(model: SheetModel): String =
    when {
      model.vault != null || model.kind in VAULT_KINDS -> Copy.TITLE_VAULT
      model.requester == null -> Copy.TITLE_REVIEW
      model.kind == RequestKind.Transaction -> Copy.TITLE_TRANSACTION
      else -> Copy.TITLE_SIGNATURE
    }

  /** [does] is the middle row of an asked question; it stands in for the older intent row, never beside it. */
  fun checks(model: SheetModel, outcome: OutcomeKind, overlay: Boolean, deviceWarning: Boolean, does: SheetCheck? = null): List<SheetCheck> =
    buildList {
      simulation(model)?.let(::add)
      if (does != null) add(does) else SheetFacts.intentCheck(model)?.let { intent(it)?.let(::add) }
      add(findings(model, outcome, overlay, deviceWarning))
    }

  /** A blocked sheet can only be closed; any other can be rejected. It follows the outcome as a pick changes it. */
  fun closeLabel(outcome: OutcomeKind): String = if (outcome == OutcomeKind.Blocked) Copy.CLOSE else Copy.REJECT

  fun closeTestId(outcome: OutcomeKind): String = if (outcome == OutcomeKind.Blocked) "sign-close" else "sign-reject"

  fun status(outcome: OutcomeKind): String =
    when (outcome) {
      OutcomeKind.Safe -> Copy.STATUS_SAFE
      OutcomeKind.Caution -> Copy.STATUS_CAUTION
      OutcomeKind.Guarded -> Copy.STATUS_GUARDED
      OutcomeKind.Blocked -> Copy.STATUS_BLOCKED
    }

  private fun simulation(model: SheetModel): SheetCheck? =
    when (model.simulation) {
      is SimulationView.Success -> SheetCheck(Copy.CHECK_SIMULATED, CheckMark.Pass, Copy.SIM_SAME)
      is SimulationView.Reverted -> SheetCheck(Copy.CHECK_SIMULATED, CheckMark.Fail, Copy.SIM_REVERTED)
      // A transaction that was never checked is shown as unsure; a message has nothing to run.
      SimulationView.Failed -> SheetCheck(Copy.CHECK_SIMULATED, CheckMark.Warn, Copy.SIM_FAILED)
      SimulationView.None -> model.transaction?.let { SheetCheck(Copy.CHECK_SIMULATED, CheckMark.Warn, Copy.SIM_FAILED) }
    }

  /** An acknowledged pick is a neutral note under the checks, so it has no row that could read as a pass. */
  private fun intent(check: IntentCheck): SheetCheck? =
    when (check.status) {
      IntentStatus.Acknowledged -> null
      IntentStatus.Matches -> SheetCheck(Copy.INTENT_MATCHES, CheckMark.Pass, check.said)
      IntentStatus.Mismatch -> SheetCheck(Copy.INTENT_MATCHES, CheckMark.Fail, Copy.INTENT_MISMATCH)
      IntentStatus.Unsure -> SheetCheck(Copy.INTENT_MATCHES, CheckMark.Warn, Copy.INTENT_UNSURE)
      IntentStatus.Changed -> SheetCheck(Copy.INTENT_MATCHES, CheckMark.Warn, Copy.INTENT_CHANGED)
      IntentStatus.Unavailable -> SheetCheck(Copy.INTENT_MATCHES, CheckMark.Warn, Copy.INTENT_UNAVAILABLE)
    }

  private fun findings(model: SheetModel, outcome: OutcomeKind, overlay: Boolean, deviceWarning: Boolean): SheetCheck {
    val rows = SheetFacts.warnings(model, blocked = outcome == OutcomeKind.Blocked, overlay = overlay, deviceWarning = deviceWarning)
    return when {
      outcome == OutcomeKind.Blocked || rows.any { it.severity == LineSeverity.Red } ->
        SheetCheck(Copy.CHECK_FINDINGS, CheckMark.Fail, Copy.BLOCKED_WORD)
      rows.isNotEmpty() -> SheetCheck(Copy.CHECK_FINDINGS, CheckMark.Warn, Copy.findingsSome(rows.size))
      // An outcome that is not Safe always has a reason, but the line never claims nothing was found when it isn't.
      outcome != OutcomeKind.Safe -> SheetCheck(Copy.CHECK_FINDINGS, CheckMark.Warn, Copy.CHECK_WARNING)
      else -> SheetCheck(Copy.CHECK_FINDINGS, CheckMark.Pass, Copy.FINDINGS_NONE)
    }
  }

  private val VAULT_KINDS = setOf(RequestKind.SafeTx, RequestKind.VaultCreate, RequestKind.ReplaceGuardian)
}
