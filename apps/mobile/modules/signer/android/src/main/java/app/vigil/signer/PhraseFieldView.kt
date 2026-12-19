package app.vigil.signer

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Build
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import androidx.dynamicanimation.animation.DynamicAnimation
import app.vigil.signer.logic.PhraseParse
import app.vigil.signer.logic.PhraseParser
import app.vigil.signer.logic.PhrasePicker
import app.vigil.signer.logic.WordLookup
import app.vigil.signer.ui.ButtonKind
import app.vigil.signer.ui.ButtonSize
import app.vigil.signer.ui.Copy
import app.vigil.signer.ui.Glyph
import app.vigil.signer.ui.GlyphView
import app.vigil.signer.ui.Palette
import app.vigil.signer.ui.Radius
import app.vigil.signer.ui.Sizes
import app.vigil.signer.ui.Space
import app.vigil.signer.ui.Springs
import app.vigil.signer.ui.asButton
import app.vigil.signer.ui.dp
import app.vigil.signer.ui.guardAgainstOverlays
import app.vigil.signer.ui.pillButton
import app.vigil.signer.ui.reducedMotion
import app.vigil.signer.ui.roundedBackground
import app.vigil.signer.ui.shake
import app.vigil.signer.ui.spaced
import app.vigil.signer.ui.spring
import app.vigil.signer.ui.testId
import app.vigil.signer.ui.text
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import kotlin.math.roundToInt

/** What the in-page phrase field needs from the signer: the word list and a place to hand the words to. */
internal interface PhraseHost {
  val lookup: WordLookup

  /** Makes [source] the field the next import reads from. */
  fun attachPhrase(source: PhraseSource)

  fun detachPhrase(source: PhraseSource)
}

/** The words typed on the page, as the signer may take them: packed indices, once, and never as text. */
interface PhraseSource {
  /** The packed word indices for the core, or null while the phrase is not complete. The caller wipes them. */
  fun takePacked(): ByteArray?

  fun showChecksumError()

  /** Forgets every word, after an import or when the page is left. */
  fun wipe()
}

/**
 * `VigilPhraseField`: the recovery phrase typed on the import page, as the design draws it: a box
 * of numbered chips, a Paste pill and "n / 12 words". Words are picked with on-screen letters and
 * suggestions, so the system keyboard, its dictionary and its clipboard history never see them,
 * and Paste clears the clipboard. JavaScript learns only how many words there are, never which.
 */
class PhraseFieldView(context: Context, appContext: AppContext) : ExpoView(context, appContext), PhraseSource {
  private val onState by EventDispatcher()

  internal var host: PhraseHost? = null

  private var picker: PhrasePicker? = null
  private var lookup: WordLookup? = null
  private val box = ChipFlow(context)
  private val empty = context.text(Copy.PHRASE_EMPTY, 16f, Palette.textTertiary)
  private val count = context.text("", 14f, Palette.textSecondary)
  private val message = context.text("", 14f, Palette.danger)
  private val suggestionRow = LinearLayout(context).apply { orientation = LinearLayout.HORIZONTAL }
  private val keyboard = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
  private val boxFrame = FrameLayout(context)
  private var secured: Activity? = null
  private var reported = Triple(-1, -1, -1)
  private var latest = 0 to 12
  private val column = LinearLayout(context)
  private var tapped = false

  override val shouldUseAndroidLayout = true

  init {
    // The box shakes sideways past its own edge.
    clipChildren = false
    guardAgainstOverlays()
  }

