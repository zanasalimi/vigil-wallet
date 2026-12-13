package app.vigil.signer.ui

import android.app.Activity
import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.os.Build
import android.text.InputType
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.GridLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.dynamicanimation.animation.DynamicAnimation
import app.vigil.signer.logic.AttemptSchedule
import app.vigil.signer.logic.PinBuffer
import app.vigil.signer.logic.PinKind
import app.vigil.signer.logic.PinRules
import app.vigil.signer.logic.wipe
import kotlinx.coroutines.channels.Channel

/** What the pad reports. The PIN itself arrives in [Submit] as an array the receiver must wipe. */
internal sealed interface PinEvent {
  class Submit(val pin: ByteArray) : PinEvent

  data object Biometric : PinEvent

  data object Cancel : PinEvent

  data class SwitchKind(val kind: PinKind) : PinEvent
}

internal data class PinPadSpec(
  val title: String,
  val body: String,
  val kind: PinKind,
  /** Offers "Use a passcode instead" and its way back, for creating a PIN. */
  val canSwitchKind: Boolean = false,
  val biometricKey: Boolean = false,
  /** The lock screen cannot be dismissed; every other use can. */
  val cancellable: Boolean = true,
)

internal sealed interface PadState {
  data object Idle : PadState

  data class Wrong(val message: String) : PadState

  /** Keys are disabled and [remainingMillis] counts down on the pad itself. */
  data class LockedOut(val remainingMillis: () -> Long) : PadState

  data object Unlocking : PadState
}

/**
 * The native PIN and passcode entry. JavaScript never sees what is typed: this window collects
 * bytes into a buffer, hands them to native code and wipes its copy. Entry is a 3 by 4 pad of
 * 48 dp or larger keys, or a secure text field with suggestions and personalisation off.
 */
