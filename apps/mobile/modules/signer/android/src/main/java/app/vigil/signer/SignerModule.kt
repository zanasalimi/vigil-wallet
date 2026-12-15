package app.vigil.signer

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import androidx.core.content.ContextCompat
import app.vigil.signer.core.InstallMode
import app.vigil.signer.core.InvalidSignInput
import app.vigil.signer.core.KeyFailure
import app.vigil.signer.core.KeyFailureCode
import app.vigil.signer.core.PairFailure
import app.vigil.signer.core.PairFailureCode
import app.vigil.signer.core.PairedPeer
import app.vigil.signer.core.PairedRecord
import app.vigil.signer.core.PairedRole
import app.vigil.signer.core.PairingSettings
import app.vigil.signer.core.SafeOperationData
import app.vigil.signer.core.VaultRequest
import app.vigil.signer.core.VaultPin
import app.vigil.signer.core.wire
import app.vigil.signer.core.SignInputParser
import app.vigil.signer.flow.SafDocuments
import app.vigil.signer.logic.Encoding
import app.vigil.signer.logic.SecretPurpose
import app.vigil.signer.logic.SubmitLabel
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
  private val controller: SignerController by lazy {
    SignerController(
      context = requireNotNull(appContext.reactContext) { "React context is not ready" },
      currentActivity = { appContext.currentActivity },
      keyCore = CoreKeysProvider.create(),
      documents = documents,
    )
  }
  private val documents = SafDocuments({ appContext.currentActivity }, onOpen = { controller.markOwnPrompt() })
  private var screenOff: BroadcastReceiver? = null

  override fun definition() = ModuleDefinition {
    Name("VigilSigner")

    // The trust anchor is set here, below JavaScript, before any response is verified.
    // Bundled keys cannot fail to install; if they somehow did, verification reports
    // NoTrustAnchor and every response is treated as unavailable.
    Events("onDeviceLock")

    OnCreate {
      installTrustAnchor(TrustAnchor.Bundled)
      controller.discardIncompleteProvisioning()
      watchScreenOff()
    }

    OnDestroy {
      screenOff?.let { receiver -> runCatching { appContext.reactContext?.unregisterReceiver(receiver) } }
      screenOff = null
    }

    // Keep the app switcher from showing a snapshot of any screen, locked or not.
    OnActivityEntersForeground {
      appContext.currentActivity?.let(::coverRecents)
      controller.onForeground()
    }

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

    AsyncFunction("deviceIntegrity") { controller.deviceIntegrity() }

    Function("isUnlocked") { controller.isUnlocked }

    Function("biometricsEnrolled") { controller.biometricsEnrolled }

    AsyncFunction("generateSeed") { wordCount: Int -> controller.generateSeed(wordCount) }

    AsyncFunction("revealSeed") Coroutine { handle: String -> controller.revealSeed(handle) }

    AsyncFunction("checkSeed") Coroutine { handle: String -> controller.checkSeed(handle) }

    AsyncFunction("pickSeed") Coroutine { ->
      controller.pickSeed()?.let { mapOf("status" to "imported", "handle" to it) } ?: mapOf("status" to "cancelled")
    }

    AsyncFunction("discardSeed") { handle: String -> controller.discardSeed(handle) }

    AsyncFunction("provision") Coroutine { handle: String, mode: String ->
      val installMode = InstallMode.entries.firstOrNull { it.wire == mode } ?: return@Coroutine mapOf("status" to "failed", "reason" to "internal")
      when (val outcome = controller.provision(handle, installMode)) {
        is ProvisionOutcome.Provisioned -> mapOf("status" to "provisioned", "presenceKeys" to outcome.presenceKeys)
        ProvisionOutcome.Cancelled -> mapOf("status" to "cancelled")
        is ProvisionOutcome.Failed -> mapOf("status" to "failed", "reason" to outcome.reason)
      }
    }

    // Biometric unlock only. A password unlock happens in the field and reports through its events.
    AsyncFunction("unlock") Coroutine { ->
      if (controller.unlock()) mapOf("status" to "unlocked", "mustSetPassword" to false) else mapOf("status" to "cancelled")
    }

    Function("passwordRequired") { controller.passwordRequired() }

    AsyncFunction("lock") { controller.lock() }

    AsyncFunction("enrolBiometrics") Coroutine { -> controller.enrolBiometrics() }

    AsyncFunction("disableBiometrics") Coroutine { -> controller.disableBiometrics() }

    AsyncFunction("changePassword") Coroutine { -> controller.changePassword() }

    AsyncFunction("showRecoveryPhrase") Coroutine { -> controller.showRecoveryPhrase() }

    AsyncFunction("address") { index: Int -> controller.address(index) }

    Function("installMode") { controller.installMode() }

    Function("paired") { pairedMap(controller.paired()) }

    // Screens that show balances, addresses, words, codes or a request to approve. Recordings and
    // screenshots are blocked while one is open, which also blanks recents below Android 13.
    Function("setScreenSecure") { secure: Boolean ->
      appContext.currentActivity?.let { ScreenSecurity.setScreen(it, secure) }
    }

    // Called just before the app opens a system prompt of its own (permission, picker, share
    // sheet), so the trip to the background it causes starts no auto-lock.
    Function("markOwnPrompt") { controller.markOwnPrompt() }

    Function("ownPromptAgeMs") { controller.ownPromptAgeMs()?.toDouble() }

    AsyncFunction("pairBegin") { role: String, label: String, account: Int, settings: Map<String, Any?>? ->
      pairOutcome {
        val pairRole = PairedRole.entries.firstOrNull { it.wire == role } ?: throw PairFailure(PairFailureCode.NotAvailable)
        controller.pairBegin(pairRole, account.toUInt(), label, settings?.let(::pairingSettings))
        mapOf("status" to "ok")
      }
    }

    AsyncFunction("pairBeginReplacement") { label: String ->
      pairOutcome {
        controller.pairBeginReplacement(label)
        mapOf("status" to "ok")
      }
    }

    AsyncFunction("pairFrames") { pairOutcome { mapOf("status" to "ok", "parts" to controller.pairFrames()) } }

    AsyncFunction("pairAccept") { parts: List<String> ->
      pairOutcome {
        controller.pairAccept(parts)
        mapOf("status" to "ok")
      }
    }

    // The digits are shown and confirmed in a native window; JavaScript only starts it and gets the outcome.
    AsyncFunction("pairCompare") Coroutine { ->
      pairOutcome {
        controller.pairCompare()?.let { mapOf("status" to "paired", "peer" to peerMap(it)) } ?: mapOf("status" to "discarded")
      }
    }

    // Only the salt comes from the app; owner, guardian, network and delay come from the stored pairing.
    AsyncFunction("pairPlan") { salt: String ->
      pairOutcome {
        val bytes = Encoding.hex(salt.removePrefix("0x"))?.takeIf { it.size == PLAN_SALT_BYTES } ?: throw PairFailure(PairFailureCode.BadParams)
        mapOf("status" to "ok", "parts" to controller.pairPlan(bytes))
      }
    }

    // The vault comes from the stored pin; the app only says which one, and it must name the paired guardian.
    AsyncFunction("pairMove") { chainId: String, safe: String ->
      pairOutcome {
        val chain = releaseChain(chainId)
        mapOf("status" to "ok", "parts" to controller.pairMove(chain, safe))
      }
    }

    AsyncFunction("pairJoin") { parts: List<String> ->
      pairOutcome { mapOf("status" to "joined", "vault" to vaultMap(controller.pairJoin(parts))) }
    }

    AsyncFunction("pairCancel") { controller.pairCancel() }

    // The four steps of a transaction both owners sign. Each is checked against the stored pairing and
    // pins, so the fields below are only what the frames are built from, never who or what to trust.
    AsyncFunction("pairRelease") { chainId: String, tx: Map<String, Any?>, ownerSignature: String ->
      pairOutcome {
        val parts = controller.pairRelease(releaseChain(chainId), releaseTx(tx), releaseSignature(ownerSignature))
        mapOf("status" to "ok", "parts" to parts)
      }
    }

    AsyncFunction("pairReleaseRead") { parts: List<String> ->
      pairOutcome {
        val request = controller.pairReleaseRead(parts)
        mapOf("status" to "read", "chainId" to request.chainId.toString(), "safeTx" to safeTxMap(request.tx), "hash" to Encoding.toHex(request.hash))
      }
    }

    AsyncFunction("pairReleaseAnswer") { chainId: String, tx: Map<String, Any?>, signature: String ->
      pairOutcome {
        val parts = controller.pairReleaseAnswer(releaseChain(chainId), releaseTx(tx), releaseSignature(signature))
        mapOf("status" to "ok", "parts" to parts)
      }
    }

    AsyncFunction("pairReleaseAccept") { chainId: String, tx: Map<String, Any?>, parts: List<String> ->
      pairOutcome {
        val signature = controller.pairReleaseAccept(releaseChain(chainId), releaseTx(tx), parts)
        mapOf("status" to "accepted", "signature" to Encoding.toHex(signature))
      }
    }

    // The app's reads of the vault, as raw bytes: the core decides whether they show the vault as pinned. What the
    // app says about the chain is never taken on its word.
    AsyncFunction("pairVerified") { chainId: String, safe: String, snapshot: List<String> ->
      pairOutcome {
        controller.pairVerified(releaseChain(chainId), safe, snapshotOf(snapshot))
        mapOf("status" to "ok")
      }
    }

    // The reads show the vault with its new guardian; the pin this phone staged when it signed the replacement takes
    // over only if the core agrees they match it.
    AsyncFunction("pairReplaced") { chainId: String, safe: String, snapshot: List<String> ->
      pairOutcome {
        controller.pairReplaced(releaseChain(chainId), safe, snapshotOf(snapshot))
        mapOf("status" to "ok")
      }
    }

    // A vault found again from the seed. The owner comes from the derived account, never from the app, and the user
    // vouches for the guardian in a native window unless this phone is paired with it already.
    AsyncFunction("pairRecover") Coroutine { chainId: String, account: Int, vault: Map<String, Any?>, snapshot: List<String> ->
      pairOutcome {
        val chain = releaseChain(chainId)
        val index = account.takeIf { it >= 0 }?.toUInt() ?: throw PairFailure(PairFailureCode.BadParams)
        val cooldown = (vault["cooldownSecs"] as? Number)?.toLong()?.takeIf { it in 1..UInt.MAX_VALUE.toLong() } ?: throw PairFailure(PairFailureCode.BadParams)
        fun field(name: String) = vault[name] as? String ?: throw PairFailure(PairFailureCode.BadParams)
        val pin = controller.pairRecover(
          chain, index, field("safe"), field("delay"), field("canceller"), field("guardian"), cooldown.toUInt(), snapshotOf(snapshot),
        )
        pin?.let { mapOf("status" to "pinned", "vault" to vaultMap(it)) } ?: mapOf("status" to "declined")
      }
    }

    // A guardian restored from its words. The guardian is this phone's own account; the app names only the other key,
    // and the user vouches for it in a native window.
    AsyncFunction("pairRecoverGuardian") Coroutine { chainId: String, vault: Map<String, Any?>, snapshot: List<String> ->
      pairOutcome {
        val chain = releaseChain(chainId)
        val cooldown = (vault["cooldownSecs"] as? Number)?.toLong()?.takeIf { it in 1..UInt.MAX_VALUE.toLong() } ?: throw PairFailure(PairFailureCode.BadParams)
        fun field(name: String) = vault[name] as? String ?: throw PairFailure(PairFailureCode.BadParams)
        val pin = controller.pairRecoverGuardian(
          chain, field("safe"), field("delay"), field("canceller"), field("owner"), cooldown.toUInt(), snapshotOf(snapshot),
        )
        pin?.let { mapOf("status" to "pinned", "vault" to vaultMap(it)) } ?: mapOf("status" to "declined")
      }
    }

    // Drops a pin after the dialog and, while this phone is still the vault's guardian, the PIN.
    AsyncFunction("pairForget") Coroutine { chainId: String, safe: String ->
      pairOutcome {
        val forgotten = controller.pairForget(releaseChain(chainId), safe)
        mapOf("status" to if (forgotten) "forgotten" else "declined")
      }
    }

    // The creation failed or the chain holds something else: the plan salt and the unchecked pin are dropped.
    AsyncFunction("pairAbandon") { pairOutcome { controller.pairAbandon(); mapOf("status" to "ok") } }

    AsyncFunction("openStore") { controller.openStore() }

    AsyncFunction("sealStore") { token: String, document: String -> controller.sealStore(token, document) }

    AsyncFunction("sign") Coroutine { request: Map<String, Any?>, verdicts: List<Map<String, Any?>>, context: Map<String, Any?> ->
      val input = try {
        SignInputParser.parse(request, verdicts, context)
      } catch (invalid: InvalidSignInput) {
        return@Coroutine mapOf("status" to "error")
      }
      when (val outcome = controller.sign(input)) {
        is SignOutcome.Signed -> {
          val signed = mapOf("status" to "signed", "signature" to Encoding.toHex(outcome.signature))
          outcome.replacement?.let { signed + ("replacement" to it.toWire()) } ?: signed
        }
        SignOutcome.Rejected -> mapOf("status" to "rejected")
        is SignOutcome.Blocked -> mapOf("status" to "blocked", "reasons" to outcome.reasons)
        SignOutcome.Stale -> mapOf("status" to "stale")
        SignOutcome.Failed -> mapOf("status" to "error")
      }
    }

    AsyncFunction("installFlagsLoad") { controller.installFlagsLoad() }

    AsyncFunction("installFlagsSave") { text: String -> controller.installFlagsSave(text) }

    AsyncFunction("wakeMatches") { pages: List<Map<String, Any?>> -> controller.wakeMatches(pages) }

    AsyncFunction("updateFilter") { entries: List<Map<String, Any?>> -> controller.updateFilter(entries) }

    AsyncFunction("decoyAddress") { index: Int -> controller.decoyAddress(index) }

    AsyncFunction("setSecondPassword") Coroutine { -> controller.setSecondPassword() }

    AsyncFunction("removeSecondPassword") Coroutine { -> controller.removeSecondPassword() }

    AsyncFunction("sealBackup") Coroutine { ->
      when (val outcome = controller.sealBackup()) {
        BackupSealOutcome.Sealed -> mapOf("status" to "sealed")
        BackupSealOutcome.Cancelled -> mapOf("status" to "cancelled")
        is BackupSealOutcome.Failed -> mapOf("status" to "failed", "reason" to outcome.reason)
      }
    }

    AsyncFunction("exportBackup") Coroutine { -> controller.exportBackup() }

    AsyncFunction("restoreBackup") Coroutine { mode: String ->
      val installMode = InstallMode.entries.firstOrNull { it.wire == mode } ?: return@Coroutine mapOf("status" to "failed", "reason" to "internal")
      when (val outcome = controller.restoreBackup(installMode)) {
        RestoreOutcome.Restored -> mapOf("status" to "restored")
        RestoreOutcome.Cancelled -> mapOf("status" to "cancelled")
        is RestoreOutcome.Failed -> mapOf("status" to "failed", "reason" to outcome.reason)
      }
    }

    AsyncFunction("erase") Coroutine { auth: String ->
      if (controller.erase(authWithPassword = auth == "password")) "erased" else "cancelled"
    }

    View(SecretFieldView::class) {
      Events("onState", "onResult")

      // Anything that is not a known key leaves the field unbuilt, so nothing JavaScript sends
      // becomes text on screen.
      Prop("purpose") { view: SecretFieldView, value: String ->
        view.purpose = SecretPurpose.fromWire(value)
      }

      Prop("submitLabel") { view: SecretFieldView, value: String ->
        view.submitLabel = SubmitLabel.fromWire(value)
      }

      OnViewDidUpdateProps { view: SecretFieldView ->
        view.host = controller
        view.build()
      }

      OnViewDestroys { view: SecretFieldView -> view.destroy() }
    }
  }

  // The screen going off locks the wallet, marked prompt or not.
  private fun watchScreenOff() {
    val context = appContext.reactContext ?: return
    val receiver = object : BroadcastReceiver() {
      override fun onReceive(context: Context?, intent: Intent?) {
        if (intent?.action != Intent.ACTION_SCREEN_OFF) return
        controller.onDeviceLocked()
        sendEvent("onDeviceLock", emptyMap<String, Any>())
      }
    }
    ContextCompat.registerReceiver(context, receiver, IntentFilter(Intent.ACTION_SCREEN_OFF), ContextCompat.RECEIVER_NOT_EXPORTED)
    screenOff = receiver
  }

  private companion object {
    const val PLAN_SALT_BYTES = 32
    const val MAX_DECIMAL_CHARS = 20

    /** `vault_read_calls` asks for 16 reads; a list past this is not one of them. */
    const val MAX_SNAPSHOT_READS = 16
    const val MAX_SNAPSHOT_READ_BYTES = 32 * 1024
    const val RELEASE_SIGNATURE_BYTES = 65
  }

  private inline fun pairOutcome(block: () -> Map<String, Any?>): Map<String, Any?> =
    try {
      block()
    } catch (failure: PairFailure) {
      mapOf("status" to "failed", "reason" to failure.code.wire)
    } catch (failure: KeyFailure) {
      mapOf("status" to "failed", "reason" to if (failure.code == KeyFailureCode.Locked) "locked" else "internal")
    }

  // ASCII digits only: the platform's own digit test also takes digits of other scripts, which iOS refuses.
  private fun releaseChain(chainId: String): ULong =
    chainId.takeIf { it.length <= MAX_DECIMAL_CHARS && it.all { char -> char in '0'..'9' } }?.toULongOrNull() ?: throw PairFailure(PairFailureCode.BadParams)

  private fun releaseTx(raw: Map<String, Any?>): VaultRequest.Safe =
    try {
      SignInputParser.parseSafe(raw)
    } catch (invalid: InvalidSignInput) {
      throw PairFailure(PairFailureCode.BadParams)
    }

  private fun releaseSignature(hex: String): ByteArray =
    Encoding.hex(hex.removePrefix("0x"))?.takeIf { it.size == RELEASE_SIGNATURE_BYTES } ?: throw PairFailure(PairFailureCode.BadParams)

  private fun safeTxMap(tx: VaultRequest.Safe) = mapOf(
    "safe" to tx.safe,
    "to" to tx.to,
    "value" to tx.value,
    "data" to Encoding.toHex(tx.data),
    "operation" to if (tx.operation == SafeOperationData.Call) "call" else "delegate_call",
    "nonce" to tx.nonce,
  )

  private fun pairingSettings(raw: Map<String, Any?>): PairingSettings {
    val chain = (raw["chainId"] as? String)?.let(::releaseChain) ?: throw PairFailure(PairFailureCode.BadParams)
    val cooldown = (raw["cooldownSecs"] as? Number)?.toInt()?.takeIf { it > 0 } ?: throw PairFailure(PairFailureCode.BadParams)
    val expiration = (raw["expirationSecs"] as? Number)?.toInt()?.takeIf { it > 0 } ?: throw PairFailure(PairFailureCode.BadParams)
    return PairingSettings(chain, cooldown.toUInt(), expiration.toUInt())
  }

  private fun peerMap(peer: PairedPeer) = mapOf(
    "role" to peer.role.wire,
    "own" to peer.own,
    "peer" to peer.peer,
    "peerLabel" to peer.peerLabel,
    "chainId" to peer.chainId.toString(),
    "cooldownSecs" to peer.cooldownSecs.toInt(),
    "expirationSecs" to peer.expirationSecs.toInt(),
    "createdAt" to peer.createdAt.toString(),
  )

  private fun vaultMap(pin: VaultPin) = mapOf(
    "chainId" to pin.chainId.toString(),
    "safe" to pin.safe,
    "delay" to pin.delay,
    "canceller" to pin.canceller,
    "guardian" to pin.guardian,
    "owner" to pin.owner,
  )

  /** The reads as bytes. A list that is long, has an odd or non-hex entry, or is too big is not a snapshot. */
  private fun snapshotOf(entries: List<String>): List<ByteArray> {
    if (entries.size > MAX_SNAPSHOT_READS) throw PairFailure(PairFailureCode.BadParams)
    return entries.map { entry ->
      entry.removePrefix("0x").takeIf { it.length <= MAX_SNAPSHOT_READ_BYTES * 2 }?.let(Encoding::hex) ?: throw PairFailure(PairFailureCode.BadParams)
    }
  }

  private fun pairedMap(record: PairedRecord) = mapOf(
    "peer" to record.peer?.let(::peerMap),
    "successor" to record.successor?.let(::peerMap),
    "vaults" to record.vaults.map(::vaultMap),
  )

  // API 33 can leave a window out of the recents snapshot. Below it, the screens that show
  // something private set the secure flag themselves, which blanks recents for them.
  private fun coverRecents(activity: Activity) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) activity.setRecentsScreenshotEnabled(false)
  }
}
