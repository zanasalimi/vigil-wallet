package app.vigil.signer.hardware

import android.os.Build
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricManager.Authenticators
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.LifecycleOwner
import java.security.Signature
import javax.crypto.Cipher
import kotlin.coroutines.resume
import kotlinx.coroutines.suspendCancellableCoroutine

sealed interface PromptResult<out T> {
  data class Success<T>(val value: T) : PromptResult<T>

  /** The user dismissed the prompt or chose the PIN instead. Not an attempt, not an error. */
  data object Cancelled : PromptResult<Nothing>

  /** The user chose the PIN instead, on a version that cannot combine the prompt with the device credential. */
  data object UsePin : PromptResult<Nothing>

  /** The biometric hardware is locked after too many wrong scans. */
  data object LockedOut : PromptResult<Nothing>

  /** The system cannot show this prompt on this device right now. */
  data object Unavailable : PromptResult<Nothing>
}

/**
 * The system prompts the signer uses. All run on the main thread and resume exactly once. Each
 * one calls [onOpen] first, which marks it as the app's own so the trip to the background it may
 * cause does not start auto-lock, and [onFailedScan] for every biometric scan that did not match.
 */
class Prompts(
  private val activity: FragmentActivity,
  private val onOpen: () -> Unit = { },
  private val onFailedScan: () -> Unit = { },
) {
  /** Whether a signature can be released by a prompt, rather than only by the PIN pad. */
  val presenceAvailable: Boolean
    get() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R ||
      BiometricManager.from(activity).canAuthenticate(Authenticators.BIOMETRIC_STRONG) == BiometricManager.BIOMETRIC_SUCCESS

  val biometricsEnrolled: Boolean
    get() = BiometricManager.from(activity).canAuthenticate(Authenticators.BIOMETRIC_STRONG) == BiometricManager.BIOMETRIC_SUCCESS

  val biometricsPresent: Boolean
    get() = BiometricManager.from(activity).canAuthenticate(Authenticators.BIOMETRIC_STRONG) != BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE

  /** Signs [message] with a key that releases only after this prompt, which is the user's presence. */
  suspend fun signPresence(
    signature: Signature,
    message: ByteArray,
    title: String,
    subtitle: String,
    usePin: String,
  ): PromptResult<ByteArray> {
    val combined = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
    val info = BiometricPrompt.PromptInfo.Builder().setTitle(title).setSubtitle(subtitle).apply {
      if (combined) {
        setAllowedAuthenticators(Authenticators.BIOMETRIC_STRONG or Authenticators.DEVICE_CREDENTIAL)
      } else {
        setAllowedAuthenticators(Authenticators.BIOMETRIC_STRONG)
        setNegativeButtonText(usePin)
      }
    }.build()
    return when (val result = authenticate(info, BiometricPrompt.CryptoObject(signature))) {
      is PromptResult.Success -> {
        val signed = result.value?.signature ?: return PromptResult.Unavailable
        signed.update(message)
        PromptResult.Success(signed.sign())
      }
      PromptResult.Cancelled -> PromptResult.Cancelled
      PromptResult.UsePin -> PromptResult.UsePin
      PromptResult.LockedOut -> PromptResult.LockedOut
      PromptResult.Unavailable -> PromptResult.Unavailable
    }
  }

  /** A strong biometric check with no key attached; keys with a validity window open afterwards. */
  suspend fun biometric(title: String, subtitle: String, cancel: String): PromptResult<Unit> {
    val info = BiometricPrompt.PromptInfo.Builder()
      .setTitle(title)
      .setSubtitle(subtitle)
      .setAllowedAuthenticators(Authenticators.BIOMETRIC_STRONG)
      .setNegativeButtonText(cancel)
      .setConfirmationRequired(false)
      .build()
    return when (val result = authenticate(info, null)) {
      is PromptResult.Success -> PromptResult.Success(Unit)
      PromptResult.Cancelled -> PromptResult.Cancelled
      PromptResult.UsePin -> PromptResult.UsePin
      PromptResult.LockedOut -> PromptResult.LockedOut
      PromptResult.Unavailable -> PromptResult.Unavailable
    }
  }

  /** A strong biometric check that releases [cipher], which belongs to a key that needs one per use. */
  suspend fun biometricCipher(title: String, subtitle: String, cancel: String, cipher: Cipher): PromptResult<Cipher> {
    val info = BiometricPrompt.PromptInfo.Builder()
      .setTitle(title)
      .setSubtitle(subtitle)
      .setAllowedAuthenticators(Authenticators.BIOMETRIC_STRONG)
      .setNegativeButtonText(cancel)
      .setConfirmationRequired(false)
      .build()
    return when (val result = authenticate(info, BiometricPrompt.CryptoObject(cipher))) {
      is PromptResult.Success -> result.value?.cipher?.let { PromptResult.Success(it) } ?: PromptResult.Unavailable
      PromptResult.Cancelled -> PromptResult.Cancelled
      PromptResult.UsePin -> PromptResult.UsePin
      PromptResult.LockedOut -> PromptResult.LockedOut
      PromptResult.Unavailable -> PromptResult.Unavailable
    }
  }

  /** The device credential alone, for erasing a wallet whose PIN is forgotten. */
  suspend fun deviceCredential(title: String): PromptResult<Unit> {
    val info = BiometricPrompt.PromptInfo.Builder()
      .setTitle(title)
      .setAllowedAuthenticators(eraseAuthenticators())
      .build()
    return when (val result = authenticate(info, null)) {
      is PromptResult.Success -> PromptResult.Success(Unit)
      PromptResult.Cancelled -> PromptResult.Cancelled
      PromptResult.UsePin -> PromptResult.UsePin
      PromptResult.LockedOut -> PromptResult.LockedOut
      PromptResult.Unavailable -> PromptResult.Unavailable
    }
  }

  // Strong biometrics or the screen lock. Android 9 and 10 reject that combination, so there only
  // the screen lock is offered, which is still never the weak class.
  private fun eraseAuthenticators(): Int =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      Authenticators.BIOMETRIC_STRONG or Authenticators.DEVICE_CREDENTIAL
    } else {
      Authenticators.DEVICE_CREDENTIAL
    }

  private suspend fun authenticate(
    info: BiometricPrompt.PromptInfo,
    crypto: BiometricPrompt.CryptoObject?,
  ): PromptResult<BiometricPrompt.CryptoObject?> =
    suspendCancellableCoroutine { continuation ->
      onOpen()
      // A prompt belongs to the activity that showed it. If that activity is destroyed, for example
      // by a font size change, the prompt never calls back, and the flow that waits on it would hold
      // the signer's one-flow lock for good. Treat the loss of the activity as a cancel.
      val lifecycle = activity.lifecycle
      val watcher = object : LifecycleEventObserver {
        override fun onStateChanged(source: LifecycleOwner, event: Lifecycle.Event) {
          if (event != Lifecycle.Event.ON_DESTROY) return
          lifecycle.removeObserver(this)
          if (continuation.isActive) continuation.resume(PromptResult.Cancelled)
        }
      }
      lifecycle.addObserver(watcher)
      val callback = object : BiometricPrompt.AuthenticationCallback() {
        override fun onAuthenticationFailed() = onFailedScan()

        override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
          lifecycle.removeObserver(watcher)
          if (continuation.isActive) continuation.resume(PromptResult.Success(result.cryptoObject))
        }

        override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
          val outcome = when (errorCode) {
            BiometricPrompt.ERROR_LOCKOUT, BiometricPrompt.ERROR_LOCKOUT_PERMANENT -> PromptResult.LockedOut
            BiometricPrompt.ERROR_NEGATIVE_BUTTON -> PromptResult.UsePin
            BiometricPrompt.ERROR_USER_CANCELED, BiometricPrompt.ERROR_CANCELED -> PromptResult.Cancelled
            else -> PromptResult.Unavailable
          }
          lifecycle.removeObserver(watcher)
          if (continuation.isActive) continuation.resume(outcome)
        }
      }
      val main = ContextCompat.getMainExecutor(activity)
      val prompt = BiometricPrompt(activity, main, callback)
      // Cancellation can arrive on any thread, for example when the app's JavaScript is torn down,
      // and the lifecycle and the prompt only accept calls on the main thread.
      continuation.invokeOnCancellation {
        main.execute {
          lifecycle.removeObserver(watcher)
          prompt.cancelAuthentication()
        }
      }
      if (crypto == null) prompt.authenticate(info) else prompt.authenticate(info, crypto)
    }
}