internal class PinPad(host: Activity, private val spec: PinPadSpec) :
  SecureDialog(host, onBack = { }) {
  val events = Channel<PinEvent>(Channel.UNLIMITED)

  private val buffer = PinBuffer()
  private val dots = DotsView(context, PinRules.DIGITS)
  private val status = context.text("", 14f, Palette.textSecondary, gravity = Gravity.CENTER)
  private val title = context.text(spec.title, TITLE_SIZE, bold = true, gravity = Gravity.CENTER)
  private val body = context.text(spec.body, 15f, Palette.textSecondary, gravity = Gravity.CENTER)
  // The unlock screen has no way out, and it is the one that greets you with the guardian.
  private val guardian: GuardianView? = if (spec.cancellable) null else GuardianView(context)
  private val keys = mutableListOf<View>()
  private val field: EditText? = if (spec.kind == PinKind.Passcode) passcodeField() else null
  private var state: PadState = PadState.Idle

  /** Another app is drawing over the pad; the keys stay off until a clean touch lands on the title. */
  private var covered = false
  private var heading = spec.title
  private val ticker = object : Runnable {
    override fun run() {
      val locked = state as? PadState.LockedOut ?: return
      val remaining = locked.remainingMillis()
      if (remaining <= 0) {
        render(PadState.Idle)
      } else {
        status.text = Copy.lockedOutBody(AttemptSchedule.countdown(remaining))
        status.postDelayed(this, TICK_MILLIS)
      }
    }
  }

  init {
    setScreen(layout(), spec.title)
    onBackPressedDispatcher.addCallback(
      this,
      object : androidx.activity.OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
          if (spec.cancellable) requestCancel()
        }
      },
    )
  }

  /** Moves the same window on to the next step of a flow, for example from create to confirm. */
  fun setPrompt(newTitle: String, newBody: String) {
    title.text = newTitle
    body.text = newBody
    heading = newTitle
    clearEntry()
  }

  override fun onObscuredTouch() {
    if (covered) return
    covered = true
    render(state)
    status.text = Copy.reason(OVERLAY_CODE)
    status.setTextColor(Palette.danger)
    hapticReject()
    status.announceForAccessibility(status.text)
  }

  override fun onCleanTouch(event: MotionEvent) {
    if (!covered || event.actionMasked != MotionEvent.ACTION_DOWN) return
    val spot = IntArray(2)
    title.getLocationOnScreen(spot)
    val inside = event.rawX >= spot[0] && event.rawX <= spot[0] + title.width &&
      event.rawY >= spot[1] && event.rawY <= spot[1] + title.height
    if (!inside) return
    covered = false
    render(state)
  }

  fun render(next: PadState) {
    state = next
    status.removeCallbacks(ticker)
    val enabled = (next is PadState.Idle || next is PadState.Wrong) && !covered
    keys.forEach {
      it.isEnabled = enabled
      it.alpha = if (enabled) 1f else Sizes.DISABLED_ALPHA
    }
    field?.isEnabled = enabled
    when (next) {
      PadState.Idle -> {
        guardian?.mood = GuardianMood.Idle
        status.text = ""
      }
      is PadState.Wrong -> {
        guardian?.mood = GuardianMood.Warn
        status.text = next.message
        status.setTextColor(Palette.danger)
        dots.shake()
        dots.error = true
        hapticReject()
        status.announceForAccessibility(next.message)
      }
      is PadState.LockedOut -> {
        title.text = Copy.LOCKED_OUT_TITLE
        status.setTextColor(Palette.danger)
        ticker.run()
      }
      PadState.Unlocking -> {
        status.text = Copy.UNLOCKING
        status.setTextColor(Palette.textSecondary)
      }
    }
    if (next !is PadState.Wrong) dots.error = false
    if (next is PadState.Idle) title.text = heading
    clearEntry()
  }

  private fun clearEntry() {
    buffer.clear()
    dots.filled = 0
    field?.text?.clear()
  }

  private fun requestCancel() {
    clearEntry()
    events.trySend(PinEvent.Cancel)
  }

  override fun dismiss() {
    clearEntry()
    status.removeCallbacks(ticker)
    super.dismiss()
  }

  private fun layout(): View {
    val root = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER_HORIZONTAL
      val top = if (guardian != null) UNLOCK_TOP else Space.S8
      setPadding(context.dp(Space.GUTTER), context.dp(top), context.dp(Space.GUTTER), context.dp(Space.S6))
    }
    guardian?.let { root.addView(it) }
    root.addView(title.spaced(top = if (guardian != null) TITLE_GAP else Space.S3))
    root.addView(body.spaced(top = 6))
    if (field == null) {
      root.addView(dots.spaced(top = if (guardian != null) DOTS_GAP_UNLOCK else DOTS_GAP, bottom = Space.S4))
    } else {
      root.addView(field.spaced(top = Space.S6, bottom = Space.S2))
      root.addView(submitButton())
    }
    root.addView(status.spaced(top = Space.S2))
    if (field == null) {
      root.addView(keypad(), LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, 0, 1f))
    } else {
      root.addView(View(context), LinearLayout.LayoutParams(0, 0, 1f))
    }
    if (spec.canSwitchKind) root.addView(switchLink())
    if (spec.cancellable) root.addView(cancelLink())
    return FrameLayout(context).apply {
      addView(root, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    }
  }

  private fun keypad(): View {
    val grid = GridLayout(context).apply {
      columnCount = COLUMNS
      rowCount = ROWS
      alignmentMode = GridLayout.ALIGN_BOUNDS
    }
    val layoutKeys: List<String?> = listOf("1", "2", "3", "4", "5", "6", "7", "8", "9", BIOMETRIC, "0", BACKSPACE)
    layoutKeys.forEach { label ->
      val key = when (label) {
        null -> View(context)
        BIOMETRIC -> if (spec.biometricKey) iconKey("☝", Copy.BIOMETRIC_KEY_FINGERPRINT) { events.trySend(PinEvent.Biometric) } else View(context)
        BACKSPACE -> iconKey("⌫", Copy.DELETE) { backspace() }
        else -> digitKey(label)
      }
      grid.addView(key, gridParams())
    }
    return FrameLayout(context).apply {
      addView(grid, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER))
    }
  }

  private fun gridParams() =
    GridLayout.LayoutParams().apply {
      width = context.dp(KEY_SIZE)
      height = context.dp(KEY_SIZE)
      setMargins(context.dp(KEY_GAP_X / 2), context.dp(KEY_GAP_Y / 2), context.dp(KEY_GAP_X / 2), context.dp(KEY_GAP_Y / 2))
    }

  private fun digitKey(digit: String): View =
    key(digit, digit, DIGIT_SIZE, sub = LETTERS[digit]) {
      if (buffer.length < PinRules.DIGITS) {
        buffer.append(digit[0].code.toByte())
        dots.filled = buffer.length
        if (buffer.length == PinRules.DIGITS) submit()
      }
    }.testId("pin-key-$digit")

  // Function keys sit on the screen with no disc of their own, as in the design system.
  private fun iconKey(glyph: String, description: String, onTap: () -> Unit): View =
    key(glyph, description, ICON_SIZE, plain = true, onTap = onTap)

  private fun key(label: String, description: String, size: Float, sub: String? = null, plain: Boolean = false, onTap: () -> Unit): View {
    val view = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER
      addView(context.text(label, size, if (plain) Palette.textSecondary else Palette.textPrimary, gravity = Gravity.CENTER))
      // The letters are decoration, so they are left out of what a screen reader says.
      if (!plain) addView(context.text(sub.orEmpty(), SUB_SIZE, Palette.textSecondary, bold = true, gravity = Gravity.CENTER).apply { minHeight = context.dp(SUB_HEIGHT) })
    }
    if (!plain) view.background = context.roundedBackground(Palette.surface1, KEY_RADIUS)
    view.contentDescription = description
    view.isClickable = true
    view.isFocusable = true
    view.asButton()
    keys += view
    // Press-down and release on the snappy and bouncy springs from the motion tokens.
    view.setOnTouchListener { target, event ->
      when (event.actionMasked) {
        MotionEvent.ACTION_DOWN -> target.spring(DynamicAnimation.SCALE_X, PRESSED_SCALE, Springs.snappy).also {
          target.spring(DynamicAnimation.SCALE_Y, PRESSED_SCALE, Springs.snappy)
        }
        MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> target.spring(DynamicAnimation.SCALE_X, 1f, Springs.bouncy).also {
          target.spring(DynamicAnimation.SCALE_Y, 1f, Springs.bouncy)
        }
      }
      false
    }
    view.setOnClickListener {
      it.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP)
      onTap()
    }
    return view
  }

  private fun backspace() {
    buffer.backspace()
    dots.filled = buffer.length
  }

  private fun submit() {
    val pin = buffer.take()
    dots.filled = 0
    events.trySend(PinEvent.Submit(pin))
  }

  private fun passcodeField(): EditText =
    EditText(context).apply {
      // Visible-password and suggestion flags off, and the keyboard asked not to learn from it.
      inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
      imeOptions = EditorInfo.IME_ACTION_DONE or EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING or EditorInfo.IME_FLAG_NO_EXTRACT_UI
      setTextColor(Palette.textPrimary)
      setHintTextColor(Palette.textSecondary)
      hint = spec.title
      background = context.roundedBackground(Palette.surface1, Radius.SM, Palette.hairline)
      setPadding(context.dp(Space.S4), context.dp(Space.S3), context.dp(Space.S4), context.dp(Space.S3))
      minHeight = context.dp(Sizes.BUTTON_LG)
      importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
      contentDescription = spec.title
      setOnEditorActionListener { _, _, _ ->
        submitPasscode()
        true
      }
    }

  // Characters are copied out of the field into one byte array that is wiped after use; the
  // field's own text is cleared, though an Editable cannot be overwritten in place.
  private fun submitPasscode() {
    val editable = field?.text ?: return
    val chars = CharArray(editable.length)
    android.text.TextUtils.getChars(editable, 0, editable.length, chars, 0)
    val bytes = ByteArray(chars.size) { chars[it].code.toByte() }
    // Characters outside 7-bit ASCII are refused by the rules before the core ever sees them.
    val hasWide = chars.any { it.code > MAX_ASCII }
    chars.fill('\u0000')
    editable.clear()
    if (hasWide) {
      bytes.wipe()
      events.trySend(PinEvent.Submit(ByteArray(0)))
    } else {
      events.trySend(PinEvent.Submit(bytes))
    }
  }

  private fun submitButton(): View =
    context.text(Copy.SUBMIT, 16f, Palette.onPrimary, bold = true, gravity = Gravity.CENTER).apply {
      background = context.roundedBackground(Palette.actionPrimary, Radius.MD)
      minHeight = context.dp(Sizes.BUTTON_LG)
      isClickable = true
      isFocusable = true
      asButton()
      setOnClickListener { submitPasscode() }
    }.spaced(top = Space.S2) as TextView

  private fun switchLink(): View =
    context.text(
      if (spec.kind == PinKind.Digits) Copy.USE_PASSCODE else Copy.USE_PIN,
      15f,
      Palette.textSecondary,
      gravity = Gravity.CENTER,
    ).apply {
      minHeight = context.dp(Sizes.TOUCH_MIN)
      isClickable = true
      isFocusable = true
      asButton()
      setOnClickListener {
        events.trySend(PinEvent.SwitchKind(if (spec.kind == PinKind.Digits) PinKind.Passcode else PinKind.Digits))
      }
    }

  private fun cancelLink(): View =
    context.text(Copy.CANCEL, 15f, Palette.textSecondary, gravity = Gravity.CENTER).apply {
      minHeight = context.dp(Sizes.TOUCH_MIN)
      isClickable = true
      isFocusable = true
      asButton()
      setOnClickListener { requestCancel() }
    }

  private fun hapticReject() {
    val constant = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) HapticFeedbackConstants.REJECT else HapticFeedbackConstants.LONG_PRESS
    dots.performHapticFeedback(constant)
  }

  private companion object {
    const val COLUMNS = 3
    const val ROWS = 4
    const val KEY_SIZE = 74
    const val KEY_RADIUS = 37
    const val KEY_GAP_X = 30
    const val KEY_GAP_Y = 14
    const val TITLE_SIZE = 28f
    const val DIGIT_SIZE = 32f
    const val ICON_SIZE = 26f
    const val SUB_SIZE = 9.5f
    const val SUB_HEIGHT = 11
    const val UNLOCK_TOP = 92
    const val TITLE_GAP = 22
    const val DOTS_GAP = 44
    const val DOTS_GAP_UNLOCK = 30
    val LETTERS = mapOf("2" to "ABC", "3" to "DEF", "4" to "GHI", "5" to "JKL", "6" to "MNO", "7" to "PQRS", "8" to "TUV", "9" to "WXYZ")
    const val PRESSED_SCALE = 0.92f
    const val TICK_MILLIS = 250L
    const val OVERLAY_CODE = "overlay_detected"
    const val MAX_ASCII = 0x7e
    const val BIOMETRIC = "bio"
    const val BACKSPACE = "back"
  }
}

