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
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import androidx.core.graphics.PathParser
import androidx.dynamicanimation.animation.FloatPropertyCompat
import androidx.dynamicanimation.animation.SpringAnimation
import androidx.dynamicanimation.animation.SpringForce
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
import app.vigil.signer.logic.BackupMeter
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

  /** The core's zxcvbn score of these bytes, 0 to 4, for the strength meter. */
  fun score(password: ByteArray): Int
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
 *
 * With [repeat] a second pill asks for the password again, and [onSubmitPair] gets both. The
 * entries are compared here, so a typo never reaches the core, and the submit stays off until the
 * rules are met. An error shows once, under the pair, after a submit, and goes when typing resumes.
 *
 * With [askCurrent] a pill for the current password sits above the pair, with its own error line
 * under it, and [onSubmitReplace] gets the current password and the new one. With [different] the
 * rule list adds that the password must differ from the main one; the field cannot tick it, since
 * it never holds the main password, so the core refuses a clash when the password is sealed.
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
  /** The backup password's strength, 0 to 4, each time the entry changes. */
  private val onScore: ((Int) -> Unit)? = null,
  private val inline: Boolean = false,
  private val repeat: Boolean = false,
  private val different: Boolean = false,
  private val askCurrent: Boolean = false,
  private val onSubmitPair: (ByteArray, ByteArray) -> Unit = { first, second ->
    first.fill(0)
    second.fill(0)
  },
  private val onSubmitReplace: (ByteArray, ByteArray) -> Unit = { current, next ->
    current.fill(0)
    next.fill(0)
  },
  /** A key field reports every change to its text, as bytes the receiver owns and wipes, so a window can check it as it is typed. */
  private val onKeyTyped: (ByteArray) -> Unit = { it.fill(0) },
) : LinearLayout(context) {
  private val keyboardWarning = keyboardWarning()
  private val current = if (askCurrent) Entry(Copy.PASSWORD_CURRENT, last = false) else null
  private val first = Entry(label, last = !repeat)
  private val second = if (repeat) Entry(Copy.PASSWORD_TYPE_AGAIN, last = true) else null
  private val entries = listOfNotNull(current, first, second)
  private val currentStatus = context.text("", Typography.footnote.size, Palette.danger).apply {
    // One line stays reserved while the error is empty, as the kit does, without a hidden glyph
    // for a screen reader to find.
    minLines = 1
    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
  }
  private val lengthRule = RuleRow(context, Copy.PASSWORD_RULE_LENGTH)
  private val commonRule = RuleRow(context, Copy.PASSWORD_RULE_COMMON)
  private val differentRule = RuleRow(context, Copy.PASSWORD_RULE_DIFFERENT, checkable = false)
  private val meter = StrengthMeter(context)
  private val status = context.text("", Typography.footnote.size, Palette.textSecondary)
  private val submitText = submitLabel?.text().orEmpty()
  private val submit: TextView? = submitLabel?.takeUnless { inline }?.let { context.primaryButton(submitText) { submitNow() } }
  private val goSpinner = ProgressBar(context)
  private var goGlyph: GlyphView? = null
  private val go: View? = submitLabel?.takeIf { inline }?.let { goButton(submitText) }
  private var state: FieldState = FieldState.Idle
  private var empty = true
  // A key waits for the window to say it checks out; a password is ready as soon as it is typed.
  private var ready = !repeat && purpose != SecretPurpose.ImportKey
  private var acceptable = false
  private var spokenStrength: PasswordStrength? = null
  private var clearing = false

  private val hideAgain = Runnable { hideText() }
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
    current?.let {
      addView(it.pill)
      addView(currentStatus.spaced(top = Space.S2, bottom = Space.S2, start = Space.S1))
    }
    addView(fieldRow())
    if (purpose.choosesPassword) {
      addView(meter.spaced(top = Space.S3))
      val rows = listOfNotNull(lengthRule, commonRule, differentRule.takeIf { different })
      val column = context.column(*rows.mapIndexed { index, row -> if (index < rows.lastIndex) row.spaced(bottom = RULE_GAP) else row }.toTypedArray())
      addView(column.spaced(top = Space.S3, bottom = if (repeat) Space.S4 else 0, start = Space.S1, end = Space.S1))
    }
    second?.let { addView(it.pill) }
    addView(status.spaced(top = Space.S2, start = Space.S1))
    if (inline) status.visibility = View.GONE
    submit?.let { addView(it.spaced(top = Space.S2)) }
    if (repeat) setReady(false)
    refreshRules()
  }

  /** Puts the cursor in the field and opens the keyboard. */
  fun focus() {
    val target = (current ?: first).field
    target.requestFocus()
    context.getSystemService(InputMethodManager::class.java)?.showSoftInput(target, InputMethodManager.SHOW_IMPLICIT)
  }

  /** For a window that draws its own submit button: lets the button's press through once the typed key checks out. */
  fun setSubmitReady(value: Boolean) = setReady(value)

  /** Puts pasted text at the cursor, as the system paste does, without the text passing anywhere else. */
  fun insert(text: CharSequence) {
    val editable = first.field.text ?: return
    val at = first.field.selectionEnd.coerceIn(0, editable.length)
    editable.insert(at, text)
  }

  fun setLabel(text: String) {
    first.field.hint = text
    first.field.contentDescription = text
    clear()
  }

  fun render(next: FieldState) {
    state = next
    status.removeCallbacks(ticker)
    removeCallbacks(busyLabel)
    val enabled = next !is FieldState.LockedOut && next != FieldState.Busy
    entries.forEach { it.field.isEnabled = enabled }
    val canSubmit = enabled && ready
    submit?.isEnabled = canSubmit
    submit?.alpha = if (canSubmit) 1f else Sizes.DISABLED_ALPHA
    go?.isEnabled = enabled
    go?.alpha = if (enabled || next == FieldState.Busy) 1f else Sizes.DISABLED_ALPHA
    goSpinner.visibility = if (next == FieldState.Busy) View.VISIBLE else View.GONE
    goGlyph?.visibility = if (next == FieldState.Busy) View.INVISIBLE else View.VISIBLE
    // On the lock screen the whole block is dimmed by the screen while locked out.
    entries.forEach { it.pill.alpha = if (next is FieldState.LockedOut && !inline) Sizes.DISABLED_ALPHA else 1f }
    entries.forEach { it.errored = false }
    currentStatus.text = ""
    status.setTextColor(Palette.textSecondary)
    when (next) {
      FieldState.Idle -> status.text = ""
      FieldState.Busy -> postDelayed(busyLabel, BUSY_LABEL_DELAY_MILLIS)
      is FieldState.Wrong -> {
        if (current != null) {
          showCurrentError(current)
        } else {
          val line = listOfNotNull(Copy.PASSWORD_WRONG, next.triesLeft?.let(Copy::passwordTriesLeft)).joinToString(" ")
          showError(first, line)
        }
        clear()
      }
      is FieldState.LockedOut -> {
        status.setTextColor(Palette.danger)
        clear()
        ticker.run()
        announceForAccessibility(Copy.PASSWORD_LOCKED_TITLE)
      }
      is FieldState.Message -> {
        // A typo in the repeat keeps both entries so it can be fixed; any other refusal empties them.
        val typo = next.text == Copy.PASSWORD_PAIR_MISMATCH
        showError(if (typo) second ?: first else first, next.text)
        if (!typo) clear()
      }
    }
    entries.forEach { it.draw() }
    if (next != FieldState.Busy) submit?.text = submitText
  }

  /** The step failed for a reason the screen words itself, so the field shows no message of its own. */
  fun renderQuiet() {
    render(FieldState.Idle)
    (current ?: first).field.requestFocus()
  }

  // The kit words a wrong current password under its own pill and rattles that pill alone.
  private fun showCurrentError(entry: Entry) {
    currentStatus.text = Copy.PASSWORD_NOT_CURRENT
    entry.errored = true
    entry.draw()
    entry.pill.shake(Springs.shakePin, kick = PIN_SHAKE_KICK)
    reject()
    announceForAccessibility(Copy.PASSWORD_NOT_CURRENT)
    entry.field.requestFocus()
  }

  private fun showError(entry: Entry, line: String) {
    status.text = line
    status.setTextColor(Palette.danger)
    entry.errored = true
    entry.draw()
    entry.pill.shake(Springs.shakePin, kick = PIN_SHAKE_KICK)
    reject()
    announceForAccessibility(line)
    entry.field.requestFocus()
  }

  /** Empties the field and hides any shown text. The field's own buffer cannot be overwritten in place. */
  fun clear() {
    // Emptying the field after an answer is not typing, so the eyes are not turned by it.
    clearing = true
    entries.forEach { it.field.text?.clear() }
    clearing = false
    hideText()
  }

  /** Hides shown text, as when the app goes to the background or locks. */
  fun hideText() {
    removeCallbacks(hideAgain)
    entries.forEach { it.setShown(false) }
  }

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

  private fun fieldRow(): View {
    val pillView = first.pill
    val goButton = go ?: return pillView
    return LinearLayout(context).apply {
      orientation = HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      clipChildren = false
      addView(pillView, LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
      addView(goButton, LayoutParams(context.dp(Sizes.FIELD_PILL), context.dp(Sizes.FIELD_PILL)).apply { marginStart = context.dp(Space.S2_5) })
    }
  }

  /** One pill: lock icon, the entry and the eye. */
  private inner class Entry(private val hint: String, last: Boolean) {
    val field = SecretEditText(context, allowPaste = purpose.allowsPaste)
    val pill = LinearLayout(context)
    var errored = false
    private var focused = false
    private var shown = false
    private val eyeGlyph = GlyphView(context, Glyph.Eye, Palette.textTertiary, Sizes.ICON_FIELD)
    private val eye = FrameLayout(context)
    private val showWord = if (purpose == SecretPurpose.ImportKey) Copy.IMPORT_KEY_SHOW else Copy.PASSWORD_SHOW
    private val hideWord = if (purpose == SecretPurpose.ImportKey) Copy.IMPORT_KEY_HIDE else Copy.PASSWORD_HIDE

    init {
      field.apply {
        // Password variation, no suggestions, and the keyboard asked not to learn from it.
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
        imeOptions = (if (last) EditorInfo.IME_ACTION_DONE else EditorInfo.IME_ACTION_NEXT) or EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING or EditorInfo.IME_FLAG_NO_EXTRACT_UI
        transformationMethod = PasswordTransformationMethod.getInstance()
        // The password input type switches to a monospaced face; the kit's field uses the UI face.
        typeface = Typeface.DEFAULT
        importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
        // A cap in characters; the byte cap is checked natively on submit.
        filters = arrayOf(InputFilter.LengthFilter(PasswordRules.MAX_BYTES))
        setTextColor(Palette.textPrimary)
        setHintTextColor(Palette.textTertiary)
        setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, Typography.headline.size)
        hint = this@Entry.hint
        background = null
        setPadding(0, 0, 0, 0)
        gravity = Gravity.CENTER_VERTICAL
        contentDescription = this@Entry.hint
        whiteCaret()
        onPasteRefused = { refusePaste() }
        setOnFocusChangeListener { _, hasFocus ->
          focused = hasFocus
          draw()
        }
        setOnEditorActionListener { _, _, _ ->
          if (last) submitNow() else entries.getOrNull(entries.indexOf(this@Entry) + 1)?.field?.requestFocus()
          true
        }
        addTextChangedListener(object : TextWatcher {
          override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit

          override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
            // Typing again takes the error away, as in the kit.
            if (count > 0 && entries.any { it.errored }) {
              entries.forEach { it.errored = false; it.draw() }
              status.text = ""
              currentStatus.text = ""
              status.setTextColor(Palette.textSecondary)
            }
          }

          override fun afterTextChanged(s: Editable?) {
            if (this@Entry === first) {
              val nowEmpty = s.isNullOrEmpty()
              if (nowEmpty != empty) {
                empty = nowEmpty
                onEmptyChanged(nowEmpty)
              }
            }
            // The lock screen's eyes follow the length, natively; the characters stay in this field.
            if (this@Entry === first && purpose == SecretPurpose.Unlock && !clearing) unlockGaze.typed(s?.length ?: 0)
            if (this@Entry === first && onScore != null) reportScore(s)
            if (this@Entry === first && purpose == SecretPurpose.ImportKey && s != null) readOut(s)?.let(onKeyTyped)
            if (purpose.choosesPassword) {
              removeCallbacks(checkRules)
              postDelayed(checkRules, RULES_DELAY_MILLIS)
            }
          }
        })
      }
      eye.apply {
        isClickable = true
        isFocusable = true
        contentDescription = showWord
        asButton()
        setOnClickListener {
          setShown(!shown)
          removeCallbacks(hideAgain)
          if (shown) postDelayed(hideAgain, SHOWN_MILLIS)
        }
        addView(eyeGlyph, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER))
      }
      pill.apply {
        orientation = HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        minimumHeight = context.dp(Sizes.FIELD_PILL)
        // Tapping anywhere on the pill types into it, as a label would in the kit.
        isClickable = true
        setOnClickListener {
          field.requestFocus()
          context.getSystemService(InputMethodManager::class.java)?.showSoftInput(field, InputMethodManager.SHOW_IMPLICIT)
        }
        setPadding(context.dp(Space.S5), 0, context.dp(Space.S1), 0)
        addView(GlyphView(context, if (purpose == SecretPurpose.ImportKey) Glyph.Key else Glyph.Lock, Palette.textTertiary, Sizes.ICON_FIELD))
        addView(field, LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply { marginStart = context.dp(Space.S2_5) })
        addView(eye, LayoutParams(context.dp(Sizes.TOUCH_MIN), context.dp(Sizes.TOUCH_MIN)).apply { marginStart = context.dp(Space.S2_5) })
      }
      draw()
    }

    fun setShown(show: Boolean) {
      shown = show
      val selection = field.selectionEnd
      field.transformationMethod = if (show) null else PasswordTransformationMethod.getInstance()
      if (selection >= 0) field.setSelection(selection.coerceAtMost(field.length()))
      eyeGlyph.glyph = if (show) Glyph.EyeOff else Glyph.Eye
      eye.contentDescription = if (show) hideWord else showWord
    }

    // Raised while focused, red with a ring after a miss; the ring sits inside the pill so nothing grows.
    fun draw() {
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

  private fun EditText.whiteCaret() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
    textCursorDrawable = GradientDrawable().apply {
      setColor(Palette.textPrimary)
      setSize(context.dp(CARET_WIDTH), 0)
    }
  }

  private fun setReady(value: Boolean) {
    ready = value
    val canSubmit = value && state != FieldState.Busy && state !is FieldState.LockedOut
    submit?.isEnabled = canSubmit
    submit?.alpha = if (canSubmit) 1f else Sizes.DISABLED_ALPHA
  }

  /** The page's own button was pressed: submit what is typed, as the field's own button would. */
  fun submit() = submitNow()

  private fun reportScore(editable: Editable?) {
    val length = editable?.length ?: 0
    val chars = CharArray(length)
    if (editable != null) TextUtils.getChars(editable, 0, length, chars, 0)
    try {
      onScore?.invoke(BackupMeter.score(chars, length))
    } finally {
      chars.fill('\u0000')
    }
  }

  private fun submitNow() {
    if (!first.field.isEnabled || !ready) return
    val firstText = first.field.text ?: return
    if (firstText.isEmpty()) return
    if (current != null && second != null) {
      submitReplace(current.field.text ?: return, firstText, second.field.text ?: return)
      return
    }
    if (second != null) {
      submitPair(firstText, second.field.text ?: return)
      return
    }
    val bytes = readOut(firstText) ?: run {
      render(FieldState.Message(Copy.PASSWORD_FAILED))
      return
    }
    clear()
    render(FieldState.Busy)
    onSubmit(bytes)
  }

  private fun submitPair(firstText: Editable, secondText: Editable) {
    if (!sameText(firstText, secondText)) {
      render(FieldState.Message(Copy.PASSWORD_PAIR_MISMATCH))
      return
    }
    val a = readOut(firstText)
    val b = readOut(secondText)
    if (a == null || b == null) {
      a?.fill(0)
      b?.fill(0)
      render(FieldState.Message(Copy.PASSWORD_FAILED))
      return
    }
    clear()
    render(FieldState.Busy)
    onSubmitPair(a, b)
  }

  private fun submitReplace(currentText: Editable, firstText: Editable, secondText: Editable) {
    if (currentText.isEmpty()) return
    if (!sameText(firstText, secondText)) {
      render(FieldState.Message(Copy.PASSWORD_PAIR_MISMATCH))
      return
    }
    val old = readOut(currentText)
    val next = readOut(firstText)
    if (old == null || next == null) {
      old?.fill(0)
      next?.fill(0)
      render(FieldState.Message(Copy.PASSWORD_FAILED))
      return
    }
    clear()
    render(FieldState.Busy)
    onSubmitReplace(old, next)
  }

  // Both entries are the person's own typing, so this is not a secret comparison against a stored value.
  private fun sameText(a: CharSequence, b: CharSequence): Boolean {
    if (a.length != b.length) return false
    var same = true
    for (index in a.indices) if (a[index] != b[index]) same = false
    return same
  }

  /**
   * Copies the field into a char array and from there into bytes. The array is wiped here; the
   * String the core's normaliser takes is an immutable copy that is dropped straight away.
   */
  private fun readOut(editable: Editable): ByteArray? {
    val chars = CharArray(editable.length)
    TextUtils.getChars(editable, 0, editable.length, chars, 0)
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
    val editable = first.field.text
    val length = editable?.length ?: 0
    val chars = CharArray(length)
    if (editable != null) TextUtils.getChars(editable, 0, length, chars, 0)
    try {
      val count = PasswordRules.characters(chars, length)
      showRules(if (PasswordRules.lengthInRange(count)) assessNow(chars, length) else PasswordRules.check(chars, length, false, 0))
    } finally {
      chars.fill('\u0000')
    }
  }

  private fun assessNow(chars: CharArray, length: Int): PasswordCheck {
    val bytes = rules.normalise(String(chars)) ?: return PasswordRules.check(chars, length, false, 0)
    return try {
      PasswordRules.check(chars, length, rules.settable(bytes), rules.score(bytes))
    } finally {
      bytes.fill(0)
    }
  }

  private fun showRules(check: PasswordCheck) {
    lengthRule.met = check.longEnough
    commonRule.met = !empty && check.notCommon
    meter.strength = if (empty) null else check.strength
    val strength = meter.strength
    if (strength != null && strength != spokenStrength) {
      spokenStrength = strength
      meter.announceForAccessibility(Copy.passwordStrengthSpoken(strength.word()))
    }
    acceptable = check.acceptable
    if (repeat) updateReady()
  }

  private fun updateReady() {
    val pairTyped = second?.field?.text?.isNotEmpty() == true
    val currentTyped = current?.field?.text?.isNotEmpty() ?: true
    setReady(acceptable && pairTyped && currentTyped)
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
    const val SHOWN_MILLIS = 10_000L
    const val RULES_DELAY_MILLIS = 150L
    const val BUSY_LABEL_DELAY_MILLIS = 300L
    const val TICK_MILLIS = 250L
    const val MAX_ASCII = 0x7e
    const val ERROR_RING = 1.5f
    const val CARET_WIDTH = 2

    // The kit's gap between rule lines, which no spacing token holds.
    // dp per second: the kit kicks a rejected password harder than other fields.
    const val PIN_SHAKE_KICK = 1100
    const val RULE_GAP = 7
  }
}

