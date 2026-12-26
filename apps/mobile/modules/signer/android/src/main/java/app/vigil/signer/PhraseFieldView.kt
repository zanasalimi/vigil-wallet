package app.vigil.signer

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Build
import android.view.Gravity
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.view.ActionMode
import android.view.HapticFeedbackConstants
import android.view.KeyEvent
import android.view.Menu
import android.view.MenuItem
import android.view.View
import android.view.ViewGroup
import android.provider.Settings
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputConnectionWrapper
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import androidx.dynamicanimation.animation.DynamicAnimation
import app.vigil.signer.logic.InputMethod
import app.vigil.signer.logic.KeyboardCheck
import app.vigil.signer.logic.PhraseEntry
import app.vigil.signer.logic.WordLookup
import app.vigil.signer.ui.ButtonKind
import app.vigil.signer.ui.ButtonSize
import app.vigil.signer.ui.Copy
import app.vigil.signer.ui.Glyph
import app.vigil.signer.ui.GlyphView
import app.vigil.signer.ui.Palette
import app.vigil.signer.ui.Typography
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
 * of numbered chips with one entry among them, a Paste pill and "n / 12 words". A space, return or
 * a tapped suggestion turns the entry into a chip. The entry asks the keyboard for no suggestions
 * and no learning, and Paste clears the clipboard. JavaScript learns only how many words there
 * are, never which.
 */
class PhraseFieldView(context: Context, appContext: AppContext) : ExpoView(context, appContext), PhraseSource {
  private val onState by EventDispatcher()

  internal var host: PhraseHost? = null

  private var entry: PhraseEntry? = null
  private var lookup: WordLookup? = null
  private val box = ChipFlow(context)
  private val field = EntryEditText(context)
  private val count = context.text("", 14f, Palette.textSecondary)
  private var revealMessage = false
  private val message = context.text("", 14f, Palette.danger)
  private val suggestionRow = LinearLayout(context).apply { orientation = LinearLayout.HORIZONTAL }
  private val boxFrame = FrameLayout(context)
  private val keyboardWarning = keyboardWarning()
  private var secured: Activity? = null
  private var reported = Triple(-1, -1, -1)
  private var latest = 0 to 12
  private val column = LinearLayout(context)

  // A short note from the last paste or a rejected phrase; cleared by the next edit.
  private var notice = ""
  private var syncing = false
  private var shownChips = 0

  override val shouldUseAndroidLayout = true

  init {
    // The box shakes sideways past its own edge.
    clipChildren = false
    guardAgainstOverlays()
  }

