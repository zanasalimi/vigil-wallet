package app.vigil.signer.logic

/** The severity the core assigned, which alone decides how much friction signing gets. */
enum class OutcomeKind(val holdMillis: Long) {
  Safe(HoldGesture.HOLD_MILLIS),
  Caution(HoldGesture.HOLD_MILLIS),

  /** An admin change the core built itself: the PIN confirms it and the hold lasts longer. */
  Guarded(HoldGesture.GUARDED_HOLD_MILLIS),
  Blocked(HoldGesture.HOLD_MILLIS),
}

enum class Gesture { Hold, TwoStepSign, TwoStepConfirm }

sealed interface SheetStep {
  /** The user has not answered what they meant to do yet, so nothing can be signed. */
  data object Intent : SheetStep

  /** No control at all, only Close. */
  data object Blocked : SheetStep

  /** A predicted revert: the sign control stays hidden until the user chooses "Sign anyway". */
  data object RevertGate : SheetStep

  /** The user must tick that it will probably fail and still cost a fee. */
  data class Acknowledge(val ticked: Boolean) : SheetStep

  data class Control(val gesture: Gesture) : SheetStep

  /** The system prompt, or the PIN pad on a device with no screen lock, is open. */
  data object Presence : SheetStep

  data object Signing : SheetStep
}

/**
 * The friction rules for one confirmation sheet, kept out of the views so every outcome and
 * path is tested. Every outcome that can be signed is held, so a stray tap never signs.
 * Screen-reader users get two taps instead of a hold, which cannot be performed with a
 * touch-exploration gesture.
 */
class SheetController(
  private val outcome: OutcomeKind,
  private val reverted: Boolean,
  twoStepInsteadOfHold: Boolean,
  checksPending: Boolean = false,
  private val intentPending: Boolean = false,
) {
  private var twoStepInsteadOfHold = twoStepInsteadOfHold

  var step: SheetStep = initialStep()
    private set

  /** Presence alone never confirms a guarded request; the core rejects it, so the sheet asks for the PIN. */
  val requiresPin: Boolean
    get() = outcome == OutcomeKind.Guarded

  var cancelsInARow: Int = 0
    private set

  /** Another app is drawing over the sheet, so nothing on it can be trusted to be what it seems. */
  var overlayDetected: Boolean = false
    private set

  /** A touch arrived through another window. Signing is refused until a clean touch clears it. */
  fun overlayObscured() {
    overlayDetected = true
  }

  /** A touch on the header arrived with nothing on top. */
  fun overlayCleared() {
    overlayDetected = false
  }

  private var overflows = false
  private var reachedEnd = false

  /**
   * A Caution sheet whose scrolling area is longer than the screen keeps its control inactive
   * until the user has scrolled to the end. A screen reader reads every element in order, so
   * it needs no scrolling to meet the rule.
   */
  val reviewPending: Boolean
    get() = (outcome == OutcomeKind.Caution || outcome == OutcomeKind.Guarded) && overflows && !reachedEnd && !twoStepInsteadOfHold

  fun contentOverflows(value: Boolean) {
    overflows = value
  }

  fun scrolledToEnd() {
    reachedEnd = true
  }

  /** The checks are still being drawn one by one, and the control waits until the last one has landed. */
  var checksPending: Boolean = checksPending
    private set

  fun checksShown() {
    checksPending = false
  }

  private val locked: Boolean
    get() = overlayDetected || reviewPending || checksPending

  /** After three cancelled prompts the sheet explains what signing needs. */
  val showsPresenceHelp: Boolean
    get() = cancelsInARow >= PRESENCE_HELP_AFTER

  private fun initialStep(): SheetStep =
    when {
      outcome == OutcomeKind.Blocked -> SheetStep.Blocked
      intentPending -> SheetStep.Intent
      reverted -> SheetStep.RevertGate
      else -> SheetStep.Control(controlGesture())
    }

  private fun controlGesture(): Gesture = if (twoStepInsteadOfHold) Gesture.TwoStepSign else Gesture.Hold

  /**
   * A screen reader, Switch Access or Voice Access started or stopped while the sheet is open.
   * The hold is swapped for the two-step control, or back, so the setting is never stale.
   */
  fun assistiveTechChanged(active: Boolean) {
    if (twoStepInsteadOfHold == active) return
    twoStepInsteadOfHold = active
    when (step) {
      SheetStep.Control(Gesture.Hold) -> if (active) step = SheetStep.Control(Gesture.TwoStepSign)
      SheetStep.Control(Gesture.TwoStepSign), SheetStep.Control(Gesture.TwoStepConfirm) ->
        if (!active) step = SheetStep.Control(Gesture.Hold)
      else -> Unit
    }
  }

  /**
   * The "Sign" action offered on the hold control. It takes the same two steps as everyone who
   * cannot hold: this arms the control, and a second activation within [ARM_WINDOW_MILLIS] signs.
   */
  fun armFromAction() {
    if (locked) return
    when (step) {
      SheetStep.Control(Gesture.Hold) -> step = SheetStep.Control(Gesture.TwoStepConfirm)
      SheetStep.Control(Gesture.TwoStepSign) -> step = SheetStep.Control(Gesture.TwoStepConfirm)
      else -> Unit
    }
  }

  /** The armed control timed out, so a stray second tap can no longer sign. */
  fun disarm() {
    if (step == SheetStep.Control(Gesture.TwoStepConfirm)) {
      step = SheetStep.Control(Gesture.TwoStepSign)
    }
  }

  fun signAnyway() {
    if (locked) return
    if (step == SheetStep.RevertGate) step = SheetStep.Acknowledge(ticked = false)
  }

  fun acknowledge(ticked: Boolean) {
    if (locked) return
    if (step is SheetStep.Acknowledge) {
      step = if (ticked) SheetStep.Control(controlGesture()) else SheetStep.Acknowledge(false)
    }
  }

  /** A tap on the control, or the first screen-reader step. Returns true when presence is due. */
  fun tap(): Boolean =
    if (locked) false else when ((step as? SheetStep.Control)?.gesture) {
      Gesture.TwoStepConfirm -> requestPresence()
      Gesture.TwoStepSign -> {
        step = SheetStep.Control(Gesture.TwoStepConfirm)
        false
      }
      else -> false
    }

  /** The hold ring filled. Returns true when presence is due. */
  fun holdCompleted(): Boolean =
    if (!locked && (step as? SheetStep.Control)?.gesture == Gesture.Hold) requestPresence() else false

  private fun requestPresence(): Boolean {
    step = SheetStep.Presence
    return true
  }

  fun presenceCancelled() {
    if (step != SheetStep.Presence) return
    cancelsInARow += 1
    step = if (reverted) SheetStep.RevertGate else SheetStep.Control(controlGesture())
  }

  fun presenceConfirmed() {
    if (step == SheetStep.Presence) {
      cancelsInARow = 0
      step = SheetStep.Signing
    }
  }

  /** The prompt was passed but nothing was signed, such as a wrong password: the control is offered again. */
  fun signingFailed() {
    if (step != SheetStep.Signing) return
    step = if (reverted) SheetStep.RevertGate else SheetStep.Control(controlGesture())
  }

  companion object {
    const val PRESENCE_HELP_AFTER = 3
    const val ARM_WINDOW_MILLIS = 5000L
  }
}
