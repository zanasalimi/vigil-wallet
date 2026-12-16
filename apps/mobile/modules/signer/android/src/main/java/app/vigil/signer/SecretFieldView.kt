package app.vigil.signer

import android.app.Activity
import android.content.Context
import android.view.ViewGroup
import android.view.WindowManager
import app.vigil.signer.logic.SecretOutcome
import app.vigil.signer.logic.SecretPurpose
import app.vigil.signer.logic.SubmitLabel
import app.vigil.signer.logic.stateEvent
import app.vigil.signer.logic.submittingEvent
import app.vigil.signer.logic.toEvent
import app.vigil.signer.ui.Copy
import app.vigil.signer.ui.FieldState
import app.vigil.signer.ui.SecretField
import app.vigil.signer.ui.SecretRules
import app.vigil.signer.ui.capturePolicyBlocks
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/** What the embedded field needs from the signer: the core's rules and the work each purpose does. */
internal interface SecretHost : SecretRules {
  suspend fun submitSecret(purpose: SecretPurpose, secret: ByteArray): SecretOutcome

  /** Runs [hide] when the app leaves the foreground, until the returned handle is called. */
  fun onHide(hide: () -> Unit): () -> Unit
}

/**
 * `VigilSecretField`: the password field embedded in a React Native screen. JavaScript chooses
 * the purpose and the submit label by key; the characters, the rules and the submit stay here.
 * Events carry only the outcome, and on the steps that enable a Next button, whether the field
 * is empty. The window blocks capture while the field is shown.
 */
class SecretFieldView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val onState by EventDispatcher()
  private val onResult by EventDispatcher()
  private val onSubmitting by EventDispatcher()
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
  private var field: SecretField? = null
  private var built: Triple<SecretPurpose, SubmitLabel, Boolean>? = null
  private var secured: Activity? = null
  private var unhook: (() -> Unit)? = null

  internal var host: SecretHost? = null
  internal var purpose: SecretPurpose? = null
  internal var submitLabel: SubmitLabel? = null
  internal var repeat: Boolean = false

  override val shouldUseAndroidLayout = true

  init {
    // The field shakes sideways past its own edge.
    clipChildren = false
  }

  /** Builds the field once both props are known, and again only if either changes. */
  internal fun build() {
    val purpose = purpose ?: return
    val label = submitLabel ?: return
    val rules = host ?: return
    if (built == Triple(purpose, label, repeat)) return
    built = Triple(purpose, label, repeat)
    removeAllViews()
    val next = SecretField(
      context,
      purpose,
      placeholderFor(purpose),
      label,
      rules,
      onSubmit = { secret -> submit(purpose, secret) },
      onEmptyChanged = { empty -> stateEvent(purpose, empty)?.let { onState(it) } },
      // The lock screen puts the submit beside the field and words the outcome itself.
      inline = purpose == SecretPurpose.Unlock,
      repeat = repeat,
      onSubmitPair = { first, second -> submitPair(purpose, first, second) },
    )
    field = next
    unhook?.invoke()
    unhook = rules.onHide { post { next.hideText() } }
    addView(next, LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    stateEvent(purpose, empty = true)?.let { onState(it) }
  }

  private fun submit(purpose: SecretPurpose, secret: ByteArray) {
    val target = host ?: run {
      secret.fill(0)
      finish(SecretOutcome.Failed)
      return
    }
    onSubmitting(submittingEvent(true))
    scope.launch {
      // The host wipes the bytes whatever the outcome.
      finish(target.submitSecret(purpose, secret))
      onSubmitting(submittingEvent(false))
    }
  }

  /** The password and its repeat in one go: the repeat is only sent once the first was accepted. */
  private fun submitPair(purpose: SecretPurpose, first: ByteArray, second: ByteArray) {
    val target = host ?: run {
      first.fill(0)
      second.fill(0)
      finish(SecretOutcome.Failed)
      return
    }
    onSubmitting(submittingEvent(true))
    scope.launch {
      // The host wipes the bytes it is given; the repeat is wiped here when it is not given.
      val staged = target.submitSecret(purpose, first)
      val outcome = if (staged == SecretOutcome.Done) target.submitSecret(SecretPurpose.ConfirmSet, second) else staged
      if (staged != SecretOutcome.Done) second.fill(0)
      finish(outcome)
      onSubmitting(submittingEvent(false))
    }
  }

  private fun placeholderFor(purpose: SecretPurpose): String =
    when (purpose) {
      SecretPurpose.Set, SecretPurpose.Change, SecretPurpose.Second -> Copy.PASSWORD_NEW
      SecretPurpose.ConfirmSet -> Copy.PASSWORD_REPEAT
      else -> Copy.PASSWORD_LABEL
    }

  private fun finish(outcome: SecretOutcome) {
    // A failure on the pair is the screen's to word, so the person sees one message, not two.
    if (outcome == SecretOutcome.Failed && repeat) {
      field?.renderQuiet()
    } else {
      field?.render(
        when (outcome) {
          is SecretOutcome.Wrong -> FieldState.Wrong(outcome.triesLeft)
          is SecretOutcome.LockedOut -> FieldState.LockedOut(lockedOutClock(outcome.remainingMillis))
          SecretOutcome.Weak, SecretOutcome.DifferentRequired -> FieldState.Message(Copy.PASSWORD_DIFFERENT)
          SecretOutcome.Mismatch -> FieldState.Message(Copy.PASSWORD_MISMATCH)
          SecretOutcome.Failed -> FieldState.Message(Copy.PASSWORD_FAILED)
          else -> FieldState.Idle
        },
      )
    }
    onResult(outcome.toEvent())
  }

  private fun lockedOutClock(remaining: Long): () -> Long {
    val endsAt = android.os.SystemClock.elapsedRealtime() + remaining
    return { endsAt - android.os.SystemClock.elapsedRealtime() }
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    val activity = appContext.currentActivity ?: return
    secured = activity
    ScreenSecurity.fieldShown(activity)
  }

  override fun onDetachedFromWindow() {
    secured?.let(ScreenSecurity::fieldHidden)
    secured = null
    super.onDetachedFromWindow()
  }

  internal fun destroy() {
    scope.cancel()
    unhook?.invoke()
    unhook = null
    field?.clear()
  }
}

/**
 * Who wants the window's secure flag: the screen that asked for it and any password field on
 * show. The flag stays while either does.
 */
internal object ScreenSecurity {
  private var screen = false
  private var fields = 0

  fun setScreen(activity: Activity, secure: Boolean) {
    screen = secure
    apply(activity)
  }

  fun fieldShown(activity: Activity) {
    fields += 1
    apply(activity)
  }

  fun fieldHidden(activity: Activity) {
    fields = (fields - 1).coerceAtLeast(0)
    apply(activity)
  }

  private fun apply(activity: Activity) {
    activity.runOnUiThread {
      if (capturePolicyBlocks() && (screen || fields > 0)) {
        activity.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
      } else {
        activity.window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
      }
    }
  }
}
