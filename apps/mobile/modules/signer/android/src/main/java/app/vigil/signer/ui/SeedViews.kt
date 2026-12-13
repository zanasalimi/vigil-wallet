package app.vigil.signer.ui

import android.app.Activity
import android.content.Context
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.accessibility.AccessibilityManager
import android.widget.GridLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import app.vigil.signer.logic.CheckResult
import app.vigil.signer.logic.WordCheck
import app.vigil.signer.logic.WordCheckSession
import app.vigil.signer.logic.WordLookup
import app.vigil.signer.logic.wipe
import kotlinx.coroutines.channels.Channel

internal enum class SeedEvent { Done, Dismissed, CheckMyWords }

/**
 * The recovery phrase, drawn from indices only when revealed. Words are hidden behind a
 * hold-to-reveal control, hidden again the moment it is released or the app leaves the
 * foreground, and never exist as text while hidden. Capture is blocked by the window flag.
 */
internal class SeedReveal(
  host: Activity,
  private val phrase: IntArray,
  private val lookup: WordLookup,
  private val finishLabel: String,
  private val offerCheck: Boolean,
) : SecureDialog(host, onBack = { }) {
  val events = Channel<SeedEvent>(Channel.UNLIMITED)

  private val cells = phrase.indices.map { context.text("", 15f) }
  private val status = context.text(Copy.HIDDEN_STATUS, 13f, Palette.textSecondary, gravity = Gravity.CENTER)
  private var revealed = false
  private val debuggable = context.isDebuggableBuild()

  init {
    cells.forEachIndexed { position, cell ->
      // The words carry ids only while shown, and only in a debuggable build.
      cell.testId { if (revealed && debuggable) "seed-word-${position + 1}" else null }
    }
    hideWords()
    setScreen(layout(), Copy.REVEAL_TITLE)
    onBackPressedDispatcher.addCallback(
      this,
      object : androidx.activity.OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
          hideWords()
          events.trySend(SeedEvent.Dismissed)
        }
      },
    )
  }

  /** Called when the app leaves the foreground, or a timer runs out. */
  fun hideWords() {
    revealed = false
    phrase.indices.forEach { position ->
      cells[position].text = "${position + 1}   ••••••"
      cells[position].contentDescription = Copy.wordSlot(position + 1)
    }
    status.text = Copy.HIDDEN_STATUS
  }

  private fun showWords() {
    revealed = true
    phrase.forEachIndexed { position, index ->
      cells[position].text = "${position + 1}   ${lookup.word(index)}"
      cells[position].contentDescription = "${position + 1}, ${lookup.word(index)}"
    }
    status.text = Copy.REVEALED_STATUS
  }

  override fun dismiss() {
    hideWords()
    super.dismiss()
  }

  private fun layout(): View {
    val reader = context.getSystemService(AccessibilityManager::class.java)?.isTouchExplorationEnabled == true
    val grid = GridLayout(context).apply {
      // One column when the font is large enough that two would truncate a word.
      columnCount = if (context.resources.configuration.fontScale > LARGE_FONT) 1 else 2
    }
    cells.forEach { cell ->
      cell.background = context.roundedBackground(Palette.surface1, Radius.MD)
      cell.setPadding(context.dp(Space.S3), 0, context.dp(Space.S3), 0)
      cell.gravity = Gravity.CENTER_VERTICAL
      cell.minHeight = context.dp(SEED_CELL_HEIGHT)
      val params = GridLayout.LayoutParams(GridLayout.spec(GridLayout.UNDEFINED, 1f), GridLayout.spec(GridLayout.UNDEFINED, 1f))
      params.width = 0
      params.setMargins(context.dp(Space.S1), context.dp(Space.S1), context.dp(Space.S1), context.dp(Space.S1))
      grid.addView(cell, params)
    }
    val revealControl = context.text(Copy.HOLD_TO_REVEAL, 16f, bold = true, gravity = Gravity.CENTER).apply {
      background = context.roundedBackground(Palette.surface2, Radius.MD)
      minHeight = context.dp(Sizes.BUTTON_LG)
      isClickable = true
      isFocusable = true
      asButton()
      contentDescription = Copy.REVEAL
      if (reader) {
        // A screen reader cannot hold, so activating the control toggles instead.
        setOnClickListener { if (revealed) hideWords() else showWords() }
      } else {
        setOnTouchListener { _, event ->
          when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> showWords()
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> hideWords()
          }
          true
        }
      }
    }
    val content = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(context.dp(Space.GUTTER), context.dp(Space.S6), context.dp(Space.GUTTER), context.dp(Space.S4))
      addView(context.text(Copy.REVEAL_TITLE, 28f, bold = true).asHeading())
      addView(context.text(Copy.REVEAL_BODY, 16f, Palette.textSecondary).spaced(top = Space.S2, bottom = Space.S4))
      if (reader) addView(context.text(Copy.SCREEN_READER_TITLE + " " + Copy.SCREEN_READER_BODY, 14f, Palette.warning).spaced(bottom = Space.S3))
      addView(grid)
      addView(status.spaced(top = Space.S3, bottom = Space.S3))
      addView(revealControl)
      // A held touch ends before a flow could read the words, so a debuggable build adds a latch.
      if (debuggable) addView(latchControl().spaced(top = Space.S2))
      if (offerCheck) {
        addView(context.primaryButton(Copy.CHECK_MY_WORDS, Palette.surface2, Palette.textPrimary) { events.trySend(SeedEvent.CheckMyWords) }.spaced(top = Space.S2))
      }
      addView(context.primaryButton(finishLabel) { events.trySend(SeedEvent.Done) }.spaced(top = Space.S2))
    }
    return ScrollView(context).apply {
      addView(content, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    }
  }

  private fun latchControl(): View =
    context.text(LATCH_LABEL, 14f, Palette.textSecondary, gravity = Gravity.CENTER).apply {
      minHeight = context.dp(Sizes.TOUCH_MIN)
      isClickable = true
      isFocusable = true
      asButton()
      testId("seed-reveal-latch")
      setOnClickListener { if (revealed) hideWords() else showWords() }
    }

  private companion object {
    const val LATCH_LABEL = "Keep words shown (debug build only)"
    const val LARGE_FONT = 1.5f
    const val SEED_CELL_HEIGHT = 44
  }
}

