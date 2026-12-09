package app.vigil.signer.ui

import android.content.Context
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView

/** A result in a list of checks. The glyph and the colour always travel together. */
internal enum class CheckStatus(val glyph: String) {
  Pass("✓"),
  Warn("!"),
  Fail("✕"),
  Loading("…"),
}

private fun CheckStatus.tint(): Int =
  when (this) {
    CheckStatus.Pass -> Palette.safe
    CheckStatus.Warn -> Palette.warning
    CheckStatus.Fail -> Palette.danger
    CheckStatus.Loading -> Palette.textSecondary
  }

/** One line of the checks list: a status disc, what was checked, and the answer on the right. */
internal fun Context.checkRow(status: CheckStatus, title: String, value: String? = null): View =
  LinearLayout(this).apply {
    orientation = LinearLayout.HORIZONTAL
    gravity = Gravity.CENTER_VERTICAL
    minimumHeight = dp(CHECK_ROW_HEIGHT)
    val disc = text(status.glyph, 14f, Palette.textInverse, bold = true, gravity = Gravity.CENTER).apply {
      background = roundedBackground(status.tint(), CHECK_DISC / 2)
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    }
    addView(disc, LinearLayout.LayoutParams(dp(CHECK_DISC), dp(CHECK_DISC)))
    val colour = if (status == CheckStatus.Loading) Palette.textSecondary else Palette.textPrimary
    addView(text(title, 15.5f, colour).spaced(start = Space.S3), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
    value?.let { addView(text(it, 14f, if (status == CheckStatus.Pass) Palette.textSecondary else status.tint()).spaced(start = Space.S2)) }
    val word = when (status) {
      CheckStatus.Pass -> Copy.CHECK_PASSED
      CheckStatus.Warn -> Copy.CHECK_WARNING
      CheckStatus.Fail -> Copy.CHECK_FAILED
      CheckStatus.Loading -> Copy.CHECK_RUNNING
    }
    contentDescription = listOfNotNull(word, title, value).joinToString(". ")
    isFocusable = true
  }

internal enum class BannerKind { Danger, Warning, Neutral }

/** A banner with a round icon, a title and one sentence. Not dismissible. */
internal fun Context.banner(kind: BannerKind, title: String, description: String): View {
  val (fill, disc, glyph, glyphColour) = when (kind) {
    BannerKind.Danger -> Look(Palette.dangerBackground, Palette.danger, "✕", Palette.textPrimary)
    BannerKind.Warning -> Look(Palette.warningBackground, Palette.warning, "!", Palette.textInverse)
    BannerKind.Neutral -> Look(Palette.surface1, Palette.surface3, "i", Palette.textPrimary)
  }
  return LinearLayout(this).apply {
    orientation = LinearLayout.HORIZONTAL
    gravity = Gravity.CENTER_VERTICAL
    background = roundedBackground(fill, Radius.LG)
    setPadding(dp(Space.S3), dp(Space.S3), dp(Space.S3), dp(Space.S3))
    addView(
      text(glyph, 18f, glyphColour, bold = true, gravity = Gravity.CENTER).apply {
        background = roundedBackground(disc, BANNER_DISC / 2)
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
      },
      LinearLayout.LayoutParams(dp(BANNER_DISC), dp(BANNER_DISC)),
    )
    addView(
      column(text(title, 15f, bold = true), text(description, 13.5f, Palette.textSecondary).spaced(top = 2)).spaced(start = Space.S3),
      LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f),
    )
    contentDescription = "$title. $description"
    isFocusable = true
  }
}

private data class Look(val fill: Int, val disc: Int, val glyph: String, val glyphColour: Int)

private const val CHECK_ROW_HEIGHT = 46
private const val CHECK_DISC = 26
private const val BANNER_DISC = 40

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
