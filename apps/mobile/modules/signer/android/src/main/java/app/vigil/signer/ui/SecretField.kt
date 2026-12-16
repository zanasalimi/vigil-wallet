package app.vigil.signer.ui

import android.content.Context
import android.os.Build
import android.provider.Settings
import android.text.Editable
import android.text.InputFilter
import android.content.res.ColorStateList
import android.text.InputType
import android.text.TextUtils
import android.text.TextWatcher
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.text.method.PasswordTransformationMethod
import android.view.ActionMode
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.Menu
import android.view.MenuItem
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import app.vigil.signer.logic.AttemptSchedule
import app.vigil.signer.logic.InputMethod
import app.vigil.signer.logic.KeyboardCheck
import app.vigil.signer.logic.PasswordCheck
import app.vigil.signer.logic.PasswordRules
import app.vigil.signer.logic.PasswordStrength
import app.vigil.signer.logic.SecretPurpose
import app.vigil.signer.logic.SubmitLabel

/** What the field shows below the entry after a submit, or while one runs. */
internal sealed interface FieldState {
  data object Idle : FieldState

  data object Busy : FieldState

  data class Wrong(val triesLeft: Int?) : FieldState

  /** Entry is off and [remainingMillis] counts down in the field itself. */
  data class LockedOut(val remainingMillis: () -> Long) : FieldState

  data class Message(val text: String) : FieldState
}

/**
 * How typed text becomes bytes. A password goes through the core's normalisation; the backup
 * password keeps its existing 7-bit ASCII bytes, which every backup file was written with.
 */
internal enum class SecretEncoding { Password, Ascii }

/** What the field needs from the core, so it never decides a rule itself. */
internal interface SecretRules {
  /** NFC UTF-8 bytes of [text], owned by the caller; null when the core cannot do it. */
  fun normalise(text: String): ByteArray?

  /** The core's answer to whether these bytes may be set as a new password. */
  fun settable(password: ByteArray): Boolean
}

/**
 * The password field used everywhere a password is typed: the lock screen, setting and changing
 * the password, the second password, the signing fallback and erase. It owns the characters.
 * They are copied out of the text field into a char array on submit, turned into bytes by
 * [SecretRules.normalise] or as ASCII, and handed to [onSubmit], which owns and wipes them. The
 * char array is wiped and the field cleared at once. Nothing about the text, not even its
 * length, leaves this view; [onEmptyChanged] tells only whether it is empty.
 *
 * The entry is a pill with a lock icon and a show/hide eye, and the label is its placeholder, as
 * in the design kit. With [inline] the submit is a round button beside the pill instead of a
 * wide button below it, which is how the lock screen draws it; the words about the outcome are
 * then the screen's own, so the field shows none.
 */