internal fun SubmitLabel.text(): String =
  when (this) {
    SubmitLabel.Unlock -> Copy.PASSWORD_SUBMIT_UNLOCK
    SubmitLabel.Continue -> Copy.PASSWORD_SUBMIT_CONTINUE
    SubmitLabel.Next -> Copy.PASSWORD_SUBMIT_NEXT
    SubmitLabel.Done -> Copy.PASSWORD_SUBMIT_DONE
    SubmitLabel.Erase -> Copy.PASSWORD_SUBMIT_ERASE
    SubmitLabel.Set -> Copy.PASSWORD_SUBMIT_SET
    SubmitLabel.Change -> Copy.PASSWORD_SUBMIT_CHANGE
    SubmitLabel.Second -> Copy.PASSWORD_SUBMIT_SECOND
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
 * password never goes through the clipboard in either direction. A private key is the exception:
 * 64 characters cannot be typed reliably, so a key field takes a paste and empties the clipboard
 * as soon as the text is in.
 */
private class SecretEditText(context: Context, private val allowPaste: Boolean) : EditText(context) {
  var onPasteRefused: () -> Unit = { }

  init {
    isLongClickable = allowPaste
    setTextIsSelectable(false)
    // Selecting text never offers a menu, so no "process text" or translate entry can receive what is typed.
    customSelectionActionModeCallback = NoMenu
    customInsertionActionModeCallback = if (allowPaste) PasteOnlyMenu else NoMenu
  }

  override fun onTextContextMenuItem(id: Int): Boolean {
    if (allowPaste && (id == android.R.id.paste || id == android.R.id.pasteAsPlainText)) {
      return super.onTextContextMenuItem(id).also { ClipboardWipe.run(context) }
    }
    if (id in REFUSED) {
      if (id == android.R.id.paste || id == android.R.id.pasteAsPlainText) onPasteRefused()
      return false
    }
    return super.onTextContextMenuItem(id)
  }

  override fun isSuggestionsEnabled(): Boolean = false

  /** The insertion menu of a key field, stripped to paste: other entries, including those other apps add, are removed. */
  private object PasteOnlyMenu : ActionMode.Callback {
    override fun onCreateActionMode(mode: ActionMode?, menu: Menu?): Boolean = true

    override fun onPrepareActionMode(mode: ActionMode?, menu: Menu?): Boolean {
      menu?.let { PasteOnly.strip(it) }
      return true
    }

    override fun onActionItemClicked(mode: ActionMode?, item: MenuItem?): Boolean = false

    override fun onDestroyActionMode(mode: ActionMode?) = Unit
  }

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

/** Four bars that fill on a spring and a word, so the level never rests on colour alone. */
private class StrengthMeter(context: Context) : LinearLayout(context) {
  private val segments = List(SEGMENTS) { Segment(context) }
  private val word = context.text(Copy.PASSWORD_STRENGTH_IDLE, Typography.footnote.size, Palette.textSecondary, bold = true, gravity = Gravity.END)

  var strength: PasswordStrength? = null
    set(value) {
      field = value
      val filled = value?.let { it.ordinal + 1 } ?: 0
      val colour = when (value) {
        PasswordStrength.TooShort -> Palette.danger
        PasswordStrength.Weak -> Palette.warning
        PasswordStrength.Okay, PasswordStrength.Strong -> Palette.safe
        null -> Palette.surface3
      }
      segments.forEachIndexed { index, segment -> segment.fillTo(if (index < filled) 1f else 0f, colour) }
      word.text = value?.word() ?: Copy.PASSWORD_STRENGTH_IDLE
      contentDescription = value?.let { Copy.passwordStrengthSpoken(it.word()) }
    }

  init {
    orientation = HORIZONTAL
    gravity = Gravity.CENTER_VERTICAL
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
    val bars = LinearLayout(context).apply {
      orientation = HORIZONTAL
      segments.forEachIndexed { index, segment ->
        val params = LayoutParams(0, context.dp(Space.S1), 1f)
        if (index > 0) params.marginStart = context.dp(Space.S1_5)
        addView(segment, params)
      }
    }
    addView(bars, LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
    word.minWidth = context.dp(WORD_MIN_WIDTH)
    // Wrap, not the default match: the label must leave the bars the rest of the row.
    addView(word, LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginStart = context.dp(Space.S3) })
  }

  private companion object {
    const val SEGMENTS = 4
    const val WORD_MIN_WIDTH = 96
  }
}

/** One bar of the meter: a track and a fill that grows from the left on the smooth spring. */
private class Segment(context: Context) : View(context) {
  private val track = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Palette.surface3 }
  private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Palette.surface3 }
  private val box = RectF()
  var progress = 0f

  fun fillTo(target: Float, colour: Int) {
    if (target > 0f) fill.color = colour
    if (context.reducedMotion()) {
      progress = target
      invalidate()
      return
    }
    SpringAnimation(this, PROGRESS).apply {
      spring = SpringForce(target).setStiffness(Springs.smooth.stiffness).setDampingRatio(Springs.smooth.dampingRatio)
      start()
    }
  }

  override fun onDraw(canvas: Canvas) {
    val radius = height / 2f
    box.set(0f, 0f, width.toFloat(), height.toFloat())
    canvas.drawRoundRect(box, radius, radius, track)
    if (progress <= 0f) return
    val save = canvas.save()
    canvas.clipRect(0f, 0f, width * progress.coerceAtMost(1f), height.toFloat())
    canvas.drawRoundRect(box, radius, radius, fill)
    canvas.restoreToCount(save)
  }

  private companion object {
    val PROGRESS = object : FloatPropertyCompat<Segment>("progress") {
      override fun getValue(segment: Segment) = segment.progress

      override fun setValue(segment: Segment, value: Float) {
        segment.progress = value
        segment.invalidate()
      }
    }
  }
}

