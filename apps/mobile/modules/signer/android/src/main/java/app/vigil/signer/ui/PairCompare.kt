package app.vigil.signer.ui

import android.app.Activity
import android.graphics.Typeface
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
 */
internal class PairCompare(host: Activity, digits: String) :
  SecureDialog(host, onBack = { }) {
  val events = Channel<CompareEvent>(Channel.UNLIMITED)

  init {
    setScreen(layout(digits))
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
    val grouped = Copy.groupedCode(digits)
    val code = context.text(grouped, 44f, bold = true, gravity = Gravity.CENTER).apply {
      typeface = Typeface.MONOSPACE
      // Read out one digit at a time, in the two groups it is shown in.
      contentDescription = Copy.spokenCode(digits)
      isFocusable = true
    }
    val content = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(context.dp(Space.GUTTER), context.dp(Space.S6), context.dp(Space.GUTTER), context.dp(Space.S4))
      addView(context.text(Copy.COMPARE_TITLE, 28f, bold = true))
      addView(context.text(Copy.COMPARE_BODY, 16f, Palette.textSecondary).spaced(top = Space.S2, bottom = Space.S6))
      addView(code.spaced(top = Space.S4, bottom = Space.S6))
      addView(context.primaryButton(Copy.CODES_MATCH) { events.trySend(CompareEvent.Match) })
      addView(
        context.primaryButton(Copy.CODES_DIFFER, Palette.surface2, Palette.textPrimary) { events.trySend(CompareEvent.Differ) }
          .spaced(top = Space.S2),
      )
    }
    return ScrollView(context).apply {
      addView(content, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    }
  }
}