  /** Builds the field once the signer is known. */
  internal fun build() {
    val source = host ?: return
    if (picker != null) return
    lookup = source.lookup
    picker = PhrasePicker(source.lookup)
    removeAllViews()
    val paste = context.pillButton(Copy.PASTE, ButtonKind.Secondary, ButtonSize.Small, Glyph.Link) { paste() }
    paste.contentDescription = Copy.PASTE
    boxFrame.apply {
      background = context.roundedBackground(Palette.surface1, BOX_RADIUS)
      setPadding(context.dp(Space.S3_5), context.dp(Space.S3_5), context.dp(Space.S3_5), context.dp(Space.S3_5))
      minimumHeight = context.dp(BOX_MIN_HEIGHT)
      addView(empty)
      addView(box, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    }
    boxFrame.clipChildren = false
    val row = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      addView(paste)
      addView(View(context), LinearLayout.LayoutParams(0, 1, 1f))
      addView(count)
    }
    column.apply {
      orientation = LinearLayout.VERTICAL
      addView(boxFrame)
      addView(row.spaced(top = Space.S3))
      addView(message.spaced(top = Space.S2))
      addView(HorizontalScrollView(context).apply { isHorizontalScrollBarEnabled = false; addView(suggestionRow) }.spaced(top = Space.S2))
      addView(keyboard.spaced(top = Space.S2))
    }
    addView(column, LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    buildKeyboard()
    source.attachPhrase(this)
    refresh()
  }

  private fun buildKeyboard() {
    keyboard.removeAllViews()
    listOf("qwertyuiop", "asdfghjkl", "zxcvbnm").forEachIndexed { rowIndex, letters ->
      val line = LinearLayout(context).apply { gravity = Gravity.CENTER }
      letters.forEach { letter -> line.addView(letterKey(letter), keyParams()) }
      if (rowIndex == 2) line.addView(deleteKey(), keyParams(wide = true))
      keyboard.addView(line)
    }
  }

  private fun keyParams(wide: Boolean = false) =
    LinearLayout.LayoutParams(context.dp(if (wide) WIDE_KEY else KEY), context.dp(Sizes.TOUCH_MIN)).apply {
      setMargins(context.dp(1), context.dp(2), context.dp(1), context.dp(2))
    }

  private fun letterKey(letter: Char): View =
    context.text(letter.toString(), 18f, gravity = Gravity.CENTER).apply {
      background = context.roundedBackground(Palette.surface1, Radius.XS)
      contentDescription = letter.toString()
      isClickable = true
      isFocusable = true
      asButton()
      guardAgainstOverlays()
      testId("word-key-$letter")
      setOnClickListener { typed(letter) }
    }

  private fun deleteKey(): View =
    FrameLayout(context).apply {
      background = context.roundedBackground(Palette.surface1, Radius.XS)
      addView(GlyphView(context, Glyph.Backspace, Palette.textPrimary, Sizes.ICON_MD), FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER))
      contentDescription = Copy.DELETE
      isClickable = true
      isFocusable = true
      asButton()
      guardAgainstOverlays()
      testId("word-key-${Copy.DELETE}")
      setOnClickListener {
        val current = picker ?: return@setOnClickListener
        current.backspace()
        message.text = ""
        refresh()
      }
    }

  private fun typed(letter: Char) {
    val current = picker ?: return
    // Typing on past a full twelve starts a twenty-four word phrase; after choosing a word to
    // change, typing replaces that word instead.
    if (!tapped && current.prefix.isEmpty() && current.selected == current.wordCount - 1) current.extendIfComplete()
    current.type(letter)
    message.text = ""
    refresh()
  }

  private fun choose(word: Int) {
    val current = picker ?: return
    val before = current.selected
    current.choose(word)
    tapped = false
    refresh(pop = before..before)
  }

  private fun paste() {
    val current = picker ?: return
    val words = lookup ?: return
    val clipboard = context.getSystemService(ClipboardManager::class.java) ?: return
    val text = clipboard.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(context)?.toString().orEmpty()
    // Whatever it was, it leaves the clipboard; only recognised words reach the screen.
    when (val parsed = PhraseParser.parse(text, words)) {
      is PhraseParse.Parsed -> {
        current.fill(parsed.indices)
        tapped = false
        message.text = ""
        clearClipboard(clipboard)
        performHapticFeedback(HapticFeedbackConstants.CONFIRM.takeIf { Build.VERSION.SDK_INT >= Build.VERSION_CODES.R } ?: HapticFeedbackConstants.VIRTUAL_KEY)
        refresh(pop = 0 until current.wordCount)
      }
      PhraseParse.UnsupportedLength -> fail(Copy.UNSUPPORTED_LENGTH, clipboard)
      PhraseParse.NotAPhrase -> fail(Copy.PASTE_NOT_PHRASE, clipboard)
    }
  }