/** The row of dots under the title. Filled state is drawn, never a string of the digits. */
private class DotsView(context: Context, private val count: Int) : View(context) {
  var filled: Int = 0
    set(value) {
      field = value
      // Announced from the value that is drawn, so a reset can never leave a stale count.
      contentDescription = Copy.ENTERED_FORMAT.format(value, count)
      invalidate()
    }
  var error: Boolean = false
    set(value) {
      field = value
      invalidate()
    }
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG)

  init {
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
    contentDescription = Copy.ENTERED_FORMAT.format(0, count)
  }

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    val radius = context.dp(DOT_RADIUS)
    val width = count * radius * 2 + (count - 1) * context.dp(DOT_GAP)
    setMeasuredDimension(width, radius * 2)
  }

  override fun onDraw(canvas: Canvas) {
    val radius = context.dp(DOT_RADIUS).toFloat()
    val gap = context.dp(DOT_GAP).toFloat()
    val ring = context.dp(RING).toFloat()
    for (index in 0 until count) {
      val filledDot = index < filled
      paint.color = when {
        error -> Palette.danger
        filledDot -> Palette.textPrimary
        else -> Palette.surface4
      }
      // An empty place is a ring and a filled one is solid, so the count reads without colour.
      paint.style = if (filledDot || error) Paint.Style.FILL else Paint.Style.STROKE
      paint.strokeWidth = ring
      val inset = if (paint.style == Paint.Style.STROKE) ring / 2 else 0f
      canvas.drawCircle(radius + index * (radius * 2 + gap), radius, radius - inset, paint)
    }
  }

  private companion object {
    const val DOT_RADIUS = 8
    const val DOT_GAP = 18
    const val RING = 2
  }
}
