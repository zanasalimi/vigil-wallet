package app.vigil.signer.ui

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.InsetDrawable
import android.os.Build
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.TextUtils
import android.text.style.ForegroundColorSpan
import android.text.style.StyleSpan
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.dynamicanimation.animation.DynamicAnimation
import app.vigil.signer.core.AddressGroups
import kotlin.math.hypot

/**
 * The haptics the kit plays, by its own names. Android's motors turn light ticks into a buzz, so
 * the kit plays selection, soft and rigid on iOS only; those have no entry here.
 */
internal enum class Haptic { Light, Success, Warning, Error }

internal fun View.haptic(kind: Haptic) {
  val constant = when (kind) {
    Haptic.Light -> HapticFeedbackConstants.VIRTUAL_KEY
    Haptic.Success -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.VIRTUAL_KEY
    Haptic.Warning -> HapticFeedbackConstants.LONG_PRESS
    Haptic.Error -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) HapticFeedbackConstants.REJECT else HapticFeedbackConstants.LONG_PRESS
  }
  performHapticFeedback(constant)
}

/**
 * Press physics from the kit: the control sinks on the snappy spring, deeper the smaller it is so
 * big controls feel heavier, and is let go on the bouncy spring so it overshoots a hair past full
 * size. Moving the finger more than 8 dp lets go, because that was a scroll. Touches still reach
 * the view's own click handling.
 */
@SuppressLint("ClickableViewAccessibility")
internal fun View.pressable(soft: Boolean = false): View {
  var origin: Pair<Float, Float>? = null
  val release = {
    origin = null
    spring(DynamicAnimation.SCALE_X, 1f, Springs.bouncy)
    spring(DynamicAnimation.SCALE_Y, 1f, Springs.bouncy)
  }
  setOnTouchListener { view, event ->
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> if (view.isEnabled) {
        origin = event.rawX to event.rawY
        val heightDp = view.height / view.resources.displayMetrics.density
        val depth = if (soft) Press.SCALE_MAX else (1f - PRESS_DEPTH_DP / heightDp).coerceIn(Press.SCALE_MIN, Press.SCALE_MAX)
        view.spring(DynamicAnimation.SCALE_X, depth, Springs.snappy)
        view.spring(DynamicAnimation.SCALE_Y, depth, Springs.snappy)
      }
      MotionEvent.ACTION_MOVE -> origin?.let { (x, y) ->
        if (hypot(event.rawX - x, event.rawY - y) > view.context.dp(PRESS_SLOP_DP)) release()
      }
      MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> if (origin != null) release()
    }
    false
  }
  return this
}

private const val PRESS_DEPTH_DP = 2f
private const val PRESS_SLOP_DP = 8

internal enum class ButtonKind(val fill: () -> Int, val ink: () -> Int) {
  Primary({ Palette.actionPrimary }, { Palette.onPrimary }),
  Secondary({ Palette.actionSecondary }, { Palette.onSecondary }),
  Danger({ Palette.destructive }, { Palette.onDestructive }),
  DangerSoft({ Palette.dangerBackground }, { Palette.danger }),
  Ghost({ android.graphics.Color.TRANSPARENT }, { Palette.textSecondary }),
}

internal enum class ButtonSize(val height: Int, val textSp: Float, val padding: Int, val icon: Int) {
  Large(Sizes.BUTTON_LG, 17f, Space.S6, Sizes.ICON_MD),
  Medium(Sizes.BUTTON_MD, 16f, Space.S5, Sizes.ICON_FIELD),
  Small(Sizes.BUTTON_SM, 14f, Space.S4, Sizes.ICON_SM),
}

/** A pill the full width of its column, with an optional leading icon, as the kit's `.btn`. */
internal fun Context.pillButton(
  label: String,
  kind: ButtonKind = ButtonKind.Primary,
  size: ButtonSize = ButtonSize.Large,
  glyph: Glyph? = null,
  onTap: () -> Unit,
): TextView =
  text(label, size.textSp, kind.ink(), bold = true, gravity = Gravity.CENTER, tracking = BUTTON_TRACKING).apply {
    // A small pill is drawn at its own height inside a full touch target.
    val inset = dp(maxOf(0, Sizes.TOUCH_MIN - size.height) / 2)
    background = InsetDrawable(roundedBackground(kind.fill(), Radius.FULL), 0, inset, 0, inset)
    minHeight = dp(maxOf(size.height, Sizes.TOUCH_MIN))
    setPadding(dp(size.padding), 0, dp(size.padding), 0)
    maxLines = 2
    ellipsize = TextUtils.TruncateAt.END
    glyph?.let {
      setCompoundDrawablesRelative(GlyphDrawable(it, kind.ink(), dp(size.icon)), null, null, null)
      compoundDrawablePadding = dp(Space.S2)
    }
    isClickable = true
    isFocusable = true
    asButton()
    setOnClickListener { onTap() }
    pressable()
  }

