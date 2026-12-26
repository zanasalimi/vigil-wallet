package app.vigil.signer.ui

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.app.Activity
import android.graphics.RenderEffect
import android.graphics.Shader
import android.os.Build
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.accessibility.AccessibilityManager
import android.view.animation.DecelerateInterpolator
import android.widget.FrameLayout
import android.widget.GridLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.core.widget.TextViewCompat
import androidx.dynamicanimation.animation.DynamicAnimation
import app.vigil.signer.logic.CheckResult
import app.vigil.signer.logic.WordCheck
import app.vigil.signer.logic.WordCheckSession
import app.vigil.signer.logic.WordLookup
import kotlinx.coroutines.channels.Channel

internal enum class SeedEvent { Done, Dismissed, CheckMyWords }

/**
 * The recovery phrase in the kit's three-column grid. The words are hidden behind a blur and a
 * "Hidden" badge, shown only while "Hold to reveal" is held, hidden again the moment it is
 * released or the app leaves the foreground, and never exist as text while hidden: the blur
 * covers placeholder dots, not the words. Capture is blocked by the window flag.
 */
internal class SeedReveal(
  host: Activity,
  private val phrase: IntArray,
  private val lookup: WordLookup,
  private val finishLabel: String,
  private val offerCheck: Boolean,
) : SecureDialog(host, onBack = { }) {
  val events = Channel<SeedEvent>(Channel.UNLIMITED)

  private val words = phrase.indices.map { context.text("", WORD_SP, weight = WEIGHT_MEDIUM) }
  private val cells = words.mapIndexed { position, word -> cell(position, word) }
  private val grid = GridLayout(context)
  private val veil = context.badge(Copy.HIDDEN_STATUS, BadgeTone.Neutral, Glyph.EyeOff, tall = true)
  private val status = context.text(Copy.HIDDEN_STATUS, 13f, Palette.textSecondary, gravity = Gravity.CENTER).apply {
    accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
  }
  private var revealed = false
  private var unblur: ValueAnimator? = null
  private val debuggable = context.isDebuggableBuild()
  private val reduced = context.reducedMotion()
  private val reveal = Runnable { showWords() }

  init {
    words.forEachIndexed { position, word ->
      // The words carry ids only while shown, and only in a debuggable build.
      word.testId { if (revealed && debuggable) "seed-word-${position + 1}" else null }
    }
    setScreen(layout(), Copy.revealTitle(phrase.size))
    hideWords()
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

  /** Called on release, when the app leaves the foreground, or when a timer runs out. Instant, never animated. */
  fun hideWords() {
    grid.removeCallbacks(reveal)
    unblur?.cancel()
    unblur = null
    revealed = false
    words.forEachIndexed { position, word ->
      word.text = PLACEHOLDER
      word.setTextColor(Palette.textTertiary)
      cells[position].contentDescription = Copy.wordSlot(position + 1)
    }
    blur(BLUR_DP)
    veil.animate().cancel()
    veil.alpha = 1f
    status.text = Copy.HIDDEN_STATUS
  }

  private fun showWords() {
    if (revealed) return
    revealed = true
    phrase.forEachIndexed { position, index ->
      val word = lookup.word(index)
      words[position].text = word
      words[position].setTextColor(Palette.textPrimary)
      cells[position].contentDescription = "${position + 1}, $word"
    }
    veil.spring(DynamicAnimation.ALPHA, 0f, Springs.smooth)
    status.text = Copy.REVEALED_STATUS
    grid.haptic(Haptic.Light)
    if (reduced || Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
      blur(0f)
      return
    }
    // The kit lifts the blur over half a second, easing out.
    unblur = ValueAnimator.ofFloat(BLUR_DP, 0f).apply {
      duration = UNBLUR_MILLIS
      interpolator = DecelerateInterpolator(EASE_OUT)
      addUpdateListener { blur(it.animatedValue as Float) }
      start()
    }
  }

  private fun blur(radiusDp: Float) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return
    val px = radiusDp * context.resources.displayMetrics.density
    grid.setRenderEffect(if (px < MIN_BLUR_PX) null else RenderEffect.createBlurEffect(px, px, Shader.TileMode.CLAMP))
  }

  override fun dismiss() {
    hideWords()
    super.dismiss()
  }

  /** One word cell as the kit draws it: a small grey index and the word, in a rounded tile. */
  private fun cell(position: Int, word: TextView): View {
    word.maxLines = 1
    // A word is never cut short: it shrinks to fit instead, because a clipped word is a wrong word.
    TextViewCompat.setAutoSizeTextTypeUniformWithConfiguration(word, MIN_WORD_SP, WORD_SP.toInt(), 1, TypedValue.COMPLEX_UNIT_SP)
    val index = context.text("${position + 1}", INDEX_SP, Palette.textTertiary).tabular().apply {
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    }
    return LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      background = context.roundedBackground(Palette.surface1, Radius.CELL)
      minimumHeight = context.dp(CELL_HEIGHT)
      setPadding(context.dp(Space.S3), 0, context.dp(Space.S3), 0)
      addView(index, LinearLayout.LayoutParams(context.dp(INDEX_WIDTH), ViewGroup.LayoutParams.WRAP_CONTENT))
      addView(word.apply { layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f) }.spaced(start = Space.S2))
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
      word.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
      isFocusable = true
    }
  }

  private fun layout(): View {
    val reader = context.getSystemService(AccessibilityManager::class.java)?.isTouchExplorationEnabled == true
    val scale = context.resources.configuration.fontScale
    // Three columns as the kit has them; fewer when the system font is large.
    grid.columnCount = when {
      scale > HUGE_FONT -> 1
      scale > LARGE_FONT -> 2
      else -> COLUMNS
    }
    val gap = context.dp(Space.S2) / 2
    cells.forEach { cell ->
      val params = GridLayout.LayoutParams(GridLayout.spec(GridLayout.UNDEFINED), GridLayout.spec(GridLayout.UNDEFINED, 1f))
      params.width = 0
      params.setMargins(gap, gap, gap, gap)
      grid.addView(cell, params)
    }
    val words = FrameLayout(context).apply {
      addView(grid, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
      addView(veil.apply { importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO }, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER))
    }
    val content = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(context.dp(Space.GUTTER), context.dp(Space.S6), context.dp(Space.GUTTER), context.dp(Space.S4))
      addView(context.title(Copy.revealTitle(phrase.size)).asHeading())
      addView(context.text(Copy.REVEAL_BODY, 16f, Palette.textSecondary).paragraph().spaced(top = Space.S2, bottom = Space.S6))
      if (reader) addView(context.banner(BannerKind.Warning, Copy.SCREEN_READER_TITLE, Copy.SCREEN_READER_BODY).spaced(bottom = Space.S3))
      addView(words)
      addView(revealControl(reader).spaced(top = Space.S3))
      addView(status.spaced(top = Space.S2))
      // A held touch ends before a flow could read the words, so a debuggable build adds a latch.
      if (debuggable) addView(latchControl().spaced(top = Space.S2))
    }
    val foot = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(context.dp(Space.GUTTER), context.dp(Space.S2), context.dp(Space.GUTTER), context.dp(Space.S4))
      if (offerCheck) {
        // The kit goes from the words straight to the quick check; Done stays for later.
        addView(context.pillButton(Copy.WROTE_DOWN) { events.trySend(SeedEvent.CheckMyWords) })
        addView(context.pillButton(finishLabel, ButtonKind.Ghost, ButtonSize.Medium) { events.trySend(SeedEvent.Done) }.spaced(top = Space.S1))
      } else {
        addView(context.pillButton(finishLabel) { events.trySend(SeedEvent.Done) })
      }
    }
    return LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      addView(
        ScrollView(context).apply { addView(content, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)) },
        LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f),
      )
      addView(foot)
    }
  }

  /**
   * The kit's reveal: a soft press, the words a beat after the finger lands so a brushing touch
   * shows nothing, and hidden the moment it lifts. A screen reader cannot hold, so activating the
   * control toggles instead.
   */
  @SuppressLint("ClickableViewAccessibility")
  private fun revealControl(reader: Boolean): View {
    val control = context.pillButton(Copy.HOLD_TO_REVEAL, ButtonKind.Secondary, ButtonSize.Medium, Glyph.Eye) {
      if (revealed) hideWords() else showWords()
    }
    control.contentDescription = Copy.REVEAL
    if (reader) return control
    control.setOnTouchListener { view, event ->
      when (event.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
          view.spring(DynamicAnimation.SCALE_X, Press.SCALE_MAX, Springs.snappy)
          view.spring(DynamicAnimation.SCALE_Y, Press.SCALE_MAX, Springs.snappy)
          grid.postDelayed(reveal, REVEAL_DELAY_MILLIS)
        }
        MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
          view.spring(DynamicAnimation.SCALE_X, 1f, Springs.bouncy)
          view.spring(DynamicAnimation.SCALE_Y, 1f, Springs.bouncy)
          hideWords()
        }
      }
      true
    }
    return control
  }

  private fun latchControl(): View =
    context.pillButton(LATCH_LABEL, ButtonKind.Ghost, ButtonSize.Small) { if (revealed) hideWords() else showWords() }
      .testId("seed-reveal-latch")

  private companion object {
    const val LATCH_LABEL = "Keep words shown (debug build only)"
    const val PLACEHOLDER = "••••••"
    const val COLUMNS = 3
    const val LARGE_FONT = 1.15f
    const val HUGE_FONT = 1.6f
    const val CELL_HEIGHT = 44
    const val WORD_SP = 15f
    const val MIN_WORD_SP = 10
    const val INDEX_SP = 12f
    const val INDEX_WIDTH = 14
    const val BLUR_DP = 7f
    const val MIN_BLUR_PX = 0.5f
    const val UNBLUR_MILLIS = 500L
    const val EASE_OUT = 1.5f
    const val REVEAL_DELAY_MILLIS = 120L
  }
}