  private fun fail(text: String, clipboard: ClipboardManager) {
    clearClipboard(clipboard)
    message.text = text
    message.announceForAccessibility(text)
    boxFrame.shake(Springs.shakeField)
  }

  private fun clearClipboard(clipboard: ClipboardManager) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) clipboard.clearPrimaryClip() else clipboard.setPrimaryClip(ClipData.newPlainText("", ""))
  }

  /** Draws the chips and suggestions; the chips at [pop] are new and pop in on the bouncy spring. */
  private fun refresh(pop: IntRange? = null) {
    val current = picker ?: return
    val words = lookup ?: return
    box.removeAllViews()
    var shown = 0
    for (position in 0 until current.wordCount) {
      val word = current.slot(position)
      val typing = position == current.selected && current.prefix.isNotEmpty()
      if (word == PhrasePicker.EMPTY && !typing) continue
      val label = if (word != PhrasePicker.EMPTY) words.word(word) else current.prefix
      val chip = chip(position, label, selected = position == current.selected && (typing || tapped), typing = word == PhrasePicker.EMPTY)
      box.addView(chip)
      shown += 1
      if (pop != null && position in pop) popIn(chip, (position - pop.first) * POP_STAGGER_MILLIS)
    }
    empty.visibility = if (shown == 0) View.VISIBLE else View.GONE
    suggestionRow.removeAllViews()
    current.suggestions.forEach { word ->
      suggestionRow.addView(
        context.text(words.word(word), 16f, gravity = Gravity.CENTER).apply {
          background = context.roundedBackground(Palette.surface2, Radius.FULL)
          setPadding(context.dp(Space.S4), 0, context.dp(Space.S4), 0)
          minHeight = context.dp(Sizes.TOUCH_MIN)
          isClickable = true
          isFocusable = true
          asButton()
          guardAgainstOverlays()
          testId("word-suggestion-${words.word(word)}")
          setOnClickListener { choose(word) }
        },
        LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginEnd = context.dp(Space.S2) },
      )
    }
    count.text = Copy.phraseCount(current.filled, current.wordCount)
    report(current.filled, current.wordCount)
  }

  private fun chip(position: Int, label: String, selected: Boolean, typing: Boolean): View =
    LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      minimumHeight = context.dp(CHIP_HEIGHT)
      setPadding(context.dp(CHIP_PAD), 0, context.dp(CHIP_PAD), 0)
      background = context.roundedBackground(Palette.surface3, CHIP_RADIUS, if (selected) Palette.textSecondary else null)
      addView(context.text("${position + 1}", 11.5f, Palette.textTertiary))
      addView(context.text(label, 14.5f).spaced(start = Space.S1_5).apply { guardAgainstOverlays() })
      isClickable = true
      isFocusable = true
      asButton()
      guardAgainstOverlays()
      // The word is on screen for the person; a screen reader gets its place and state, not the word.
      contentDescription = if (typing) Copy.wordTyping(position + 1) else Copy.wordFilled(position + 1)
      setOnClickListener {
        picker?.select(position)
        tapped = true
        refresh()
      }
    }

  private fun popIn(view: View, delayMillis: Long) {
    if (context.reducedMotion()) return
    view.alpha = 0f
    view.scaleX = POP_FROM
    view.scaleY = POP_FROM
    view.postDelayed({
      view.alpha = 1f
      view.spring(DynamicAnimation.SCALE_X, 1f, Springs.bouncy)
      view.spring(DynamicAnimation.SCALE_Y, 1f, Springs.bouncy)
    }, delayMillis)
  }

  private fun report(filled: Int, size: Int) {
    latest = filled to size
    emit()
  }

  /** The height the page must give the field, in points, measured at the width it was given. */
  private fun contentHeight(): Int {
    if (width <= 0) return 0
    column.measure(MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED))
    return (column.measuredHeight / resources.displayMetrics.density).roundToInt()
  }

  private fun emit() {
    val (filled, size) = latest
    val height = contentHeight()
    val state = Triple(filled, size, height)
    if (reported == state) return
    reported = state
    onState(mapOf("count" to filled, "size" to size, "complete" to (filled == size), "height" to height))
  }

  override fun onSizeChanged(width: Int, height: Int, oldWidth: Int, oldHeight: Int) {
    super.onSizeChanged(width, height, oldWidth, oldHeight)
    if (picker != null) emit()
  }

  override fun takePacked(): ByteArray? = picker?.packed()

  override fun showChecksumError() {
    post {
      message.text = Copy.BAD_CHECKSUM
      message.announceForAccessibility(Copy.BAD_CHECKSUM)
      boxFrame.shake(Springs.shakeField)
      performHapticFeedback(if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) HapticFeedbackConstants.REJECT else HapticFeedbackConstants.LONG_PRESS)
    }
  }

  override fun wipe() {
    post {
      picker?.wipe()
      box.removeAllViews()
      reported = Triple(-1, -1, -1)
      refresh()
    }
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    val activity = appContext.currentActivity ?: return
    secured = activity
    ScreenSecurity.fieldShown(activity)
    ScreenSecurity.phraseShown(activity)
  }

  override fun onDetachedFromWindow() {
    secured?.let {
      ScreenSecurity.phraseHidden(it)
      ScreenSecurity.fieldHidden(it)
    }
    secured = null
    super.onDetachedFromWindow()
  }

  internal fun destroy() {
    host?.detachPhrase(this)
    picker?.wipe()
    box.removeAllViews()
  }

  private companion object {
    const val KEY = 34
    const val WIDE_KEY = 48
    const val BOX_RADIUS = 24
    const val BOX_MIN_HEIGHT = 150
    const val CHIP_HEIGHT = 32
    const val CHIP_PAD = 11
    const val CHIP_RADIUS = 16
    const val POP_FROM = 0.6f
    const val POP_STAGGER_MILLIS = 28L
  }
}

