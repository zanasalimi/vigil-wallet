package app.vigil.signer

import android.app.Activity
import android.os.Build
import android.view.WindowManager
import app.vigil.signer.core.InvalidSignInput
import app.vigil.signer.core.SignInputParser
import app.vigil.signer.flow.SafDocuments
import app.vigil.signer.logic.Encoding
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import uniffi.vigil_core_ffi.ResponseBinding
import uniffi.vigil_core_ffi.TrustAnchor
import uniffi.vigil_core_ffi.devFixtures
import uniffi.vigil_core_ffi.installTrustAnchor

/**
 * What JavaScript can reach. Each function starts a native flow or reads a status and returns
 * a handle, display data or an outcome. Names and shapes are mirrored in `index.ts` and on iOS,
 * and a test keeps the three lists identical.
 */
class SignerModule : Module() {
  private val controller by lazy {
    SignerController(
      context = requireNotNull(appContext.reactContext) { "React context is not ready" },
      currentActivity = { appContext.currentActivity },
      keyCore = CoreKeysProvider.create(),
      documents = documents,
    )
  }
  private val documents = SafDocuments { appContext.currentActivity }

  override fun definition() = ModuleDefinition {
    Name("VigilSigner")

    // The trust anchor is set here, below JavaScript, before any response is verified.
    // Bundled keys cannot fail to install; if they somehow did, verification reports
    // NoTrustAnchor and every response is treated as unavailable.
    OnCreate {
      installTrustAnchor(TrustAnchor.Bundled)
      controller.discardIncompleteProvisioning()
    }

    // Keep the app switcher from showing a snapshot of any screen, locked or not.
    OnActivityEntersForeground { appContext.currentActivity?.let(::coverRecents) }

    OnActivityEntersBackground { controller.onBackground() }

    OnActivityResult { _, result -> documents.onActivityResult(result.requestCode, result.resultCode, result.data) }

    Function("walletExists") { controller.walletExists() }

    Function("lockoutRemainingMs") { controller.lockoutRemainingMs() }

    Function("devFixtures") {
      devFixtures().map { fixture ->
        val binding = fixture.binding
        mapOf(
          "name" to fixture.name,
          "envelope" to fixture.envelope.toString(Charsets.UTF_8),
          "requestHash" to fixture.requestHash.joinToString("") { "%02x".format(it) },
          "chainId" to (binding as? ResponseBinding.Chain)?.chainId?.toString(),
          "minBlock" to (binding as? ResponseBinding.Chain)?.minBlock?.toString(),
        )
      }
    }

    Function("capabilities") { controller.capabilities() }

    Function("isUnlocked") { controller.isUnlocked }

    Function("biometricsEnrolled") { controller.biometricsEnrolled }

    AsyncFunction("generateSeed") { wordCount: Int -> controller.generateSeed(wordCount) }

    AsyncFunction("revealSeed") Coroutine { handle: String -> controller.revealSeed(handle) }

    AsyncFunction("checkSeed") Coroutine { handle: String -> controller.checkSeed(handle) }

    AsyncFunction("pickSeed") Coroutine { ->
      controller.pickSeed()?.let { mapOf("status" to "imported", "handle" to it) } ?: mapOf("status" to "cancelled")
    }

    AsyncFunction("discardSeed") { handle: String -> controller.discardSeed(handle) }

    AsyncFunction("provision") Coroutine { handle: String ->
      when (val outcome = controller.provision(handle)) {
        is ProvisionOutcome.Provisioned -> mapOf("status" to "provisioned", "presenceKeys" to outcome.presenceKeys)
        ProvisionOutcome.Cancelled -> mapOf("status" to "cancelled")
        is ProvisionOutcome.Failed -> mapOf("status" to "failed", "reason" to outcome.reason)
      }
    }

    AsyncFunction("unlock") Coroutine { ->
      mapOf("status" to if (controller.unlock()) "unlocked" else "cancelled")
    }

    AsyncFunction("lock") { controller.lock() }

    AsyncFunction("enrolBiometrics") Coroutine { -> controller.enrolBiometrics() }

    AsyncFunction("disableBiometrics") Coroutine { -> controller.disableBiometrics() }

    AsyncFunction("changePin") Coroutine { -> controller.changePin() }

    AsyncFunction("showRecoveryPhrase") Coroutine { -> controller.showRecoveryPhrase() }

    AsyncFunction("address") { index: Int -> controller.address(index) }

    AsyncFunction("openStore") { controller.openStore() }

    AsyncFunction("sealStore") { token: String, document: String -> controller.sealStore(token, document) }

    AsyncFunction("sign") Coroutine { request: Map<String, Any?>, verdicts: List<Map<String, Any?>>, context: Map<String, Any?> ->
      val input = try {
        SignInputParser.parse(request, verdicts, context)
      } catch (invalid: InvalidSignInput) {
        return@Coroutine mapOf("status" to "error")
      }
      when (val outcome = controller.sign(input)) {
        is SignOutcome.Signed -> mapOf("status" to "signed", "signature" to Encoding.toHex(outcome.signature))
        SignOutcome.Rejected -> mapOf("status" to "rejected")
        is SignOutcome.Blocked -> mapOf("status" to "blocked", "reasons" to outcome.reasons)
        SignOutcome.Stale -> mapOf("status" to "stale")
        SignOutcome.Failed -> mapOf("status" to "error")
      }
    }

    AsyncFunction("setDuress") Coroutine { -> controller.setDuress() }

    AsyncFunction("sealBackup") Coroutine { ->
      when (val outcome = controller.sealBackup()) {
        BackupSealOutcome.Sealed -> mapOf("status" to "sealed")
        BackupSealOutcome.Cancelled -> mapOf("status" to "cancelled")
        is BackupSealOutcome.Failed -> mapOf("status" to "failed", "reason" to outcome.reason)
      }
    }

    AsyncFunction("exportBackup") Coroutine { -> controller.exportBackup() }

    AsyncFunction("restoreBackup") Coroutine { ->
      when (val outcome = controller.restoreBackup()) {
        RestoreOutcome.Restored -> mapOf("status" to "restored")
        RestoreOutcome.Cancelled -> mapOf("status" to "cancelled")
        is RestoreOutcome.Failed -> mapOf("status" to "failed", "reason" to outcome.reason)
      }
    }

    AsyncFunction("erase") Coroutine { auth: String ->
      if (controller.erase(authWithPin = auth == "pin")) "erased" else "cancelled"
    }
  }

  // API 33 can opt a window out of the recents snapshot. Older versions can only block capture
  // for the whole window, which also blocks screenshots there; that is accepted for them.
  private fun coverRecents(activity: Activity) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      activity.setRecentsScreenshotEnabled(false)
    } else {
      activity.window.setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)
    }
  }
}
