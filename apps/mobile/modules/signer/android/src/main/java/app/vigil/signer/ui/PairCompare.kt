package app.vigil.signer.ui

import android.app.Activity
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView
import kotlinx.coroutines.channels.Channel

internal enum class CompareEvent { Match, Differ }

/**
 * The six digits both users compare, and the one place where the answer is given. It is a native
 * window with capture blocked, so the app can neither read the digits nor say for the user that
 * they match. Back means the codes did not match: a pairing nobody confirmed is discarded.
 *
 * The other phone's name and progress are not known here, and text from the app is not let into
 * this window, so the live line speaks of "the other phone" rather than a name.
 */
internal class PairCompare(host: Activity, digits: String) :
  SecureDialog(host, onBack = { }) {
  val events = Channel<CompareEvent>(Channel.UNLIMITED)

  init {
    setScreen(layout(digits), Copy.COMPARE_TITLE)
    onBackPressedDispatcher.addCallback(
      this,
      object : androidx.activity.OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
          events.trySend(CompareEvent.Differ)
        }
      },
    )
  }

  private fun layout(digits: String): View {
    val narrow = context.resources.configuration.screenWidthDp < NARROW_DP
    val tiles = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER
      digits.forEachIndexed { index, digit ->
        val tile = context.text(digit.toString(), if (narrow) TILE_SP_NARROW else TILE_SP, bold = true, gravity = Gravity.CENTER).tabular().apply {
          background = context.roundedBackground(Palette.surface1, if (narrow) Radius.CELL else Radius.MD)
          minWidth = context.dp(if (narrow) TILE_WIDTH_NARROW else TILE_WIDTH)
          minHeight = context.dp(if (narrow) TILE_HEIGHT_NARROW else TILE_HEIGHT)
        }
        addView(tile.spaced(start = if (index == 0) 0 else if (narrow) Space.S1_5 else Space.S2))
      }
      // Read out one digit at a time, in the two groups it is shown in.
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
      isFocusable = true
      contentDescription = Copy.spokenCode(digits)
      testId("pair-code")
    }
    tiles.forEachChild { it.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO }
    val live = LiveChip(context, Copy.COMPARE_PEER_CHECKING, DotPattern.Pulse).apply {
      layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { gravity = Gravity.CENTER_HORIZONTAL }
    }
    val content = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER_HORIZONTAL
      setPadding(context.dp(Space.GUTTER), 0, context.dp(Space.GUTTER), context.dp(Space.S4))
      addView(
        context.text(Copy.COMPARE_TITLE, HEAD_SP, bold = true, gravity = Gravity.CENTER).asHeading().apply {
          minHeight = context.dp(HEAD_HEIGHT)
        },
        LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT),
      )
      addView(context.text(Copy.COMPARE_BODY, SUB_SP, Palette.textSecondary, gravity = Gravity.CENTER).paragraph().spaced(top = Space.S0_5, start = Space.S1, end = Space.S1))
      addView(tiles.spaced(top = CODE_GAP))
      addView(live.spaced(top = LIVE_GAP))
    }
    val no = context.pillButton(Copy.CODES_DIFFER, ButtonKind.Secondary) { events.trySend(CompareEvent.Differ) }.testId("pair-differs")
    val yes = context.pillButton(Copy.CODES_MATCH) { events.trySend(CompareEvent.Match) }.testId("pair-matches")
    val foot = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      setPadding(context.dp(Space.GUTTER), context.dp(Space.S2), context.dp(Space.GUTTER), context.dp(Space.S4))
      addView(no, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
      addView(yes, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginStart = context.dp(Space.S2_5) })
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

  private fun ViewGroup.forEachChild(action: (View) -> Unit) {
    for (index in 0 until childCount) action(getChildAt(index))
  }

  private companion object {
    const val NARROW_DP = 370
    const val TILE_SP = 30f
    const val TILE_SP_NARROW = 28f
    const val TILE_WIDTH = 46
    const val TILE_WIDTH_NARROW = 42
    const val TILE_HEIGHT = 62
    const val TILE_HEIGHT_NARROW = 58
    const val HEAD_SP = 17f
    const val HEAD_HEIGHT = 60
    const val SUB_SP = 15f
    const val CODE_GAP = 34
    const val LIVE_GAP = 22
  }
}
