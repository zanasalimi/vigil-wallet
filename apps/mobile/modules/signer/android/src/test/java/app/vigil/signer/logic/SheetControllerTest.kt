package app.vigil.signer.logic

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SheetControllerTest {
  private fun controller(outcome: OutcomeKind, reverted: Boolean = false, twoStep: Boolean = false) =
    SheetController(outcome, reverted, twoStep)

  @Test
  fun `safe is a hold too, and a tap never signs`() {
    val sheet = controller(OutcomeKind.Safe)
    assertEquals(SheetStep.Control(Gesture.Hold), sheet.step)
    assertFalse("a tap is not a hold", sheet.tap())
    assertEquals(SheetStep.Control(Gesture.Hold), sheet.step)
    assertTrue(sheet.holdCompleted())
    assertEquals(SheetStep.Presence, sheet.step)
  }

  @Test
  fun `no outcome offers a single tap`() {
    for (outcome in OutcomeKind.entries) {
      for (twoStep in listOf(false, true)) {
        val step = controller(outcome, twoStep = twoStep).step
        assertFalse("$outcome, two steps $twoStep", step is SheetStep.Control && step.gesture == Gesture.TwoStepConfirm)
        assertFalse("$outcome, two steps $twoStep", controller(outcome, twoStep = twoStep).tap())
      }
    }
  }

  @Test
  fun `the control waits until the checks have been shown`() {
    val sheet = SheetController(OutcomeKind.Safe, reverted = false, twoStepInsteadOfHold = false, checksPending = true)
    assertTrue(sheet.checksPending)
    assertFalse(sheet.holdCompleted())
    sheet.armFromAction()
    assertEquals(SheetStep.Control(Gesture.Hold), sheet.step)
    sheet.checksShown()
    assertFalse(sheet.checksPending)
    assertTrue(sheet.holdCompleted())
  }

  @Test
  fun `the revert gate waits for the checks as well`() {
    val sheet = SheetController(OutcomeKind.Caution, reverted = true, twoStepInsteadOfHold = false, checksPending = true)
    sheet.signAnyway()
    assertEquals(SheetStep.RevertGate, sheet.step)
    sheet.checksShown()
    sheet.signAnyway()
    assertEquals(SheetStep.Acknowledge(false), sheet.step)
  }

  @Test
  fun `caution is a hold and a tap does nothing`() {
    val sheet = controller(OutcomeKind.Caution)
    assertEquals(SheetStep.Control(Gesture.Hold), sheet.step)
    assertFalse(sheet.tap())
    assertEquals(SheetStep.Control(Gesture.Hold), sheet.step)
    assertTrue(sheet.holdCompleted())
    assertEquals(SheetStep.Presence, sheet.step)
  }

  @Test
  fun `blocked has no control and ignores every action`() {
    val sheet = controller(OutcomeKind.Blocked)
    assertEquals(SheetStep.Blocked, sheet.step)
    assertFalse(sheet.tap())
    assertFalse(sheet.holdCompleted())
    sheet.signAnyway()
    sheet.acknowledge(true)
    assertEquals(SheetStep.Blocked, sheet.step)
  }

  @Test
  fun `a predicted revert hides the control until sign anyway and the tick`() {
    val sheet = controller(OutcomeKind.Caution, reverted = true)
    assertEquals(SheetStep.RevertGate, sheet.step)
    assertFalse(sheet.holdCompleted())
    sheet.signAnyway()
    assertEquals(SheetStep.Acknowledge(false), sheet.step)
    sheet.acknowledge(true)
    assertEquals(SheetStep.Control(Gesture.Hold), sheet.step)
    assertTrue(sheet.holdCompleted())
  }

  @Test
  fun `unticking hides the hold again`() {
    val sheet = controller(OutcomeKind.Caution, reverted = true)
    sheet.signAnyway()
    sheet.acknowledge(true)
    sheet.presenceCancelledFrom(sheet)
    assertEquals(SheetStep.RevertGate, sheet.step)
  }

  @Test
  fun `screen reader users confirm in two steps instead of holding`() {
    val sheet = controller(OutcomeKind.Caution, twoStep = true)
    assertEquals(SheetStep.Control(Gesture.TwoStepSign), sheet.step)
    assertFalse(sheet.holdCompleted())
    assertFalse(sheet.tap())
    assertEquals(SheetStep.Control(Gesture.TwoStepConfirm), sheet.step)
    assertTrue(sheet.tap())
  }

  @Test
  fun `a safe outcome gives a screen reader the same two steps`() {
    val sheet = controller(OutcomeKind.Safe, twoStep = true)
    assertEquals(SheetStep.Control(Gesture.TwoStepSign), sheet.step)
    assertFalse(sheet.tap())
    assertTrue(sheet.tap())
  }

  @Test
  fun `a cancelled prompt resets the control and three in a row show the help`() {
    val sheet = controller(OutcomeKind.Safe)
    repeat(2) {
      sheet.holdCompleted()
      sheet.presenceCancelled()
      assertFalse(sheet.showsPresenceHelp)
    }
    sheet.holdCompleted()
    sheet.presenceCancelled()
    assertTrue(sheet.showsPresenceHelp)
    assertEquals(SheetStep.Control(Gesture.Hold), sheet.step)
  }

  @Test
  fun `a confirmed prompt moves to signing and clears the count`() {
    val sheet = controller(OutcomeKind.Safe)
    sheet.holdCompleted()
    sheet.presenceCancelled()
    sheet.holdCompleted()
    sheet.presenceConfirmed()
    assertEquals(SheetStep.Signing, sheet.step)
    assertEquals(0, sheet.cancelsInARow)
  }

  @Test
  fun `a signature that fails after the prompt offers the control again`() {
    val sheet = controller(OutcomeKind.Caution)
    sheet.holdCompleted()
    sheet.presenceConfirmed()
    sheet.signingFailed()
    assertEquals(SheetStep.Control(Gesture.Hold), sheet.step)
    assertTrue(sheet.holdCompleted())
  }

  @Test
  fun `a failed signature on a reverted sheet goes back to its gate`() {
    val sheet = controller(OutcomeKind.Caution, reverted = true)
    sheet.signAnyway()
    sheet.acknowledge(true)
    sheet.holdCompleted()
    sheet.presenceConfirmed()
    sheet.signingFailed()
    assertEquals(SheetStep.RevertGate, sheet.step)
  }

  @Test
  fun `presence results outside a prompt are ignored`() {
    val sheet = controller(OutcomeKind.Safe)
    sheet.presenceConfirmed()
    sheet.presenceCancelled()
    assertEquals(SheetStep.Control(Gesture.Hold), sheet.step)
    assertEquals(0, sheet.cancelsInARow)
  }

  private fun SheetController.presenceCancelledFrom(sheet: SheetController) {
    sheet.holdCompleted()
    sheet.presenceCancelled()
  }

  @Test
  fun `an overlay stops every way to sign until a clean touch clears it`() {
    val sheet = controller(OutcomeKind.Caution)
    sheet.overlayObscured()
    assertTrue(sheet.overlayDetected)
    assertFalse(sheet.holdCompleted())
    assertFalse(sheet.tap())
    assertEquals(SheetStep.Control(Gesture.Hold), sheet.step)
    sheet.overlayCleared()
    assertTrue(sheet.holdCompleted())
  }

  @Test
  fun `an overlay also stops the revert gate and its acknowledgement`() {
    val sheet = controller(OutcomeKind.Caution, reverted = true)
    sheet.overlayObscured()
    sheet.signAnyway()
    assertEquals(SheetStep.RevertGate, sheet.step)
    sheet.overlayCleared()
    sheet.signAnyway()
    sheet.overlayObscured()
    sheet.acknowledge(true)
    assertEquals(SheetStep.Acknowledge(false), sheet.step)
  }

  @Test
  fun `an overlay stops a safe sheet's hold as well`() {
    val sheet = controller(OutcomeKind.Safe)
    sheet.overlayObscured()
    assertFalse(sheet.holdCompleted())
    assertEquals(SheetStep.Control(Gesture.Hold), sheet.step)
  }

  @Test
  fun `a long caution sheet stays inactive until the end has been reached`() {
    val sheet = controller(OutcomeKind.Caution)
    sheet.contentOverflows(true)
    assertTrue(sheet.reviewPending)
    assertFalse(sheet.holdCompleted())
    sheet.scrolledToEnd()
    assertFalse(sheet.reviewPending)
    assertTrue(sheet.holdCompleted())
  }

  @Test
  fun `a short caution sheet and a safe or blocked one are never held back`() {
    val short = controller(OutcomeKind.Caution)
    short.contentOverflows(false)
    assertFalse(short.reviewPending)
    val safe = controller(OutcomeKind.Safe)
    safe.contentOverflows(true)
    assertFalse(safe.reviewPending)
    assertTrue(safe.holdCompleted())
  }

  @Test
  fun `a screen reader reaches the end by reading, so it is not held back`() {
    val sheet = controller(OutcomeKind.Caution, twoStep = true)
    sheet.contentOverflows(true)
    assertFalse(sheet.reviewPending)
  }

  @Test
  fun `the revert gate waits for the end too`() {
    val sheet = controller(OutcomeKind.Caution, reverted = true)
    sheet.contentOverflows(true)
    sheet.signAnyway()
    assertEquals(SheetStep.RevertGate, sheet.step)
    sheet.scrolledToEnd()
    sheet.signAnyway()
    assertEquals(SheetStep.Acknowledge(false), sheet.step)
  }

  @Test
  fun `guarded is a hold that needs the PIN and not presence alone`() {
    val sheet = controller(OutcomeKind.Guarded)
    assertEquals(SheetStep.Control(Gesture.Hold), sheet.step)
    assertTrue(sheet.requiresPin)
    assertFalse(sheet.tap())
    assertTrue(sheet.holdCompleted())
    assertEquals(SheetStep.Presence, sheet.step)
  }

  @Test
  fun `only guarded needs the PIN and it holds for three seconds`() {
    assertFalse(controller(OutcomeKind.Safe).requiresPin)
    assertFalse(controller(OutcomeKind.Caution).requiresPin)
    assertEquals(3_000L, OutcomeKind.Guarded.holdMillis)
    assertEquals(1_200L, OutcomeKind.Caution.holdMillis)
  }

  @Test
  fun `guarded gives a screen reader two taps like caution does`() {
    val sheet = controller(OutcomeKind.Guarded, twoStep = true)
    assertEquals(SheetStep.Control(Gesture.TwoStepSign), sheet.step)
    assertFalse(sheet.tap())
    assertEquals(SheetStep.Control(Gesture.TwoStepConfirm), sheet.step)
    assertTrue(sheet.tap())
  }
  @Test
  fun `a switch device turned on while the sheet is open swaps the hold for two steps`() {
    val sheet = controller(OutcomeKind.Caution)
    sheet.assistiveTechChanged(true)
    assertEquals(SheetStep.Control(Gesture.TwoStepSign), sheet.step)
    assertFalse(sheet.holdCompleted())
    sheet.assistiveTechChanged(false)
    assertEquals(SheetStep.Control(Gesture.Hold), sheet.step)
  }

  @Test
  fun `a live change never disturbs a prompt that is already open`() {
    val sheet = controller(OutcomeKind.Caution)
    sheet.holdCompleted()
    sheet.assistiveTechChanged(true)
    assertEquals(SheetStep.Presence, sheet.step)
  }

  @Test
  fun `a live change swaps a safe hold for two steps like any other`() {
    val safe = controller(OutcomeKind.Safe)
    safe.assistiveTechChanged(true)
    assertEquals(SheetStep.Control(Gesture.TwoStepSign), safe.step)
  }

  @Test
  fun `a live change lifts the scroll requirement the same way a screen reader does`() {
    val sheet = controller(OutcomeKind.Caution)
    sheet.contentOverflows(true)
    assertTrue(sheet.reviewPending)
    sheet.assistiveTechChanged(true)
    assertFalse(sheet.reviewPending)
  }

  @Test
  fun `the sign action on the hold control arms it and a second step signs`() {
    val sheet = controller(OutcomeKind.Caution)
    sheet.armFromAction()
    assertEquals(SheetStep.Control(Gesture.TwoStepConfirm), sheet.step)
    assertTrue(sheet.tap())
    assertEquals(SheetStep.Presence, sheet.step)
  }

  @Test
  fun `the sign action alone never reaches the prompt`() {
    val sheet = controller(OutcomeKind.Guarded)
    sheet.armFromAction()
    assertFalse(sheet.holdCompleted())
    assertEquals(SheetStep.Control(Gesture.TwoStepConfirm), sheet.step)
  }

  @Test
  fun `the sign action does nothing while something covers the sheet`() {
    val sheet = controller(OutcomeKind.Caution)
    sheet.overlayObscured()
    sheet.armFromAction()
    assertEquals(SheetStep.Control(Gesture.Hold), sheet.step)
  }

  @Test
  fun `an armed control that times out goes back to the first step`() {
    val sheet = controller(OutcomeKind.Caution, twoStep = true)
    sheet.tap()
    assertEquals(SheetStep.Control(Gesture.TwoStepConfirm), sheet.step)
    sheet.disarm()
    assertEquals(SheetStep.Control(Gesture.TwoStepSign), sheet.step)
    assertFalse("the first tap after the window only arms again", sheet.tap())
  }

  @Test
  fun `an armed safe control lapses like any other`() {
    val safe = controller(OutcomeKind.Safe, twoStep = true)
    safe.tap()
    safe.disarm()
    assertEquals(SheetStep.Control(Gesture.TwoStepSign), safe.step)
  }
}

class SheetControllerIntentTest {
  @Test
  fun `no control exists while the question is unanswered`() {
    for (outcome in listOf(OutcomeKind.Safe, OutcomeKind.Caution, OutcomeKind.Guarded)) {
      val sheet = SheetController(outcome, reverted = false, twoStepInsteadOfHold = false, intentPending = true)
      assertEquals(SheetStep.Intent, sheet.step)
      assertFalse(sheet.holdCompleted())
      assertFalse(sheet.tap())
      sheet.armFromAction()
      sheet.signAnyway()
      assertEquals(SheetStep.Intent, sheet.step)
    }
  }

  @Test
  fun `a blocked outcome stays blocked whatever the question says`() {
    val sheet = SheetController(OutcomeKind.Blocked, reverted = false, twoStepInsteadOfHold = false, intentPending = true)
    assertEquals(SheetStep.Blocked, sheet.step)
  }

  @Test
  fun `once answered the sheet is built again with the core's outcome and offers the control`() {
    val answered = SheetController(OutcomeKind.Caution, reverted = false, twoStepInsteadOfHold = false)
    assertEquals(SheetStep.Control(Gesture.Hold), answered.step)
  }
}
