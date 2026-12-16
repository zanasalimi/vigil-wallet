package app.vigil.signer.ui

import android.app.Activity
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import app.vigil.signer.logic.SecretPurpose
import app.vigil.signer.logic.SubmitLabel
import app.vigil.signer.logic.TwoStepConfirm
import kotlinx.coroutines.channels.Channel

/** What a secret window reports. The bytes in [Submit] belong to the receiver, who wipes them. */
internal sealed interface SecretEvent {
  class Submit(val secret: ByteArray) : SecretEvent

  data object Cancel : SecretEvent
}

internal data class SecretWindowSpec(
  val title: String,
  val body: String,
  val label: String,
  val purpose: SecretPurpose,
  val submitLabel: SubmitLabel = SubmitLabel.Continue,
  val encoding: SecretEncoding = SecretEncoding.Password,
  /** Shown above the field and never dismissed, as on the second password window. */
  val warning: String? = null,
  /** Asks for the new password twice on this one page, as the password step does. */
  val pair: Boolean = false,
)

/**
 * A native window around the password field, for the flows a module function starts: checking
 * the current password, choosing a new one, the signing fallback and the backup password. Capture
 * is blocked from the first frame. Back cancels.
 */
internal class SecretWindow(host: Activity, spec: SecretWindowSpec, rules: SecretRules) :
  SecureDialog(host, onBack = { }) {
  val events = Channel<SecretEvent>(Channel.UNLIMITED)

  private val title = context.text(spec.title, Typography.title1.size, bold = true).asHeading()
  private val body = context.text(spec.body, Typography.callout.size, Palette.textSecondary)
  private val field = SecretField(
    context,
    spec.purpose,
    spec.label,
    spec.submitLabel,
    rules,
    spec.encoding,
    onSubmit = { events.trySend(SecretEvent.Submit(it)) },
    repeat = spec.pair,
    // Both go to the same reader, one after the other: it checks the first and then the repeat.
    onSubmitPair = { first, second ->
      events.trySend(SecretEvent.Submit(first))
      events.trySend(SecretEvent.Submit(second))
    },
  )
  private val paired = spec.pair

  init {
    val content = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(context.dp(Space.GUTTER), context.dp(Space.S8), context.dp(Space.GUTTER), context.dp(Space.S6))
      addView(title)
      addView(body.spaced(top = Space.S2, bottom = Space.S6))
      spec.warning?.let { addView(context.banner(BannerKind.Warning, spec.title, it).spaced(bottom = Space.S4)) }
      addView(field)
      addView(cancelLink().spaced(top = Space.S4))
    }
    setScreen(
      ScrollView(context).apply {
        isFillViewport = true
        addView(content, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
      },
      spec.title,
    )
    onBackPressedDispatcher.addCallback(
      this,
      object : androidx.activity.OnBackPressedCallback(true) {
        override fun handleOnBackPressed() = requestCancel()
      },
    )
    setOnShowListener { field.focus() }
  }

  fun render(state: FieldState) = field.render(state)

  /** Moves the same window on to the next step, for example from a new password to its repeat. */
  fun setPrompt(newTitle: String, newBody: String, newLabel: String) {
    title.text = newTitle
    body.text = newBody
    // On the paired page both entries are already on screen, so there is no next label.
    if (!paired) field.setLabel(newLabel)
    field.render(FieldState.Idle)
    field.focus()
  }

  private fun requestCancel() {
    field.clear()
    events.trySend(SecretEvent.Cancel)
  }

  override fun dismiss() {
    field.clear()
    super.dismiss()
  }

  private fun cancelLink(): View =
    context.text(Copy.CANCEL, Typography.callout.size, Palette.textSecondary, gravity = android.view.Gravity.CENTER).apply {
      minHeight = context.dp(Sizes.TOUCH_MIN)
      isClickable = true
      isFocusable = true
      asButton()
      setOnClickListener { requestCancel() }
    }
}

internal enum class HoldEvent { Confirmed, Cancelled }

/**
 * The last step of setting or removing the second password: the warning both personas read in
 * the same words, and a hold. A screen reader or switch user cannot hold, so they get two steps
 * instead: the button arms, and a second tap inside the window confirms. No single tap or
 * accessibility click ever confirms.
 */
internal class HoldWindow(
  host: Activity,
  title: String,
  body: String,
  warning: String,
  private val holdLabel: String,
  private val actionLabel: String,
) : SecureDialog(host, onBack = { }) {
  val events = Channel<HoldEvent>(Channel.UNLIMITED)

  private val twoStep = TwoStepConfirm()
  private val control = FrameLayout(context)
  private var stopWatching: () -> Unit = { }
  private val disarm = Runnable {
    twoStep.disarm()
    renderControl(forceTwoStep = true)
  }

  init {
    val content = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(context.dp(Space.GUTTER), context.dp(Space.S8), context.dp(Space.GUTTER), context.dp(Space.S6))
      addView(context.text(title, Typography.title1.size, bold = true).asHeading())
      addView(context.text(body, Typography.callout.size, Palette.textSecondary).spaced(top = Space.S2, bottom = Space.S6))
      addView(context.banner(BannerKind.Warning, title, warning).spaced(bottom = Space.S6))
      addView(View(context), LinearLayout.LayoutParams(0, 0, 1f))
      addView(control)
      addView(
        context.primaryButton(Copy.CANCEL, Palette.surface2, Palette.textPrimary) { events.trySend(HoldEvent.Cancelled) }
          .spaced(top = Space.S2),
      )
    }
    setScreen(content, title)
    renderControl(forceTwoStep = false)
    onBackPressedDispatcher.addCallback(
      this,
      object : androidx.activity.OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
          events.trySend(HoldEvent.Cancelled)
        }
      },
    )
  }

  override fun onStart() {
    super.onStart()
    // Read again whenever a service starts or stops, so the control never keeps a stale setting.
    stopWatching = context.watchAssistiveTech { renderControl(forceTwoStep = false) }
  }

  override fun onStop() {
    stopWatching()
    stopWatching = { }
    control.removeCallbacks(disarm)
    super.onStop()
  }

  private fun renderControl(forceTwoStep: Boolean) {
    control.removeCallbacks(disarm)
    twoStep.disarm()
    control.removeAllViews()
    val view = if (forceTwoStep || context.holdUnavailable()) {
      context.primaryButton(actionLabel) { }.also { button -> button.setOnClickListener { tapped(button) } }
    } else {
      // An accessibility click on the hold button cannot hold, so it offers the two steps instead.
      HoldButton(
        context,
        holdLabel,
        onAssistiveSign = { renderControl(forceTwoStep = true) },
        onCompleted = { events.trySend(HoldEvent.Confirmed) },
      )
    }
    control.addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
  }

  private fun tapped(button: TextView) {
    if (twoStep.activate(SystemClock.uptimeMillis())) {
      events.trySend(HoldEvent.Confirmed)
      return
    }
    button.text = Copy.DURESS_TAP_AGAIN
    button.contentDescription = Copy.DURESS_TAP_AGAIN
    button.announceForAccessibility(Copy.DURESS_TAP_AGAIN)
    // A second step that stays armed forever could be hit by accident, so it lapses.
    control.postDelayed(disarm, TwoStepConfirm.WINDOW_MILLIS)
  }
}
