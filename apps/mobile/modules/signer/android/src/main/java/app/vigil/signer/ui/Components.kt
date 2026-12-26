package app.vigil.signer.ui

import android.content.Context
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import androidx.dynamicanimation.animation.DynamicAnimation

/** A result in a list of checks. The mark, the colour and the word always travel together. */
internal enum class CheckStatus(val pattern: DotPattern, val word: () -> String) {
  Pass(DotPattern.Check, { Copy.CHECK_PASSED }),
  Warn(DotPattern.Bang, { Copy.CHECK_WARNING }),
  Fail(DotPattern.Cross, { Copy.CHECK_FAILED }),
  Loading(DotPattern.Scan, { Copy.CHECK_RUNNING }),
}

private fun CheckStatus.tint(): Int =
  when (this) {
    CheckStatus.Pass -> Palette.safe
    CheckStatus.Warn -> Palette.warning
    CheckStatus.Fail -> Palette.danger
    CheckStatus.Loading -> Palette.textPrimary
  }

/**
 * One line of the kit's checks list: a dot matrix that scans while the check runs and then turns
 * into a check, a bang or a cross, what was checked, and the answer sliding in on the right.
 */
internal class CheckRowView(context: Context, private val title: String) : LinearLayout(context) {
  private val dots = DotsView(context, CHECK_DOTS, Palette.textPrimary, pattern = DotPattern.Scan)
  private val label = context.text(title, CHECK_TITLE_SP, Palette.textTertiary)
  private val answer = context.text("", CHECK_VALUE_SP, Palette.textSecondary, gravity = Gravity.END).tabular()

  var status: CheckStatus = CheckStatus.Loading
    private set

  init {
    orientation = HORIZONTAL
    gravity = Gravity.CENTER_VERTICAL
    minimumHeight = context.dp(CHECK_ROW_HEIGHT)
    setPadding(0, context.dp(Space.S2), 0, context.dp(Space.S2))
    addView(dots, LayoutParams(context.dp(CHECK_DOT_SIZE), context.dp(CHECK_DOT_SIZE)))
    // The label keeps one line; a long answer wraps under its right side.
    label.maxLines = 1
    addView(label.apply { layoutParams = LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT) }.spaced(start = Space.S3))
    addView(answer.apply { layoutParams = LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f) }.spaced(start = Space.S2))
    answer.alpha = 0f
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
    isFocusable = true
    describe(null)
  }

  /** The check landed: the mark morphs, the title brightens and the answer slides in from the left. */
  fun resolve(result: CheckStatus, value: String?) {
    status = result
    dots.color = result.tint()
    dots.pattern = result.pattern
    label.setTextColor(Palette.textPrimary)
    answer.text = value.orEmpty()
    answer.setTextColor(
      when (result) {
        CheckStatus.Warn -> Palette.warning
        CheckStatus.Fail -> Palette.danger
        else -> Palette.textSecondary
      },
    )
    answer.translationX = -context.dp(ANSWER_TRAVEL).toFloat()
    answer.spring(DynamicAnimation.TRANSLATION_X, 0f, Springs.smooth)
    answer.spring(DynamicAnimation.ALPHA, 1f, Springs.smooth)
    describe(value)
  }

  private fun describe(value: String?) {
    contentDescription = listOfNotNull(status.word(), title, value?.takeIf { it.isNotEmpty() }).joinToString(". ")
  }

  private companion object {
    const val CHECK_ROW_HEIGHT = 46
    const val CHECK_DOTS = 7
    const val CHECK_DOT_SIZE = 26
    const val CHECK_TITLE_SP = 15.5f
    const val CHECK_VALUE_SP = 14f
    const val ANSWER_TRAVEL = 8
  }
}

internal enum class BannerKind(val glyph: Glyph) { Danger(Glyph.Blocked), Warning(Glyph.Alert), Neutral(Glyph.Info) }

/** The kit's banner: a round icon, a title and one sentence in the banner's own tint. Not dismissible. */
internal fun Context.banner(kind: BannerKind, title: String, description: String, glyph: Glyph = kind.glyph): View {
  val fill = when (kind) {
    BannerKind.Danger -> Palette.dangerBackground
    BannerKind.Warning -> Palette.warningBackground
    BannerKind.Neutral -> Palette.surface1
  }
  val disc = when (kind) {
    BannerKind.Danger -> Palette.danger
    BannerKind.Warning -> Palette.warning
    BannerKind.Neutral -> Palette.surface3
  }
  val ink = if (kind == BannerKind.Warning) Palette.textInverse else Palette.textPrimary
  val body = when (kind) {
    BannerKind.Danger -> Palette.dangerText
    BannerKind.Warning -> Palette.warningText
    BannerKind.Neutral -> Palette.textSecondary
  }
  return LinearLayout(this).apply {
    orientation = LinearLayout.HORIZONTAL
    gravity = Gravity.CENTER_VERTICAL
    background = roundedBackground(fill, Radius.TILE)
    setPadding(dp(Space.S3_5), dp(Space.S3), dp(Space.S3), dp(Space.S3))
    val icon = FrameLayout(context).apply {
      background = GradientDrawable().apply {
        shape = GradientDrawable.OVAL
        setColor(disc)
      }
      addView(GlyphView(context, glyph, ink, Sizes.ICON_FIELD), FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER))
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    }
    addView(icon, LinearLayout.LayoutParams(dp(BANNER_DISC), dp(BANNER_DISC)))
    addView(
      column(text(title, BANNER_TITLE_SP, bold = true), text(description, BANNER_BODY_SP, body).paragraph().spaced(top = BANNER_GAP)).apply { layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f) }.spaced(start = Space.S3),
    )
    contentDescription = "$title. $description"
    isFocusable = true
  }
}

private const val BANNER_DISC = 40
private const val BANNER_TITLE_SP = 15f
private const val BANNER_BODY_SP = 13.5f
private const val BANNER_GAP = 2

/** Tells its owner whether its content is longer than the view, and when the end has been reached. */
internal class EndAwareScroll(context: Context, private val report: (overflows: Boolean, atEnd: Boolean) -> Unit) :
  ScrollView(context) {
  override fun onScrollChanged(left: Int, top: Int, oldLeft: Int, oldTop: Int) {
    super.onScrollChanged(left, top, oldLeft, oldTop)
    measureEnd()
  }

  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
    super.onLayout(changed, left, top, right, bottom)
    measureEnd()
  }

  private fun measureEnd() {
    val content = getChildAt(0) ?: return
    val overflows = content.height > height
    report(overflows, !overflows || scrollY + height >= content.height - END_SLACK)
  }

  private companion object {
    const val END_SLACK = 4
  }
}