/** A rule line: a ring that fills green with a tick when the rule is met, and a sentence that brightens. */
private class RuleRow(context: Context, private val rule: String, checkable: Boolean = true) : LinearLayout(context) {
  private val mark = RuleMark(context)
  // The kit draws a rule in the regular weight on a line 18 high, which is what the spacing below counts from.
  private val line = context.text(rule, Typography.subhead.size, Palette.textSecondary, weight = WEIGHT_REGULAR).apply { includeFontPadding = false }

  var met = false
    set(value) {
      if (field == value) return
      field = value
      mark.setMet(value)
      line.setTextColor(if (value) Palette.textPrimary else Palette.textSecondary)
      contentDescription = "${if (value) Copy.PASSWORD_RULE_MET else Copy.PASSWORD_RULE_UNMET}, $rule"
    }

  init {
    orientation = HORIZONTAL
    gravity = Gravity.CENTER_VERTICAL
    minimumHeight = context.dp(LINE_HEIGHT)
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
    addView(mark, LayoutParams(context.dp(MARK_SIZE), context.dp(MARK_SIZE)))
    addView(line.spaced(start = Space.S2_5))
    // A rule the field cannot check is read as a plain line, so it never says "not yet" for good.
    contentDescription = if (checkable) "${Copy.PASSWORD_RULE_UNMET}, $rule" else rule
  }