internal sealed interface CheckEvent {
  data object Passed : CheckEvent

  data object Failed : CheckEvent

  data object Dismissed : CheckEvent
}

/**
 * Three taps that prove the paper copy, as the kit's quick check: a slot for each asked position
 * and a set of word pills. A right word lights up green and drops into its slot; a wrong one
 * flashes red, the slots shake and the message names the position.
 */
internal class SeedCheck(
  host: Activity,
  phrase: IntArray,
  private val check: WordCheck,
  private val lookup: WordLookup,
) : SecureDialog(host, onBack = { }) {
  val events = Channel<CheckEvent>(Channel.UNLIMITED)

  private val session = WordCheckSession(phrase, check)
  private val prompt = context.text(Copy.checkBody(asked(check.positions)), 16f, Palette.textSecondary).paragraph().testId("check-prompt")
  private val error = context.text("", 14f, Palette.dangerText, gravity = Gravity.CENTER).paragraph().apply {
    accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_ASSERTIVE
  }
  private val slots = check.positions.map { context.text("#${it + 1}", SLOT_SP, Palette.textTertiary, bold = true, gravity = Gravity.CENTER).tabular() }
  private val slotRow = LinearLayout(context)

  init {
    setScreen(layout(), Copy.CHECK_TITLE)
    paintSlots()
    onBackPressedDispatcher.addCallback(
      this,
      object : androidx.activity.OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
          events.trySend(CheckEvent.Dismissed)
        }
      },
    )
  }

  /** The current slot has a faint ring; filled ones hold their word in white. */
  private fun paintSlots() {
    slots.forEachIndexed { index, slot ->
      val current = index == session.step
      slot.background = context.roundedBackground(Palette.surface1, Radius.CELL, if (current) SLOT_RING else null)
      slot.setTextColor(
        when {
          index < session.step -> Palette.textPrimary
          current -> Palette.textSecondary
          else -> Palette.textTertiary
        },
      )
    }
  }

  private fun layout(): View {
    slotRow.apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER
      slots.forEachIndexed { index, slot ->
        slot.minWidth = context.dp(SLOT_WIDTH)
        slot.minHeight = context.dp(SLOT_HEIGHT)
        slot.setPadding(context.dp(Space.S2), 0, context.dp(Space.S2), 0)
        addView(slot.spaced(start = if (index == 0) 0 else Space.S2))
      }
    }
    val pick = GridLayout(context).apply { columnCount = if (context.resources.configuration.fontScale > LARGE_FONT) 2 else COLUMNS }
    val gap = context.dp(Space.S2) / 2
    check.candidates.forEach { word ->
      val text = lookup.word(word)
      val chip = context.pillButton(text, ButtonKind.Secondary, ButtonSize.Small) { }.apply {
        background = context.roundedBackground(Palette.surface2, Radius.FULL)
        minHeight = context.dp(Sizes.TOUCH_MIN)
        setPadding(context.dp(Space.S4), 0, context.dp(Space.S4), 0)
        testId("check-chip-$text")
      }
      chip.setOnClickListener { tapped(word, chip) }
      val params = GridLayout.LayoutParams(GridLayout.spec(GridLayout.UNDEFINED), GridLayout.spec(GridLayout.UNDEFINED, 1f))
      params.width = 0
      params.setMargins(gap, gap, gap, gap)
      pick.addView(chip, params)
    }
    val content = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(context.dp(Space.GUTTER), context.dp(Space.S6), context.dp(Space.GUTTER), context.dp(Space.S4))
      addView(context.title(Copy.CHECK_TITLE).asHeading())
      addView(prompt.spaced(top = Space.S2))
      addView(slotRow.spaced(top = Space.S8))
      addView(pick.spaced(top = Space.S3))
      addView(error.spaced(top = Space.S3))
    }
    return ScrollView(context).apply {
      addView(content, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    }
  }

  private fun tapped(word: Int, chip: TextView) {
    val step = session.step
    val position = session.askedPosition
    when (session.tap(word)) {
      CheckResult.Correct, CheckResult.Passed -> {
        error.text = ""
        landed(step, chip)
        if (session.finished) {
          chip.haptic(Haptic.Success)
          events.trySend(CheckEvent.Passed)
        }
      }
      CheckResult.Wrong -> wrong(chip, position)
      CheckResult.Failed -> {
        wrong(chip, position)
        events.trySend(CheckEvent.Failed)
      }
    }
  }

  /** The pill goes green with black text, and the word pops into its slot on the bouncy spring. */
  private fun landed(step: Int, chip: TextView) {
    chip.background = context.roundedBackground(Palette.safe, Radius.FULL)
    chip.setTextColor(Palette.textInverse)
    chip.isEnabled = false
    val slot = slots[step]
    slot.text = chip.text
    slot.contentDescription = "#${check.positions[step] + 1}, ${chip.text}"
    paintSlots()
    if (context.reducedMotion()) return
    slot.scaleX = SLOT_POP
    slot.scaleY = SLOT_POP
    slot.alpha = SLOT_POP_ALPHA
    slot.spring(DynamicAnimation.SCALE_X, 1f, Springs.bouncy)
    slot.spring(DynamicAnimation.SCALE_Y, 1f, Springs.bouncy)
    slot.spring(DynamicAnimation.ALPHA, 1f, Springs.bouncy)
  }

  /** Colour is not the only signal: the message names the position and the slots shake. */
  private fun wrong(chip: TextView, position: Int) {
    chip.background = context.roundedBackground(Palette.danger, Radius.FULL)
    chip.setTextColor(Palette.onDestructive)
    chip.postDelayed({
      chip.background = context.roundedBackground(Palette.surface2, Radius.FULL)
      chip.setTextColor(Palette.textPrimary)
    }, WRONG_FLASH_MILLIS)
    slotRow.shake()
    chip.haptic(Haptic.Error)
    error.text = Copy.wrongWord(position)
  }

  private companion object {
    const val COLUMNS = 3
    const val LARGE_FONT = 1.3f
    const val SLOT_SP = 14f
    const val SLOT_WIDTH = 92
    const val SLOT_HEIGHT = 44
    const val SLOT_POP = 0.8f
    const val SLOT_POP_ALPHA = 0.4f
    const val WRONG_FLASH_MILLIS = 500L
    // The kit rings the current slot in white at 35 %.
    val SLOT_RING = android.graphics.Color.argb(89, 255, 255, 255)

    /** "#4, #8, then #12": the positions in the order they are asked. */
    fun asked(positions: List<Int>): String {
      val marks = positions.map { "#${it + 1}" }
      return if (marks.size < 2) marks.joinToString() else marks.dropLast(1).joinToString(", ") + ", then " + marks.last()
    }
  }
}