internal class SecretField(
  context: Context,
  private val purpose: SecretPurpose,
  label: String,
  submitLabel: SubmitLabel?,
  private val rules: SecretRules,
  private val encoding: SecretEncoding = SecretEncoding.Password,
  private val onSubmit: (ByteArray) -> Unit,
  private val onEmptyChanged: (Boolean) -> Unit = { },
  private val inline: Boolean = false,
) : LinearLayout(context) {
  private val keyboardWarning = keyboardWarning()
  private val field = SecretEditText(context)
  private val pill = LinearLayout(context)
  private val eyeGlyph = GlyphView(context, Glyph.Eye, Palette.textTertiary, Sizes.ICON_FIELD)
  private val toggle = FrameLayout(context)
  private val lengthRule = context.text("", Typography.callout.size, Palette.textSecondary)
  private val commonRule = context.text("", Typography.callout.size, Palette.textSecondary)
  private val meter = StrengthMeter(context)
  private val status = context.text("", Typography.callout.size, Palette.textSecondary)
  private val submitText = submitLabel?.text().orEmpty()
  private val submit: TextView? = submitLabel?.takeUnless { inline }?.let { context.primaryButton(submitText) { submitNow() } }
  private val goSpinner = ProgressBar(context)
  private var goGlyph: GlyphView? = null
  private val go: View? = submitLabel?.takeIf { inline }?.let { goButton(submitText) }
  private var focused = false
  private var errored = false
  private var state: FieldState = FieldState.Idle
  private var shown = false
  private var empty = true
  private var spokenStrength: PasswordStrength? = null

  private val hideAgain = Runnable { setShown(false) }
  private val checkRules = Runnable { refreshRules() }
  private val busyLabel = Runnable { if (state == FieldState.Busy) submit?.text = Copy.PASSWORD_VERIFYING }
  private val ticker = object : Runnable {
    override fun run() {
      val locked = state as? FieldState.LockedOut ?: return
      val remaining = locked.remainingMillis()
      if (remaining <= 0) {
        render(FieldState.Idle)
      } else {
        status.text = Copy.passwordLockedBody(AttemptSchedule.countdown(remaining))
        status.postDelayed(this, TICK_MILLIS)
      }
    }
  }

  init {
    orientation = VERTICAL
    // The pill shakes sideways and must not be cut off at the edge of this view.
    clipChildren = false
    addView(keyboardWarning.spaced(bottom = Space.S3))
    addView(fieldRow(label))
    if (purpose.choosesPassword) {
      addView(lengthRule.spaced(top = Space.S3))
      addView(commonRule.spaced(top = Space.S1))
      addView(meter.spaced(top = Space.S3))
    }
    addView(status.spaced(top = Space.S2))
    if (inline) status.visibility = View.GONE
    submit?.let { addView(it.spaced(top = Space.S4)) }
    if (purpose.choosesPassword) status.text = Copy.PASSWORD_PASTE_OFF
    refreshRules()
  }

  /** Puts the cursor in the field and opens the keyboard. */
  fun focus() {
    field.requestFocus()
    context.getSystemService(InputMethodManager::class.java)?.showSoftInput(field, InputMethodManager.SHOW_IMPLICIT)
  }

  fun setLabel(text: String) {
    field.hint = text
    field.contentDescription = text
    clear()
  }

  fun render(next: FieldState) {
    state = next
    status.removeCallbacks(ticker)
    removeCallbacks(busyLabel)
    val enabled = next !is FieldState.LockedOut && next != FieldState.Busy
    field.isEnabled = enabled
    submit?.isEnabled = enabled
    submit?.alpha = if (enabled) 1f else Sizes.DISABLED_ALPHA
    go?.isEnabled = enabled
    go?.alpha = if (enabled || next == FieldState.Busy) 1f else Sizes.DISABLED_ALPHA
    goSpinner.visibility = if (next == FieldState.Busy) View.VISIBLE else View.GONE
    goGlyph?.visibility = if (next == FieldState.Busy) View.INVISIBLE else View.VISIBLE
    // On the lock screen the whole block is dimmed by the screen while locked out.
    pill.alpha = if (next is FieldState.LockedOut && !inline) Sizes.DISABLED_ALPHA else 1f
    errored = next is FieldState.Wrong
    drawPill()
    when (next) {
      FieldState.Idle -> {
        status.text = if (purpose.choosesPassword) Copy.PASSWORD_PASTE_OFF else ""
        status.setTextColor(Palette.textSecondary)
      }
      FieldState.Busy -> postDelayed(busyLabel, BUSY_LABEL_DELAY_MILLIS)
      is FieldState.Wrong -> {
        val line = listOfNotNull(Copy.PASSWORD_WRONG, next.triesLeft?.let(Copy::passwordTriesLeft)).joinToString(" ")
        showError(line)
        clear()
      }
      is FieldState.LockedOut -> {
        status.setTextColor(Palette.danger)
        clear()
        ticker.run()
        announceForAccessibility(Copy.PASSWORD_LOCKED_TITLE)
      }
      is FieldState.Message -> {
        showError(next.text)
        clear()
      }
    }
    if (next != FieldState.Busy) submit?.text = submitText
  }

  private fun showError(line: String) {
    status.text = line
    status.setTextColor(Palette.danger)
    errored = true
    drawPill()
    pill.shake(Springs.shakeField)
    reject()
    announceForAccessibility(line)
    field.requestFocus()
  }

  /** Empties the field and hides any shown text. The field's own buffer cannot be overwritten in place. */
  fun clear() {
    field.text?.clear()
    setShown(false)
  }

  /** Hides shown text, as when the app goes to the background or locks. */
  fun hideText() = setShown(false)

  override fun onWindowFocusChanged(hasWindowFocus: Boolean) {
    super.onWindowFocusChanged(hasWindowFocus)
    if (hasWindowFocus) checkKeyboard()
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    checkKeyboard()
  }

  override fun onDetachedFromWindow() {
    clear()
    removeCallbacks(hideAgain)
    removeCallbacks(checkRules)
    removeCallbacks(busyLabel)
    status.removeCallbacks(ticker)
    super.onDetachedFromWindow()
  }

  private fun fieldRow(label: String): View {
    field.apply {
      // Password variation, no suggestions, and the keyboard asked not to learn from it.
      inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
      imeOptions = EditorInfo.IME_ACTION_DONE or EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING or EditorInfo.IME_FLAG_NO_EXTRACT_UI
      transformationMethod = PasswordTransformationMethod.getInstance()
      // The password input type switches to a monospaced face; the kit's field uses the UI face.
      typeface = Typeface.DEFAULT
      importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
      // A cap in characters; the byte cap is checked natively on submit.
      filters = arrayOf(InputFilter.LengthFilter(PasswordRules.MAX_BYTES))
      setTextColor(Palette.textPrimary)
      setHintTextColor(Palette.textTertiary)
      setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, Typography.headline.size)
      hint = label
      background = null
      setPadding(0, 0, 0, 0)
      gravity = Gravity.CENTER_VERTICAL
      contentDescription = label
      whiteCaret()
      onPasteRefused = { refusePaste() }
      setOnFocusChangeListener { _, hasFocus ->
        focused = hasFocus
        drawPill()
      }
      setOnEditorActionListener { _, _, _ ->
        submitNow()
        true
      }
      addTextChangedListener(object : TextWatcher {
        override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit

        override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
          // Typing again takes the red off, as in the kit.
          if (count > 0 && errored) {
            errored = false
            drawPill()
          }
        }

        override fun afterTextChanged(s: Editable?) {
          val nowEmpty = s.isNullOrEmpty()
          if (nowEmpty != empty) {
            empty = nowEmpty
            onEmptyChanged(nowEmpty)
          }
          if (purpose.choosesPassword) {
            removeCallbacks(checkRules)
            postDelayed(checkRules, RULES_DELAY_MILLIS)
          }
        }
      })
    }
    toggle.apply {
      isClickable = true
      isFocusable = true
      contentDescription = Copy.PASSWORD_SHOW
      asButton()
      setOnClickListener { setShown(!shown) }
      addView(eyeGlyph, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER))
    }
    pill.apply {
      orientation = HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      minimumHeight = context.dp(Sizes.FIELD_PILL)
      // Tapping anywhere on the pill types into it, as a label would in the kit.
      isClickable = true
      setOnClickListener { focus() }
      setPadding(context.dp(Space.S5), 0, context.dp(Space.S1), 0)
      addView(GlyphView(context, Glyph.Lock, Palette.textTertiary, Sizes.ICON_FIELD))
      addView(field, LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply { marginStart = context.dp(Space.S2_5) })
      addView(toggle, LayoutParams(context.dp(Sizes.TOUCH_MIN), context.dp(Sizes.TOUCH_MIN)).apply { marginStart = context.dp(Space.S2_5) })
    }
    drawPill()
    val goButton = go ?: return pill
    return LinearLayout(context).apply {
      orientation = HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      clipChildren = false
      addView(pill, LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
      addView(goButton, LayoutParams(context.dp(Sizes.FIELD_PILL), context.dp(Sizes.FIELD_PILL)).apply { marginStart = context.dp(Space.S2_5) })
    }
  }

  // Round, white, with a chevron: the kit's go button. It is named for what it does, not for its shape.
  private fun goButton(name: String): View =
    FrameLayout(context).apply {
      background = GradientDrawable().apply {
        shape = GradientDrawable.OVAL
        setColor(Palette.actionPrimary)
      }
      isClickable = true
      isFocusable = true
      contentDescription = name
      asButton()
      setOnClickListener { submitNow() }
      val glyph = GlyphView(context, Glyph.ChevronRight, Palette.onPrimary, Sizes.ICON_FIELD)
      goGlyph = glyph
      addView(glyph, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER))
      goSpinner.apply {
        isIndeterminate = true
        indeterminateTintList = ColorStateList.valueOf(Palette.onPrimary)
        visibility = View.GONE
      }
      addView(goSpinner, FrameLayout.LayoutParams(context.dp(Sizes.ICON_FIELD), context.dp(Sizes.ICON_FIELD), Gravity.CENTER))
    }

  // Raised while focused, red with a ring after a miss; the ring sits inside the pill so nothing grows.
  private fun drawPill() {
    val fill = when {
      errored -> Palette.dangerBackground
      focused -> Palette.surface2
      else -> Palette.surface1
    }
    pill.background = GradientDrawable().apply {
      setColor(fill)
      cornerRadius = context.dp(Sizes.FIELD_PILL).toFloat()
      if (errored) setStroke((context.resources.displayMetrics.density * ERROR_RING).toInt(), Palette.danger)
    }
  }

  private fun EditText.whiteCaret() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
    textCursorDrawable = GradientDrawable().apply {
      setColor(Palette.textPrimary)
      setSize(context.dp(CARET_WIDTH), 0)
    }
  }

  private fun setShown(show: Boolean) {
    shown = show
    removeCallbacks(hideAgain)
    val selection = field.selectionEnd
    field.transformationMethod = if (show) null else PasswordTransformationMethod.getInstance()
    if (selection >= 0) field.setSelection(selection.coerceAtMost(field.length()))
    eyeGlyph.glyph = if (show) Glyph.EyeOff else Glyph.Eye
    toggle.contentDescription = if (show) Copy.PASSWORD_HIDE else Copy.PASSWORD_SHOW
    if (show) postDelayed(hideAgain, SHOWN_MILLIS)
  }

  private fun submitNow() {
    if (!field.isEnabled) return
    val editable = field.text ?: return
    if (editable.isEmpty()) return
    val bytes = readOut(editable) ?: run {
      render(FieldState.Message(Copy.PASSWORD_FAILED))
      return
    }
    clear()
    render(FieldState.Busy)
    onSubmit(bytes)
  }

  /**
   * Copies the field into a char array and from there into bytes. The array is wiped here; the
   * String the core's normaliser takes is an immutable copy that is dropped straight away.
   */
  private fun readOut(editable: Editable): ByteArray? {
    val chars = CharArray(editable.length)
    TextUtils.getChars(editable, 0, editable.length, chars, 0)
    editable.clear()
    return try {
      when (encoding) {
        SecretEncoding.Password -> rules.normalise(String(chars))
        // Characters outside 7-bit ASCII give an empty result, which the backup rules refuse.
        SecretEncoding.Ascii -> if (chars.any { it.code > MAX_ASCII }) ByteArray(0) else ByteArray(chars.size) { chars[it].code.toByte() }
      }
    } finally {
      chars.fill('\u0000')
    }
  }

  // The rule lines and meter, from the core's own check. Skipped outside the length range,
  // where the core would refuse anyway.
  private fun refreshRules() {
    if (!purpose.choosesPassword) return
    val editable = field.text
    val length = editable?.length ?: 0
    val chars = CharArray(length)
    if (editable != null) TextUtils.getChars(editable, 0, length, chars, 0)
    try {
      val count = PasswordRules.characters(chars, length)
      val settable = PasswordRules.lengthInRange(count) && settableNow(chars)
      showRules(PasswordRules.check(chars, length, settable))
    } finally {
      chars.fill('\u0000')
    }
  }

  private fun settableNow(chars: CharArray): Boolean {
    val bytes = rules.normalise(String(chars)) ?: return false
    return try {
      rules.settable(bytes)
    } finally {
      bytes.fill(0)
    }
  }

  private fun showRules(check: PasswordCheck) {
    ruleLine(lengthRule, Copy.PASSWORD_RULE_LENGTH, check.longEnough)
    ruleLine(commonRule, Copy.PASSWORD_RULE_COMMON, check.notCommon)
    meter.strength = if (empty) null else check.strength
    val strength = meter.strength
    if (strength != null && strength != spokenStrength) {
      spokenStrength = strength
      meter.announceForAccessibility(Copy.passwordStrengthSpoken(strength.word()))
    }
    if (state == FieldState.Idle) {
      status.text = if (check.acceptable && check.strength == PasswordStrength.Weak) Copy.PASSWORD_WEAK_HINT else Copy.PASSWORD_PASTE_OFF
    }
  }

  private fun ruleLine(view: TextView, rule: String, met: Boolean) {
    view.text = "${if (met) "✓" else "○"}  $rule"
    view.setTextColor(if (met) Palette.textPrimary else Palette.textSecondary)
    view.contentDescription = "${if (met) Copy.PASSWORD_RULE_MET else Copy.PASSWORD_RULE_UNMET}, $rule"
  }

  private fun refusePaste() {
    status.text = Copy.PASSWORD_PASTE_OFF
    status.setTextColor(Palette.textSecondary)
    announceForAccessibility(Copy.PASSWORD_PASTE_OFF)
  }

  private fun reject() {
    val constant = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) HapticFeedbackConstants.REJECT else HapticFeedbackConstants.LONG_PRESS
    performHapticFeedback(constant)
  }

  // Re-read whenever the window regains focus, which is how a return from the keyboard picker arrives.
  private fun checkKeyboard() {
    val manager = context.getSystemService(InputMethodManager::class.java)
    val enabled = manager?.enabledInputMethodList.orEmpty().map {
      InputMethod(it.id, it.serviceInfo?.applicationInfo?.flags ?: 0)
    }
    val defaultId = Settings.Secure.getString(context.contentResolver, Settings.Secure.DEFAULT_INPUT_METHOD)
    val warn = !KeyboardCheck.isSystem(defaultId, enabled)
    val wasShown = keyboardWarning.visibility == View.VISIBLE
    keyboardWarning.visibility = if (warn) View.VISIBLE else View.GONE
    if (warn && !wasShown) keyboardWarning.announceForAccessibility(Copy.WORDS_KEYBOARD_THIRD_PARTY)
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
      orientation = VERTICAL
      visibility = View.GONE
      background = context.roundedBackground(Palette.warningBackground, Radius.SM)
      setPadding(context.dp(Space.S4), context.dp(Space.S3), context.dp(Space.S4), context.dp(Space.S1))
      addView(context.text("!  ${Copy.WORDS_KEYBOARD_THIRD_PARTY}", Typography.callout.size, Palette.textPrimary))
      addView(change)
    }
  }

  private companion object {
    const val ERROR_RING = 1.5f
    const val CARET_WIDTH = 2
    const val SHOWN_MILLIS = 10_000L
    const val RULES_DELAY_MILLIS = 150L
    const val BUSY_LABEL_DELAY_MILLIS = 300L
    const val TICK_MILLIS = 250L
    const val MAX_ASCII = 0x7e
  }
}

