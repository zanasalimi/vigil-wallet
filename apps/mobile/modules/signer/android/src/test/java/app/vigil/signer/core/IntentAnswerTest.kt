package app.vigil.signer.core

import app.vigil.signer.logic.OutcomeKind
import app.vigil.signer.ui.Copy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class IntentAnswerTest {
  private fun answer(chip: IntentChip, result: ChoiceResult) = IntentAnswer.of(approvalOptions, chip, result)

  private val acknowledged = choiceResult(status = IntentComparison.Acknowledged)

  @Test
  fun `the derived pick is a neutral line with the user's own words, never a match`() {
    val said = answer(derivedChip, acknowledged)
    assertEquals(IntentAnswer.Said(derivedChip.label, clear = true), said)
    assertEquals(AnswerNote(NoteTone.Neutral, "You said: Let Uniswap use 100 USDC"), said.note)
    assertEquals(Copy.STATUS_INTENT_CHECKED, said.status(fallback = "x"))
    assertEquals(AnswerCheck.Passed, said.row)
  }

  @Test
  fun `a derived pick on a request the core still cautions about keeps the core's status`() {
    val said = answer(derivedChip, choiceResult(status = IntentComparison.Acknowledged, outcome = OutcomeKind.Caution))
    assertEquals(IntentAnswer.Said(derivedChip.label, clear = false), said)
    assertEquals("core status", said.status(fallback = "core status"))
  }

  @Test
  fun `a derived pick the core could not compare is not called checked`() {
    for (status in listOf(IntentComparison.NotCompared, null)) {
      val said = answer(derivedChip, choiceResult(status = status))
      assertEquals(IntentAnswer.Said(derivedChip.label, clear = false), said)
    }
  }

  @Test
  fun `a decoy is refused with the red line and the core's sentence, whatever the core returned`() {
    for (result in listOf(choiceResult(blocked = true, status = IntentComparison.Mismatch), choiceResult(blocked = false))) {
      val wrong = answer(airdropChip, result)
      assertEquals(IntentAnswer.Wrong(approvalOptions.does), wrong)
      assertEquals(
        AnswerNote(NoteTone.Danger, "That isn’t what this request does. It lets Uniswap spend up to 100 USDC. Pick again, or reject it."),
        wrong.note,
      )
      assertEquals(Copy.STATUS_INTENT_AGAIN, wrong.status(fallback = "x"))
      assertEquals(AnswerCheck.Open, wrong.row)
    }
  }

  private val messageOptions = IntentOptions(
    chips = listOf(
      IntentChip("derived", "Something else: sign a message", ChipKind.Derived),
      IntentChip("decoy_send", "Send money to someone", ChipKind.Decoy),
      notSureChip,
    ),
    does = "It signs a message.",
    row = "Sign a message",
  )

  @Test
  fun `the send-money decoy on a message is refused with the core's sentence and nothing is cleared`() {
    val sendMoney = messageOptions.chips[1]
    val wrong = IntentAnswer.of(messageOptions, sendMoney, choiceResult(blocked = false))
    assertEquals(
      AnswerNote(NoteTone.Danger, "That isn’t what this request does. It signs a message. Pick again, or reject it."),
      wrong.note,
    )
    assertEquals(AnswerCheck.Open, wrong.row)
  }

  @Test
  fun `a pick the core only described is never called checked`() {
    val chip = messageOptions.chips[0]
    val said = IntentAnswer.of(messageOptions, chip, choiceResult(status = IntentComparison.Described))
    assertEquals(IntentAnswer.Said(chip.label, clear = true, compared = false), said)
    assertEquals(Copy.STATUS_INTENT_DESCRIBED, said.status(fallback = "x"))
    assertEquals("Not compared with what it does. Hold to sign.", Copy.STATUS_INTENT_DESCRIBED)
  }

  @Test
  fun `a described pick on a request the core cautions about keeps the core status`() {
    val chip = messageOptions.chips[0]
    val said = IntentAnswer.of(messageOptions, chip, choiceResult(status = IntentComparison.Described, outcome = OutcomeKind.Caution))
    assertEquals("core status", said.status(fallback = "core status"))
  }

  @Test
  fun `a something-else pick is said in the users own words and the row is the core's`() {
    val chip = messageOptions.chips[0]
    val said = IntentAnswer.of(messageOptions, chip, choiceResult(status = IntentComparison.Acknowledged))
    assertEquals(AnswerNote(NoteTone.Neutral, "You said: Something else: sign a message"), said.note)
    assertEquals(SheetCheck(Copy.CHECK_DOES, CheckMark.Pass, "Sign a message"), IntentAnswer.doesCheck(messageOptions, AnswerCheck.Passed))
  }

  @Test
  fun `not sure is an amber line, an amber row and the only-if-you-started-it status`() {
    val unsure = answer(notSureChip, choiceResult(status = IntentComparison.Unsure))
    assertEquals(IntentAnswer.Unsure(approvalOptions.does), unsure)
    assertEquals(
      AnswerNote(NoteTone.Warning, "If you didn’t start this, reject it. It lets Uniswap spend up to 100 USDC."),
      unsure.note,
    )
    assertEquals(Copy.STATUS_INTENT_UNSURE, unsure.status(fallback = "x"))
    assertEquals(AnswerCheck.Unsure, unsure.row)
  }

  @Test
  fun `a pick the core blocked for its own reasons shows the core's reasons, not a wrong-answer line`() {
    for (chip in listOf(derivedChip, notSureChip)) {
      val refused = answer(chip, choiceResult(blocked = true, status = IntentComparison.Mismatch, outcome = OutcomeKind.Blocked))
      assertEquals(IntentAnswer.Refused, refused)
      assertEquals(null, refused.note)
      assertEquals("core status", refused.status(fallback = "core status"))
    }
  }

  @Test
  fun `the middle row is What it does and carries the core's short row`() {
    assertEquals(SheetCheck(Copy.CHECK_DOES, CheckMark.Pass, "Up to 100 USDC"), IntentAnswer.doesCheck(approvalOptions, AnswerCheck.Passed))
    assertEquals(SheetCheck(Copy.CHECK_DOES, CheckMark.Pass, "Up to 100 USDC"), IntentAnswer.doesCheck(approvalOptions, AnswerCheck.Open))
    assertEquals(
      SheetCheck(Copy.CHECK_DOES, CheckMark.Warn, "You weren’t sure what it does"),
      IntentAnswer.doesCheck(approvalOptions, AnswerCheck.Unsure),
    )
  }

  @Test
  fun `the static copy is the kit's`() {
    assertEquals("What it does", Copy.CHECK_DOES)
    assertEquals("Checked. Hold to sign.", Copy.STATUS_INTENT_CHECKED)
    assertEquals("Answer again to continue", Copy.STATUS_INTENT_AGAIN)
    assertEquals("Only sign if you started this", Copy.STATUS_INTENT_UNSURE)
    assertTrue(Copy.CHECK_DOES_UNSURE.startsWith("You weren"))
  }
}