  /** Builds the field once the signer is known. */
  internal fun build() {
    val source = host ?: return
    if (entry != null) return
    lookup = source.lookup
    entry = PhraseEntry(source.lookup)
    removeAllViews()
    val paste = context.pillButton(Copy.PASTE, ButtonKind.Secondary, ButtonSize.Small, Glyph.Clipboard) { paste() }
    paste.contentDescription = Copy.PASTE
    count.accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
    message.accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
    configureField()
    box.addView(field, ViewGroup.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    boxFrame.apply {
      background = context.roundedBackground(Palette.surface1, BOX_RADIUS)
      setPadding(context.dp(Space.S3_5), context.dp(Space.S3_5), context.dp(Space.S3_5), context.dp(Space.S3_5))
      minimumHeight = context.dp(BOX_MIN_HEIGHT)
      addView(box, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
      // Any tap in the box that is not on a chip lands in the entry.
      setOnClickListener { focusField() }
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
      addView(suggestionRow.spaced(top = Space.S2))
      addView(row.spaced(top = Space.S3))
      addView(message.spaced(top = Space.S2))
      addView(keyboardWarning.spaced(top = Space.S3))
    }
    addView(column, LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    // The column also grows without a new word: chips wrapping, a notice, the keyboard warning.
    // The page is told after every layout so the bottom rows are never cut off.
    column.addOnLayoutChangeListener { _, _, top, _, bottom, _, oldTop, _, oldBottom ->
      if (bottom - top != oldBottom - oldTop) post { emit() }
      // A refused phrase is told under 24 chips, below the page's visible part while the keyboard
      // is up. Once the page has made room for the line, its scroll view is asked to show it.
      if (revealMessage && message.isShown && message.bottom <= bottom - top) {
        revealMessage = false
        message.requestRectangleOnScreen(android.graphics.Rect(0, 0, message.width, message.height), false)
      }
    }
    source.attachPhrase(this)
    refresh()
  }

  private fun configureField() {
    field.apply {
      // No suggestions, no learning, no autofill: the keyboard has no reason to remember a word.
      inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS or InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD
      imeOptions = EditorInfo.IME_ACTION_DONE or EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING or EditorInfo.IME_FLAG_NO_EXTRACT_UI
      importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
      isSingleLine = true
      background = null
      setPadding(context.dp(Space.S1), 0, 0, 0)
      gravity = Gravity.CENTER_VERTICAL
      setTextColor(Palette.textPrimary)
      setHintTextColor(Palette.textTertiary)
      setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 16f)
      minWidth = context.dp(ENTRY_MIN_WIDTH)
      minHeight = context.dp(CHIP_HEIGHT)
      guardAgainstOverlays()
      testId("phrase-entry")
      addTextChangedListener(object : TextWatcher {
        override fun beforeTextChanged(text: CharSequence?, start: Int, count: Int, after: Int) = Unit

        override fun onTextChanged(text: CharSequence?, start: Int, before: Int, count: Int) = Unit

        override fun afterTextChanged(edited: Editable?) {
          if (syncing || edited == null) return
          typedInto(edited)
        }
      })
      setOnEditorActionListener { _, _, _ ->
        commitEntry()
        true
      }
      onBackspaceWhenEmpty = { pullBack() }
      onPaste = { paste() }
    }
  }

  private fun focusField() {
    field.requestFocus()
    context.getSystemService(InputMethodManager::class.java)?.showSoftInput(field, 0)
  }

  /** The field's text changed: words end at whitespace, and what follows stays in the entry. */
  private fun typedInto(edited: Editable) {
    val current = entry ?: return
    val before = current.chipCount
    val remainder = current.onText(edited)
    if (remainder != edited.toString()) setFieldText(remainder)
    notice = ""
    refresh(grew = current.chipCount - before)
  }

  private fun commitEntry() {
    val current = entry ?: return
    val before = current.chipCount
    if (current.commit()) {
      setFieldText("")
      notice = ""
      refresh(grew = current.chipCount - before)
    }
  }

  private fun pullBack() {
    val current = entry ?: return
    if (!current.pullBack()) return
    setFieldText(current.draft)
    notice = ""
    refresh()
  }

  private fun setFieldText(text: String) {
    syncing = true
    field.setText(text)
    field.setSelection(text.length)
    syncing = false
  }

  private fun choose(word: Int) {
    val current = entry ?: return
    val before = current.chipCount
    current.accept(word)
    setFieldText("")
    notice = ""
    refresh(grew = current.chipCount - before)
  }

  private fun editChip(position: Int) {
    val current = entry ?: return
    current.edit(position)
    setFieldText(current.draft)
    notice = ""
    refresh()
    focusField()
  }

  private fun paste() {
    val current = entry ?: return
    val clipboard = context.getSystemService(ClipboardManager::class.java) ?: return
    val text = clipboard.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(context)?.toString().orEmpty()
    // Whatever it was, it leaves the clipboard.
    val outcome = current.paste(text)
    clearClipboard(clipboard)
    when (outcome) {
      PhraseEntry.Paste.Filled -> {
        notice = ""
        performHapticFeedback(HapticFeedbackConstants.CONFIRM.takeIf { Build.VERSION.SDK_INT >= Build.VERSION_CODES.R } ?: HapticFeedbackConstants.VIRTUAL_KEY)
      }
      PhraseEntry.Paste.UnsupportedLength -> fail(Copy.UNSUPPORTED_LENGTH)
      PhraseEntry.Paste.NotAPhrase -> fail(Copy.PASTE_NOT_PHRASE)
    }
    setFieldText("")
    refresh(grew = if (outcome == PhraseEntry.Paste.NotAPhrase) 0 else current.chipCount)
  }

  private fun fail(text: String) {
    notice = text
    message.announceForAccessibility(text)
    boxFrame.shake(Springs.shakeField)
  }

  private fun clearClipboard(clipboard: ClipboardManager) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) clipboard.clearPrimaryClip() else clipboard.setPrimaryClip(ClipData.newPlainText("", ""))
  }