private const val BUTTON_TRACKING = -0.015f

/** The kit's round icon button: a 44 or 36 disc inside a full touch target, named for screen readers. */
internal fun Context.iconButton(glyph: Glyph, label: String, small: Boolean = false, onTap: () -> Unit): View {
  val disc = if (small) Sizes.BUTTON_SM else ICON_BUTTON
  val inset = (Sizes.TOUCH_MIN - disc) / 2
  return FrameLayout(this).apply {
    background = InsetDrawable(
      GradientDrawable().apply {
        shape = GradientDrawable.OVAL
        setColor(Palette.surface2)
      },
      dp(inset),
    )
    val icon = GlyphView(context, glyph, Palette.textPrimary, if (small) Sizes.ICON_SM else Sizes.ICON_FIELD)
    addView(icon, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER))
    layoutParams = LinearLayout.LayoutParams(dp(Sizes.TOUCH_MIN), dp(Sizes.TOUCH_MIN))
    contentDescription = label
    isClickable = true
    isFocusable = true
    asButton()
    setOnClickListener { onTap() }
    pressable()
  }
}

private const val ICON_BUTTON = 44

internal enum class BadgeTone(val fill: () -> Int, val ink: () -> Int) {
  Neutral({ Palette.surface2 }, { Palette.textSecondary }),
  Safe({ Palette.safeBackground }, { Palette.safe }),
  Warning({ Palette.warningBackground }, { Palette.warning }),
  Danger({ Palette.dangerBackground }, { Palette.danger }),
}

/** A small pill of status: a word and, when given, an icon in the same colour. */
internal fun Context.badge(label: String, tone: BadgeTone, glyph: Glyph? = null, tall: Boolean = false): TextView =
  text(label, BADGE_SP, tone.ink(), bold = true, gravity = Gravity.CENTER_VERTICAL).apply {
    background = roundedBackground(tone.fill(), Radius.FULL)
    minHeight = dp(if (tall) BADGE_TALL else BADGE_HEIGHT)
    setPadding(dp(if (tall) Space.S3_5 else Space.S2_5), 0, dp(if (tall) Space.S3_5 else Space.S2_5), 0)
    glyph?.let {
      setCompoundDrawablesRelative(GlyphDrawable(it, tone.ink(), dp(if (tall) Sizes.ICON_SM else BADGE_ICON)), null, null, null)
      compoundDrawablePadding = dp(Space.S1_5)
    }
    layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT)
  }

private const val BADGE_SP = 12.5f
private const val BADGE_HEIGHT = 26
private const val BADGE_TALL = 34
private const val BADGE_ICON = 14

/** The kit's grouped card: surface-1, radius 24, rows inside. */
internal fun Context.card(vararg rows: View): LinearLayout =
  LinearLayout(this).apply {
    orientation = LinearLayout.VERTICAL
    background = roundedBackground(Palette.surface1, Radius.TILE)
    setPadding(dp(Space.S4), dp(Space.S1_5), dp(Space.S4), dp(Space.S1_5))
    rows.forEach(::addView)
  }

/**
 * One row of a card: an optional leading mark, a title with a line under it, and a value on the
 * right with its own line. Values never truncate; an address or amount wraps instead.
 */