/** Lays chips out left to right and wraps them, with the design's six-point gap. */
internal class ChipFlow(context: Context) : ViewGroup(context) {
  private val gap = context.dp(Space.S1_5)

  override fun onMeasure(widthSpec: Int, heightSpec: Int) {
    val width = MeasureSpec.getSize(widthSpec)
    var x = 0
    var y = 0
    var lineHeight = 0
    for (index in 0 until childCount) {
      val child = getChildAt(index)
      child.measure(MeasureSpec.makeMeasureSpec(width, MeasureSpec.AT_MOST), MeasureSpec.UNSPECIFIED)
      if (x > 0 && x + child.measuredWidth > width) {
        x = 0
        y += lineHeight + gap
        lineHeight = 0
      }
      x += child.measuredWidth + gap
      lineHeight = maxOf(lineHeight, child.measuredHeight)
    }
    setMeasuredDimension(width, y + lineHeight)
  }

  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
    val width = r - l
    var x = 0
    var y = 0
    var lineHeight = 0
    for (index in 0 until childCount) {
      val child = getChildAt(index)
      if (x > 0 && x + child.measuredWidth > width) {
        x = 0
        y += lineHeight + gap
        lineHeight = 0
      }
      child.layout(x, y, x + child.measuredWidth, y + child.measuredHeight)
      x += child.measuredWidth + gap
      lineHeight = maxOf(lineHeight, child.measuredHeight)
    }
  }
}
