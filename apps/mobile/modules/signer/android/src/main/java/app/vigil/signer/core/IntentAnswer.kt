package app.vigil.signer.core

import app.vigil.signer.logic.OutcomeKind
import app.vigil.signer.ui.Copy

enum class NoteTone { Neutral, Danger, Warning }

/** The one line under the chips. Its tone is shown with an icon and its words, never colour alone. */
data class AnswerNote(val tone: NoteTone, val text: String)

/** How the "What it does" row stands: still open, passed with the core's row, or amber because the user was not sure. */
enum class AnswerCheck { Open, Passed, Unsure }

/**
 * What one pick means for the sheet, read from the chip the core made and the result it returned.
 * Nothing here is worded by the app: the lines take the core's sentence for the request.
 */
sealed interface IntentAnswer {
  /** The derived answer. [clear] is true only when the core acknowledged it and asks for no caution; otherwise its own status stands. [compared] is false when the core only named what the request is, so the status must not say it was checked. */
  data class Said(val label: String, val clear: Boolean, val compared: Boolean = true) : IntentAnswer

  /** A decoy. Nothing can be signed; the user answers again or rejects. */
  data class Wrong(val does: String) : IntentAnswer

  data class Unsure(val does: String) : IntentAnswer

  /** The core ruled the request out for a reason the pick did not cause; the sheet shows that reason. */
  data object Refused : IntentAnswer

  val note: AnswerNote?
    get() = when (this) {
      is Said -> AnswerNote(NoteTone.Neutral, Copy.intentSaid(label))
      is Wrong -> AnswerNote(NoteTone.Danger, Copy.intentWrong(does))
      is Unsure -> AnswerNote(NoteTone.Warning, Copy.intentUnsureNote(does))
      Refused -> null
    }

  val row: AnswerCheck
    get() = when (this) {
      is Said -> AnswerCheck.Passed
      is Unsure -> AnswerCheck.Unsure
      is Wrong, Refused -> AnswerCheck.Open
    }

  /** [fallback] is the line the core's outcome calls for, used whenever this answer has none of its own. */
  fun status(fallback: String): String =
    when (this) {
      is Said -> if (!clear) fallback else if (compared) Copy.STATUS_INTENT_CHECKED else Copy.STATUS_INTENT_DESCRIBED
      is Wrong -> Copy.STATUS_INTENT_AGAIN
      is Unsure -> Copy.STATUS_INTENT_UNSURE
      Refused -> fallback
    }

  companion object {
    private val COMPARISONS_THE_CORE_CLEARS = setOf(IntentComparison.Acknowledged, IntentComparison.Described)

    fun of(options: IntentOptions, chip: IntentChip, result: ChoiceResult): IntentAnswer =
      when (chip.kind) {
        // Whatever the core returned, a decoy is never an answer to the request.
        ChipKind.Decoy -> Wrong(options.does)
        ChipKind.Derived ->
          if (result.blocked) Refused else Said(
            chip.label,
            clear = result.status in COMPARISONS_THE_CORE_CLEARS && !result.holdRequired && result.prepared.outcome == OutcomeKind.Safe,
            compared = result.status != IntentComparison.Described,
          )
        ChipKind.NotSure -> if (result.blocked) Refused else Unsure(options.does)
      }

    fun doesCheck(options: IntentOptions, state: AnswerCheck): SheetCheck =
      when (state) {
        AnswerCheck.Unsure -> SheetCheck(Copy.CHECK_DOES, CheckMark.Warn, Copy.CHECK_DOES_UNSURE)
        AnswerCheck.Open, AnswerCheck.Passed -> SheetCheck(Copy.CHECK_DOES, CheckMark.Pass, options.row)
      }
  }
}