internal fun Context.listRow(
  title: String,
  sub: String? = null,
  value: String? = null,
  valueSub: String? = null,
  valueColor: Int = Palette.textPrimary,
  lead: View? = null,
): LinearLayout =
  LinearLayout(this).apply {
    orientation = LinearLayout.HORIZONTAL
    gravity = Gravity.CENTER_VERTICAL
    minimumHeight = dp(Sizes.ROW_MIN)
    setPadding(0, dp(Space.S2_5), 0, dp(Space.S2_5))
    lead?.let { addView(it, LinearLayout.LayoutParams(dp(ROW_LEAD), dp(ROW_LEAD)).apply { marginEnd = dp(Space.S3_5) }) }
    val left = column(text(title, ROW_TITLE_SP, bold = true, tracking = ROW_TRACKING)).apply {
      sub?.let { addView(text(it, ROW_SUB_SP, Palette.textSecondary).spaced(top = ROW_GAP)) }
    }
    addView(left, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
    if (value != null) {
      val right = column(text(value, ROW_TITLE_SP, valueColor, bold = true, gravity = Gravity.END, tracking = ROW_TRACKING).tabular()).apply {
        gravity = Gravity.END
        valueSub?.let { addView(text(it, ROW_SUB_SP, Palette.textSecondary, gravity = Gravity.END).tabular().spaced(top = ROW_GAP)) }
      }
      addView(right, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginStart = dp(Space.S3) })
    }
    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
    isFocusable = true
    contentDescription = listOfNotNull(title, sub, value, valueSub).joinToString(", ")
  }

internal const val ROW_LEAD = 32
private const val ROW_TITLE_SP = 16.5f
private const val ROW_SUB_SP = 14f
private const val ROW_GAP = 3
private const val ROW_TRACKING = -0.015f

/** Numbers line up in columns, as the kit's tabular figures do. */
internal fun TextView.tabular(): TextView {
  fontFeatureSettings = "tnum"
  return this
}

/** A round mark for a row: an icon on surface-2. */
internal fun Context.rowMark(glyph: Glyph): View =
  FrameLayout(this).apply {
    background = GradientDrawable().apply {
      shape = GradientDrawable.OVAL
      setColor(Palette.surface2)
    }
    addView(GlyphView(context, glyph, Palette.textPrimary, Sizes.ICON_SM), FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER))
    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
  }

/** A small grey heading over a group, as the kit's `.sec-h`. */
internal fun Context.sectionHeading(label: String): View =
  text(label, SECTION_SP, Palette.textTertiary, bold = true).asHeading().spaced(top = Space.S6, bottom = Space.S2, start = Space.S1)

private const val SECTION_SP = 13f

/** The kit's live status chip: a small dot matrix and a short line that changes as things happen. */
internal class LiveChip(context: Context, label: String, pattern: DotPattern) : LinearLayout(context) {
  val dots = DotsView(context, LIVE_DOTS, Palette.textPrimary, pattern = pattern)
  val label: TextView = context.text(label, LIVE_SP, Palette.textSecondary, bold = true)

  init {
    orientation = HORIZONTAL
    gravity = Gravity.CENTER_VERTICAL
    background = context.roundedBackground(Palette.surface1, Radius.FULL)
    minimumHeight = context.dp(LIVE_HEIGHT)
    setPadding(context.dp(Space.S2), 0, context.dp(Space.S3_5), 0)
    addView(dots, LayoutParams(context.dp(LIVE_DOT_SIZE), context.dp(LIVE_DOT_SIZE)))
    addView(this.label.apply { layoutParams = LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT) }.spaced(start = Space.S2))
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
    contentDescription = label
    accessibilityLiveRegion = ACCESSIBILITY_LIVE_REGION_POLITE
  }

  private companion object {
    const val LIVE_DOTS = 7
    const val LIVE_SP = 14f
    const val LIVE_HEIGHT = 34
    const val LIVE_DOT_SIZE = 22
  }
}

/**
 * The kit's address block: the whole address in groups of four on two lines of five, the first
 * and last group bold because look-alike addresses match there. It is read out as one element.
 */
internal fun Context.addressBlock(address: String, sizeSp: Float, gravity: Int, spoken: String = address): LinearLayout =
  LinearLayout(this).apply {
    orientation = LinearLayout.VERTICAL
    AddressGroups.rows(address).forEachIndexed { index, row ->
      val line = SpannableStringBuilder()
      row.forEachIndexed { position, group ->
        if (position > 0) line.append(' ')
        val start = line.length
        line.append(group.text)
        val ink = if (group.emphasised) Palette.textPrimary else Palette.textSecondary
        line.setSpan(ForegroundColorSpan(ink), start, line.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        if (group.emphasised) line.setSpan(StyleSpan(Typeface.BOLD), start, line.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
      }
      val view = text(line, sizeSp, Palette.textSecondary, gravity = gravity).tabular().apply {
        typeface = Typeface.MONOSPACE
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
      }
      addView(view.spaced(top = if (index == 0) 0 else Space.S1))
    }
    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
    isFocusable = true
    contentDescription = spoken
  }