  /** Draws the chips and suggestions; the last [grew] chips are new and pop in on the bouncy spring. */
  private fun refresh(grew: Int = 0) {
    val current = entry ?: return
    val words = lookup ?: return
    // The entry stays attached, so the keyboard stays up; the chips are laid around it.
    for (index in box.childCount - 1 downTo 0) {
      if (box.getChildAt(index) !== field) box.removeViewAt(index)
    }
    for (position in 0 until current.chipCount) {
      val chip = chip(position, current.chipText(position), current.isValid(position))
      box.addView(chip, if (position < current.insertAt) position else position + 1)
      if (position >= current.chipCount - grew) popIn(chip, (position - (current.chipCount - grew)) * POP_STAGGER_MILLIS)
    }
    shownChips = current.chipCount
    field.hint = if (current.chipCount == 0) Copy.PHRASE_EMPTY else ""
    field.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 16f)
    suggestionRow.removeAllViews()
    current.suggestions().forEach { word ->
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
    suggestionRow.visibility = if (suggestionRow.childCount == 0) View.GONE else View.VISIBLE
    val text = if (current.hasUnknownWord) Copy.PHRASE_BAD_WORD else notice
    if (message.text.toString() != text) {
      message.text = text
      if (text.isNotEmpty() && notice.isEmpty()) message.announceForAccessibility(text)
    }
    message.visibility = if (text.isEmpty()) View.GONE else View.VISIBLE
    count.text = Copy.phraseCount(current.filled, current.size)
    report(current.filled, current.size)
  }

  private fun chip(position: Int, label: String, valid: Boolean): View =
    LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      minimumHeight = context.dp(CHIP_HEIGHT)
      setPadding(context.dp(CHIP_PAD), 0, context.dp(CHIP_PAD), 0)
      background = context.roundedBackground(Palette.surface3, CHIP_RADIUS, if (valid) null else Palette.danger)
      addView(context.text("${position + 1}", 11.5f, Palette.textTertiary))
      addView(context.text(label, 14.5f, if (valid) Palette.textPrimary else Palette.danger).spaced(start = Space.S1_5).apply { guardAgainstOverlays() })
      isClickable = true
      isFocusable = true
      asButton()
      guardAgainstOverlays()
      contentDescription = if (valid) Copy.wordNamed(position + 1, label) else Copy.wordUnknown(position + 1, label)
      setOnClickListener { editChip(position) }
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
    if (entry != null) emit()
  }

  override fun takePacked(): ByteArray? = entry?.packed()

  override fun showChecksumError() {
    post {
      notice = Copy.BAD_CHECKSUM
      revealMessage = true
      refresh()
      message.announceForAccessibility(Copy.BAD_CHECKSUM)
      boxFrame.shake(Springs.shakeField)
      performHapticFeedback(if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) HapticFeedbackConstants.REJECT else HapticFeedbackConstants.LONG_PRESS)
    }
  }

  override fun wipe() {
    post {
      entry?.wipe()
      setFieldText("")
      notice = ""
      reported = Triple(-1, -1, -1)
      refresh()
    }
  }

  // Re-read when the window regains focus, which is how a return from the keyboard picker arrives.
  override fun onWindowFocusChanged(hasWindowFocus: Boolean) {
    super.onWindowFocusChanged(hasWindowFocus)
    if (hasWindowFocus) checkKeyboard()
  }

  private fun checkKeyboard() {
    val manager = context.getSystemService(InputMethodManager::class.java)
    val enabled = manager?.enabledInputMethodList.orEmpty().map {
      InputMethod(it.id, it.serviceInfo?.applicationInfo?.flags ?: 0)
    }
    val defaultId = Settings.Secure.getString(context.contentResolver, Settings.Secure.DEFAULT_INPUT_METHOD)
    val warn = !KeyboardCheck.isSystem(defaultId, enabled)
    val wasShown = keyboardWarning.visibility == View.VISIBLE
    keyboardWarning.visibility = if (warn) View.VISIBLE else View.GONE
    if (warn && !wasShown) keyboardWarning.announceForAccessibility(Copy.PHRASE_KEYBOARD_THIRD_PARTY)
    if (warn != wasShown) emit()
  }

  private fun keyboardWarning(): View {
    val change = context.text(Copy.WORDS_KEYBOARD_CHANGE, Typography.callout.size, Palette.warning, bold = true).apply {
      minHeight = context.dp(Sizes.TOUCH_MIN)
      gravity = Gravity.CENTER_VERTICAL
      isClickable = true
      isFocusable = true
      asButton()
      setOnClickListener { context.getSystemService(InputMethodManager::class.java)?.showInputMethodPicker() }
    }
    return LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      visibility = View.GONE
      background = context.roundedBackground(Palette.warningBackground, Radius.SM)
      setPadding(context.dp(Space.S4), context.dp(Space.S3), context.dp(Space.S4), context.dp(Space.S1))
      addView(context.text("!  ${Copy.PHRASE_KEYBOARD_THIRD_PARTY}", Typography.callout.size, Palette.textPrimary))
      addView(change)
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
    entry?.wipe()
    field.text?.clear()
  }

  private companion object {
    const val BOX_RADIUS = 24
    const val BOX_MIN_HEIGHT = 150
    const val CHIP_HEIGHT = 32
    const val CHIP_PAD = 11
    const val CHIP_RADIUS = 16
    const val ENTRY_MIN_WIDTH = 96
    const val POP_FROM = 0.6f
    const val POP_STAGGER_MILLIS = 28L
  }
}

