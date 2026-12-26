package app.vigil.signer.ui

import android.app.Activity
import android.text.SpannableString
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView
import kotlinx.coroutines.channels.Channel

internal enum class GuardianEvent { Confirm, Decline }

/** The same window asks about an address: a guardian, the main phone, a vault to forget, remove or give up on. */
internal enum class GuardianWords(val title: String, val body: String, val confirm: String, val decline: String) {
  Guardian(Copy.GUARDIAN_TITLE, Copy.GUARDIAN_BODY, Copy.GUARDIAN_CONFIRM, Copy.GUARDIAN_DECLINE),
  Owner(Copy.OWNER_TITLE, Copy.OWNER_BODY, Copy.OWNER_CONFIRM, Copy.GUARDIAN_DECLINE),
  Forget(Copy.FORGET_TITLE, Copy.FORGET_BODY, Copy.FORGET_CONFIRM, Copy.FORGET_DECLINE),
  Remove(Copy.REMOVE_TITLE, Copy.REMOVE_BODY, Copy.REMOVE_CONFIRM, Copy.FORGET_DECLINE),
  Abandon(Copy.ABANDON_TITLE, Copy.ABANDON_BODY, Copy.REMOVE_CONFIRM, Copy.FORGET_DECLINE),
  Replace(Copy.ABANDON_TITLE, Copy.REPLACE_BODY, Copy.REMOVE_CONFIRM, Copy.FORGET_DECLINE),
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

  /**
   * The address as the kit shows one: the whole of it, in a card, with the first six and the last
   * four characters in white, which is where look-alike addresses try to match.
   */
  private fun layout(guardian: String): View {
    val shown = SpannableString(guardian).apply {
      val ink = Palette.textPrimary
      if (guardian.length > HEAD + TAIL) {
        setSpan(ForegroundColorSpan(ink), 0, HEAD, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        setSpan(ForegroundColorSpan(ink), guardian.length - TAIL, guardian.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
      }
    }
    val address = context.text(shown, ADDRESS_SP, Palette.textSecondary, gravity = Gravity.CENTER).tabular().paragraph().apply {
      // The whole address is read out, never a shortened form.
      contentDescription = guardian
      isFocusable = true
    }
    val card = context.card(address.spaced(top = Space.S3, bottom = Space.S3))
    val content = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(context.dp(Space.GUTTER), context.dp(Space.S6), context.dp(Space.GUTTER), context.dp(Space.S4))
      addView(context.title(words.title).asHeading())
      addView(context.text(words.body, 16f, Palette.textSecondary).paragraph().spaced(top = Space.S2, bottom = Space.S6))
      addView(card)
    }
    val destructive = words == GuardianWords.Forget || words == GuardianWords.Remove || words == GuardianWords.Abandon || words == GuardianWords.Replace
    val foot = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(context.dp(Space.GUTTER), context.dp(Space.S2), context.dp(Space.GUTTER), context.dp(Space.S4))
      addView(context.pillButton(words.confirm, if (destructive) ButtonKind.Danger else ButtonKind.Primary) { events.trySend(GuardianEvent.Confirm) })
      addView(context.pillButton(words.decline, ButtonKind.Secondary) { events.trySend(GuardianEvent.Decline) }.spaced(top = Space.S2_5))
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

  private companion object {
    const val ADDRESS_SP = 17f
    const val HEAD = 6
    const val TAIL = 4
  }
}