internal fun SubmitLabel.text(): String =
  when (this) {
    SubmitLabel.Unlock -> Copy.PASSWORD_SUBMIT_UNLOCK
    SubmitLabel.Continue -> Copy.PASSWORD_SUBMIT_CONTINUE
    SubmitLabel.Next -> Copy.PASSWORD_SUBMIT_NEXT
    SubmitLabel.Done -> Copy.PASSWORD_SUBMIT_DONE
    SubmitLabel.Erase -> Copy.PASSWORD_SUBMIT_ERASE
  }

internal fun PasswordStrength.word(): String =
  when (this) {
    PasswordStrength.TooShort -> Copy.PASSWORD_STRENGTH_TOO_SHORT
    PasswordStrength.Weak -> Copy.PASSWORD_STRENGTH_WEAK
    PasswordStrength.Okay -> Copy.PASSWORD_STRENGTH_OKAY
    PasswordStrength.Strong -> Copy.PASSWORD_STRENGTH_STRONG
  }

/**
 * An EditText that will not paste, copy or cut, and offers no selection or insertion menu, so a
 * password never goes through the clipboard in either direction.
 */
private class SecretEditText(context: Context) : EditText(context) {
  var onPasteRefused: () -> Unit = { }

  init {
    isLongClickable = false
    setTextIsSelectable(false)
    customSelectionActionModeCallback = NoMenu
    customInsertionActionModeCallback = NoMenu
  }