internal sealed interface CheckEvent {
  data object Passed : CheckEvent

  data object Failed : CheckEvent

  data object Dismissed : CheckEvent
}

/** Three taps that prove the paper copy: chips of candidate words, in the order asked. */
internal class SeedCheck(
  host: Activity,
  phrase: IntArray,
  private val check: WordCheck,
  private val lookup: WordLookup,
) : SecureDialog(host, onBack = { }) {
  val events = Channel<CheckEvent>(Channel.UNLIMITED)

  private val session = WordCheckSession(phrase, check)
  private val prompt = context.text("", 15f, Palette.textSecondary).testId("check-prompt")
  private val error = context.text("", 14f, Palette.danger)
  private val chips = HashMap<Int, TextView>()

  init {
    setScreen(layout(), Copy.CHECK_TITLE)
    refreshPrompt()
    onBackPressedDispatcher.addCallback(
      this,
      object : androidx.activity.OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
          events.trySend(CheckEvent.Dismissed)
        }
      },
    )
  }

  private fun refreshPrompt() {
    val asked = check.positions.joinToString(", then ") { "word #${it + 1}" }
    prompt.text = Copy.checkBody(asked)
  }

  private fun layout(): View {
    val grid = GridLayout(context).apply { columnCount = COLUMNS }
    check.candidates.forEach { word ->
      val chip = context.text(lookup.word(word), 16f, gravity = Gravity.CENTER).apply {
        background = context.roundedBackground(Palette.surface1, Radius.MD)
        minHeight = context.dp(Sizes.BUTTON_MD)
        isClickable = true
        isFocusable = true
        asButton()
        testId("check-chip-${lookup.word(word)}")
        setOnClickListener { tapped(word, this) }
      }
      chips[word] = chip
      val params = GridLayout.LayoutParams(GridLayout.spec(GridLayout.UNDEFINED, 1f), GridLayout.spec(GridLayout.UNDEFINED, 1f))
      params.width = 0
      params.setMargins(context.dp(Space.S1), context.dp(Space.S1), context.dp(Space.S1), context.dp(Space.S1))
      grid.addView(chip, params)
    }
    return LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(context.dp(Space.GUTTER), context.dp(Space.S6), context.dp(Space.GUTTER), context.dp(Space.S4))
      addView(context.text(Copy.CHECK_TITLE, 28f, bold = true).asHeading())
      addView(prompt.spaced(top = Space.S2, bottom = Space.S4))
      addView(grid)
      addView(error.spaced(top = Space.S3))
    }
  }

  private fun tapped(word: Int, chip: TextView) {
    val position = session.askedPosition
    when (session.tap(word)) {
      CheckResult.Correct -> {
        error.text = ""
        chip.background = context.roundedBackground(Palette.safeBackground, Radius.SM, Palette.safe)
      }
      CheckResult.Passed -> events.trySend(CheckEvent.Passed)
      CheckResult.Wrong -> {
        // Colour is not the only signal: the message names the word and the chip shakes.
        chip.shake()
        error.text = Copy.wrongWord(position)
        error.announceForAccessibility(error.text)
      }
      CheckResult.Failed -> events.trySend(CheckEvent.Failed)
    }
  }

  private companion object {
    const val COLUMNS = 3
  }
}