/**
 * The entry among the chips. It offers no selection or insertion menu, so nothing but this page
 * receives the words, and it reports a backspace that has nothing left to delete, which some
 * keyboards send as a delete-around-cursor request instead of a key.
 */
internal class EntryEditText(context: Context) : EditText(context) {
  var onBackspaceWhenEmpty: () -> Unit = { }
  var onPaste: () -> Unit = { }

  init {
    setTextIsSelectable(false)
    customSelectionActionModeCallback = NoMenu
    customInsertionActionModeCallback = NoMenu
  }

  override fun isSuggestionsEnabled(): Boolean = false

  override fun onTextContextMenuItem(id: Int): Boolean {
    if (id == android.R.id.paste || id == android.R.id.pasteAsPlainText) {
      onPaste()
      return true
    }
    if (id == android.R.id.copy || id == android.R.id.cut || id == android.R.id.shareText || id == android.R.id.replaceText) return false
    return super.onTextContextMenuItem(id)
  }

  override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
    if (keyCode == KeyEvent.KEYCODE_DEL && text.isNullOrEmpty()) {
      onBackspaceWhenEmpty()
      return true
    }
    return super.onKeyDown(keyCode, event)
  }

  override fun onCreateInputConnection(outAttrs: EditorInfo): InputConnection? {
    val base = super.onCreateInputConnection(outAttrs) ?: return null
    return object : InputConnectionWrapper(base, true) {
      override fun deleteSurroundingText(beforeLength: Int, afterLength: Int): Boolean {
        if (beforeLength > 0 && text.isNullOrEmpty()) {
          onBackspaceWhenEmpty()
          return true
        }
        return super.deleteSurroundingText(beforeLength, afterLength)
      }

      override fun sendKeyEvent(event: KeyEvent): Boolean {
        if (event.keyCode == KeyEvent.KEYCODE_DEL && text.isNullOrEmpty()) {
          if (event.action == KeyEvent.ACTION_DOWN) onBackspaceWhenEmpty()
          return true
        }
        return super.sendKeyEvent(event)
      }
    }
  }

  private object NoMenu : ActionMode.Callback {
    override fun onCreateActionMode(mode: ActionMode?, menu: Menu?): Boolean = false

    override fun onPrepareActionMode(mode: ActionMode?, menu: Menu?): Boolean = false

    override fun onActionItemClicked(mode: ActionMode?, item: MenuItem?): Boolean = false

    override fun onDestroyActionMode(mode: ActionMode?) = Unit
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