  override fun onTextContextMenuItem(id: Int): Boolean {
    if (id in REFUSED) {
      if (id == android.R.id.paste || id == android.R.id.pasteAsPlainText) onPasteRefused()
      return false
    }
    return super.onTextContextMenuItem(id)
  }

  override fun isSuggestionsEnabled(): Boolean = false

  private object NoMenu : ActionMode.Callback {
    override fun onCreateActionMode(mode: ActionMode?, menu: Menu?): Boolean = false

    override fun onPrepareActionMode(mode: ActionMode?, menu: Menu?): Boolean = false

    override fun onActionItemClicked(mode: ActionMode?, item: MenuItem?): Boolean = false

    override fun onDestroyActionMode(mode: ActionMode?) = Unit
  }

  private companion object {
    val REFUSED = setOf(
      android.R.id.paste,
      android.R.id.pasteAsPlainText,
      android.R.id.copy,
      android.R.id.cut,
      android.R.id.selectAll,
      android.R.id.autofill,
      android.R.id.shareText,
    )
  }
}

/** Four segments, a word and a glyph, so the strength never rests on colour alone. */
private class StrengthMeter(context: Context) : LinearLayout(context) {
  private val segments = List(SEGMENTS) { View(context) }
  private val word = context.text("", Typography.footnote.size, Palette.textSecondary)