  private companion object {
    const val MARK_SIZE = 16
    const val LINE_HEIGHT = 18
  }
}

private class RuleMark(context: Context) : View(context) {
  private val ring = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    color = Palette.surface4
  }
  private val disc = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Palette.safe }
  private val tick = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    strokeWidth = TICK_WIDTH
    strokeCap = Paint.Cap.ROUND
    strokeJoin = Paint.Join.ROUND
    color = Palette.onConfirm
  }
  private val tickPath = PathParser.createPathFromPathData(TICK)
  var progress = 0f

  fun setMet(met: Boolean) {
    val target = if (met) 1f else 0f
    if (context.reducedMotion()) {
      progress = target
      invalidate()
      return
    }
    SpringAnimation(this, PROGRESS).apply {
      spring = SpringForce(target).setStiffness(Springs.bouncy.stiffness).setDampingRatio(Springs.bouncy.dampingRatio)
      start()
    }
  }

  override fun onDraw(canvas: Canvas) {
    val scale = width / GRID
    val centre = width / 2f
    ring.strokeWidth = RING_WIDTH * scale
    canvas.drawCircle(centre, centre, centre - ring.strokeWidth / 2f, ring)
    if (progress <= 0f) return
    canvas.drawCircle(centre, centre, centre * progress.coerceAtMost(1.1f), disc)
    val save = canvas.save()
    canvas.scale(scale, scale)
    tick.alpha = (255 * progress.coerceIn(0f, 1f)).toInt()
    canvas.drawPath(tickPath, tick)
    canvas.restoreToCount(save)
  }

  private companion object {
    const val GRID = 16f
    const val RING_WIDTH = 1.5f
    const val TICK_WIDTH = 2f
    const val TICK = "M4.5 8.2l2.3 2.3 4.7-4.9"
    val PROGRESS = object : FloatPropertyCompat<RuleMark>("progress") {
      override fun getValue(mark: RuleMark) = mark.progress

      override fun setValue(mark: RuleMark, value: Float) {
        mark.progress = value
        mark.invalidate()
      }
    }
  }
}

/** Keeps only the paste entries of a menu. Kept apart from the view so it can be tested without a device. */
internal object PasteOnly {
  fun keeps(itemId: Int): Boolean = itemId == android.R.id.paste || itemId == android.R.id.pasteAsPlainText

  /** Positions, not ids: other apps add entries and two of them can share an id. */
  fun positionsToHide(ids: List<Int>): List<Int> = ids.indices.filter { !keeps(ids[it]) }

  fun strip(menu: Menu) {
    val ids = (0 until menu.size()).map { menu.getItem(it).itemId }
    positionsToHide(ids).forEach { index ->
      menu.getItem(index).apply {
        isVisible = false
        isEnabled = false
      }
    }
  }
}
