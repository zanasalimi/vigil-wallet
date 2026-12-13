package app.vigil.signer.ui

import android.app.Activity
import android.graphics.Typeface
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView
import kotlinx.coroutines.channels.Channel

internal enum class GuardianEvent { Confirm, Decline }

/** The same window asks three questions about an address: a guardian, the main phone, or a vault to forget or remove. */
internal enum class GuardianWords(val title: String, val body: String, val confirm: String, val decline: String) {
  Guardian(Copy.GUARDIAN_TITLE, Copy.GUARDIAN_BODY, Copy.GUARDIAN_CONFIRM, Copy.GUARDIAN_DECLINE),
  Owner(Copy.OWNER_TITLE, Copy.OWNER_BODY, Copy.OWNER_CONFIRM, Copy.GUARDIAN_DECLINE),
  Forget(Copy.FORGET_TITLE, Copy.FORGET_BODY, Copy.FORGET_CONFIRM, Copy.FORGET_DECLINE),
  Remove(Copy.REMOVE_TITLE, Copy.REMOVE_BODY, Copy.REMOVE_CONFIRM, Copy.FORGET_DECLINE),
}

/**
 * The guardian address of a vault found again from the seed, and the one place where the owner vouches
 * for it. It is a native window with capture blocked, so the app can neither change the address shown
 * nor answer for the user. Back means no: a guardian nobody confirmed is not remembered.
 */
internal class ConfirmGuardian(
  host: Activity,
  guardian: String,
  private val words: GuardianWords = GuardianWords.Guardian,
) : SecureDialog(host, onBack = { }) {
  val events = Channel<GuardianEvent>(Channel.UNLIMITED)

  init {
    setScreen(layout(guardian), words.title)
    onBackPressedDispatcher.addCallback(
      this,
      object : androidx.activity.OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
          events.trySend(GuardianEvent.Decline)
        }
      },
    )
  }

  private companion object {
    const val ADDRESS_SP = 20f
  }

  private fun layout(guardian: String): View {
    val address = context.text(guardian, ADDRESS_SP, bold = true).apply {
      typeface = Typeface.MONOSPACE
      // The whole address is read out, never a shortened form.
      contentDescription = guardian
      isFocusable = true
    }
    val content = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(context.dp(Space.GUTTER), context.dp(Space.S6), context.dp(Space.GUTTER), context.dp(Space.S4))
      addView(context.text(words.title, 28f, bold = true).asHeading())
      addView(context.text(words.body, 16f, Palette.textSecondary).spaced(top = Space.S2, bottom = Space.S6))
      addView(address.spaced(top = Space.S4, bottom = Space.S6))
      addView(context.primaryButton(words.confirm) { events.trySend(GuardianEvent.Confirm) })
      addView(
        context.primaryButton(words.decline, Palette.surface2, Palette.textPrimary) { events.trySend(GuardianEvent.Decline) }
          .spaced(top = Space.S2),
      )
    }
    return ScrollView(context).apply {
      addView(content, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    }
  }
}