  var strength: PasswordStrength? = null
    set(value) {
      field = value
      val filled = value?.let { it.ordinal + 1 } ?: 0
      val colour = when (value) {
        PasswordStrength.TooShort, PasswordStrength.Weak -> Palette.danger
        PasswordStrength.Okay -> Palette.warning
        PasswordStrength.Strong -> Palette.safe
        null -> Palette.surface4
      }
      segments.forEachIndexed { index, segment ->
        segment.background = context.roundedBackground(if (index < filled) colour else Palette.surface4, Radius.XS)
      }
      word.text = value?.let { "${it.glyph()}  ${it.word()}" }.orEmpty()
      contentDescription = value?.let { Copy.passwordStrengthSpoken(it.word()) }
    }

  init {
    orientation = HORIZONTAL
    gravity = Gravity.CENTER_VERTICAL
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
    segments.forEachIndexed { index, segment ->
      val params = LayoutParams(0, context.dp(SEGMENT_HEIGHT), 1f)
      if (index > 0) params.marginStart = context.dp(Space.S1)
      addView(segment, params)
    }
    addView(word.spaced(start = Space.S3))
    strength = null
  }

  private fun PasswordStrength.glyph(): String =
    when (this) {
      PasswordStrength.TooShort, PasswordStrength.Weak -> "!"
      PasswordStrength.Okay -> "✓"
      PasswordStrength.Strong -> "✓✓"
    }

  private companion object {
    const val SEGMENTS = 4
    const val SEGMENT_HEIGHT = 4
  }
}
