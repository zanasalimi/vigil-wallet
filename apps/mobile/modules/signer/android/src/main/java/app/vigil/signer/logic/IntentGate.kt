package app.vigil.signer.logic

import app.vigil.signer.core.ChipKind
import app.vigil.signer.core.ChoiceResult
import app.vigil.signer.core.IntentChip

/**
 * Where the "what were you trying to do?" step stands. The sheet is signable only once the core
 * has compared a pick and not blocked it: a pick alone clears nothing, and a blocked pick sends
 * the user back to choose again.
 */
sealed interface IntentState {
  data object Asking : IntentState

  data class Comparing(val chipId: String) : IntentState

  /** The pick was ruled out. The same chips are offered again. */
  data class Repick(val chipId: String, val result: ChoiceResult) : IntentState

  data class Cleared(val chipId: String, val result: ChoiceResult) : IntentState
}

class IntentGate(private val chips: List<IntentChip>) {
  var state: IntentState = IntentState.Asking
    private set

  val signable: Boolean
    get() = state is IntentState.Cleared

  /** The pick the signature must be made with; null until the core has cleared one. */
  val cleared: IntentState.Cleared?
    get() = state as? IntentState.Cleared

  /** True when the core should compare this pick now. An id the core did not offer is ignored. */
  fun pick(chipId: String): Boolean {
    if (chips.none { it.id == chipId }) return false
    if (state != IntentState.Asking && state !is IntentState.Repick) return false
    state = IntentState.Comparing(chipId)
    return true
  }

  fun compared(result: ChoiceResult) {
    val comparing = state as? IntentState.Comparing ?: return
    // A decoy is never cleared, whatever the core returned for it.
    val decoy = chips.firstOrNull { it.id == comparing.chipId }?.kind == ChipKind.Decoy
    state = if (result.blocked || decoy) IntentState.Repick(comparing.chipId, result) else IntentState.Cleared(comparing.chipId, result)
  }

  /** The core could not compare: the user is asked again and nothing is cleared. */
  fun compareFailed() {
    if (state is IntentState.Comparing) state = IntentState.Asking
  }
}
