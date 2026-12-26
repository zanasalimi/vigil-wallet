package app.vigil.signer

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import androidx.core.content.ContextCompat
import app.vigil.signer.core.InvalidSignInput
import app.vigil.signer.core.KeyFailure
import app.vigil.signer.core.KeyFailureCode
import app.vigil.signer.core.PairFailure
import app.vigil.signer.core.PairFailureCode
import app.vigil.signer.core.BookPairing
import app.vigil.signer.core.BookView
import app.vigil.signer.core.DelayReadsData
import app.vigil.signer.core.GuardianKeyRef
import app.vigil.signer.core.PairKeyRef
import app.vigil.signer.core.PairingSettings
import app.vigil.signer.core.PinStatus
import app.vigil.signer.core.VaultKey
import app.vigil.signer.core.SafeOperationData
import app.vigil.signer.core.VaultRequest
import app.vigil.signer.core.VaultPin
import app.vigil.signer.core.WalletFailure
import app.vigil.signer.core.WalletFailureCode
import app.vigil.signer.core.WalletWire
import app.vigil.signer.core.wire
import app.vigil.signer.core.SignInputParser
import app.vigil.signer.flow.SafDocuments
import app.vigil.signer.logic.Encoding
import app.vigil.signer.logic.Placeholder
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
    Events("onDeviceLock", "onWalletsChanged")

    OnCreate {
      installTrustAnchor(TrustAnchor.Bundled)
      controller.discardIncompleteProvisioning()
      controller.onWalletsChanged = { dropped -> sendEvent("onWalletsChanged", WalletWire.dropped(dropped)) }
      watchScreenOff()
    }

    OnDestroy {
      screenOff?.let { receiver -> runCatching { appContext.reactContext?.unregisterReceiver(receiver) } }
      screenOff = null
    }

    // Keep the app switcher from showing a snapshot of any screen, locked or not.
    OnActivityEntersForeground {
      appContext.currentActivity?.let(PrivacyCover::onForeground)
      controller.onForeground()
    }

    OnActivityEntersBackground {
      appContext.currentActivity?.let(PrivacyCover::onBackground)
      controller.onBackground()
    }

    // The windows and prompts a flow waits on belong to the activity that showed them. When it is
    // destroyed, for example by a locale change, none of them can answer, so the flows end instead
    // of holding the one-flow lock against the password field of the activity that replaces it.
    OnActivityDestroys {
      controller.abortOpenScreens()
    }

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

    Function("biometricKind") { controller.biometricKind() }

    Function("biometricsChanged") { controller.biometricsChanged() }

    Function("biometricsOffByChange") { controller.biometricsOffByChange() }

    Function("triesLeft") { controller.triesLeft() }

    AsyncFunction("deviceFactsLoad") { controller.deviceFactsLoad() }

    AsyncFunction("deviceFactsSave") { signalSet: Int -> controller.deviceFactsSave(signalSet) }

    AsyncFunction("generateSeed") { wordCount: Int -> controller.generateSeed(wordCount) }

    AsyncFunction("revealSeed") Coroutine { handle: String -> controller.revealSeed(handle) }

    AsyncFunction("checkSeed") Coroutine { handle: String -> controller.checkSeed(handle) }

    AsyncFunction("importPhrase") Coroutine { ->
      when (val outcome = controller.importPhrase()) {
        is PhraseImport.Imported -> mapOf("status" to "imported", "handle" to outcome.handle)
        PhraseImport.Invalid -> mapOf("status" to "invalid")
        PhraseImport.Cancelled -> mapOf("status" to "cancelled")
      }
    }

    AsyncFunction("discardSeed") { handle: String -> controller.discardSeed(handle) }

    AsyncFunction("provision") Coroutine { handle: String ->
      when (val outcome = controller.provision(handle)) {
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

    // Screens that show balances, addresses, words, codes or a request to approve. Recordings and
    // screenshots are blocked while one is open, which also blanks recents below Android 13.
    Function("setScreenSecure") { secure: Boolean ->
      appContext.currentActivity?.let { ScreenSecurity.setScreen(it, secure) }
    }

    // Called just before the app opens a system prompt of its own (permission, picker, share
    // sheet), so the trip to the background it causes starts no auto-lock.
    Function("markOwnPrompt") { controller.markOwnPrompt() }

    Function("ownPromptAgeMs") { controller.ownPromptAgeMs()?.toDouble() }

    // The book: what this persona is paired with and which vaults it pins. Public data only.
    AsyncFunction("pairings") { pairOutcome { mapOf("status" to "ok", "book" to bookMap(controller.pairings(), controller::walletOfAccount)) } }

    AsyncFunction("bookHealth") { pairOutcome { mapOf("status" to controller.bookHealth()) } }

    AsyncFunction("reservedAccounts") { controller.reservedAccounts() }

    // Wallets. JavaScript sees ids, names, addresses and kinds; the list itself and every key stay in native code.
    AsyncFunction("wallets") { -> WalletWire.result(controller.walletsView()) }

    AsyncFunction("checkWalletName") { name: String, renaming: Double? ->
      walletOutcome {
        val id = renaming?.let { walletIdOf(it) }
        mapOf("status" to "ok", "name" to controller.checkWalletName(name, id))
      }
    }

    AsyncFunction("addWallet") Coroutine { name: String ->
      walletOutcome { mapOf("status" to "added", "wallet" to WalletWire.wallet(controller.addWallet(name))) }
    }

    AsyncFunction("addWatchWallet") Coroutine { address: String, name: String ->
      walletOutcome { mapOf("status" to "added", "wallet" to WalletWire.wallet(controller.addWatchWallet(address, name))) }
    }

    AsyncFunction("renameWallet") Coroutine { id: Double, name: String ->
      walletOutcome {
        controller.renameWallet(walletIdOf(id), name)
        mapOf("status" to "renamed")
      }
    }

    AsyncFunction("removeWallet") Coroutine { id: Double, pending: Boolean ->
      WalletWire.removalStatus { controller.removeWallet(walletIdOf(id), pending) }
    }

    AsyncFunction("walletAddressesForRefresh") {
      try {
        controller.walletAddressesForRefresh()
      } catch (failure: WalletFailure) {
        emptyList()
      }
    }

    AsyncFunction("walletDiscoveryAddresses") {
      try {
        controller.walletDiscoveryAddresses()
      } catch (failure: WalletFailure) {
        null
      }
    }

    AsyncFunction("discoverWallets") Coroutine { addresses: List<String>, activity: List<Boolean> ->
      walletOutcome {
        mapOf("status" to "done", "added" to controller.discoverWallets(addresses, activity).map(WalletWire::wallet))
      }
    }

    // The key is typed or pasted into a native window and held here until the name arrives. The handle is all JavaScript gets.
    AsyncFunction("importKeyBegin") Coroutine { ->
      when (val outcome = controller.importKeyBegin()) {
        is SignerController.ImportBegin.Ready -> mapOf("status" to "ready", "handle" to outcome.handle, "address" to outcome.address)
        is SignerController.ImportBegin.Refused -> mapOf("status" to outcome.status)
      }
    }

    AsyncFunction("importKeyCommit") Coroutine { handle: String, name: String ->
      walletOutcome {
        val row = controller.importKeyCommit(handle, name)
        if (row == null) mapOf("status" to "expired") else mapOf("status" to "added", "wallet" to WalletWire.wallet(row))
      }
    }

    AsyncFunction("importKeyDiscard") { handle: String -> controller.importKeyDiscard(handle) }

    Function("vaultLimits") {
      val (owned, guarded) = controller.vaultLimits()
      mapOf("owned" to owned, "guarded" to guarded)
    }

    AsyncFunction("bookSlotPlan") { chainId: String ->
      pairOutcome {
        val plan = controller.slotPlan(releaseChain(chainId))
        mapOf(
          "status" to "ok",
          "slots" to plan.slots.map { mapOf("chainId" to it.chainId.toString(), "safe" to it.safe, "delay" to it.delay, "real" to it.real) },
          "reserves" to plan.reserves,
        )
      }
    }

    AsyncFunction("guardianKeyAddresses") { controller.guardianKeyAddresses() }

    // Only this phone's label, the account and the terms come from the app; the core checks each.
    AsyncFunction("pairBeginMain") { label: String, walletId: Double, settings: Map<String, Any?>, ownerName: String ->
      pairOutcome {
        val wallet = parsed { SignInputParser.walletId(walletId) }
        controller.pairBeginMain(wallet, label, ownerName, pairingSettings(settings))
        mapOf("status" to "ok")
      }
    }

    // [usedOnChain] says which of the 64 guardian keys already have a nonce or a balance, so a fresh key is picked.
    AsyncFunction("pairBeginGuardian") Coroutine { label: String, usedOnChain: List<Boolean> ->
      pairOutcome {
        if (usedOnChain.size != GUARDIAN_KEYS) throw PairFailure(PairFailureCode.BadParams)
        mapOf("status" to if (controller.pairBeginGuardian(label, usedOnChain)) "ok" else "cancelled")
      }
    }

    AsyncFunction("pairBeginReplacement") { chainId: String, safe: String, label: String ->
      pairOutcome {
        controller.pairBeginReplacement(VaultKey(releaseChain(chainId), safe), label)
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
        controller.pairCompare()?.let { mapOf("status" to "paired", "pairingId" to Encoding.toHex(it)) } ?: mapOf("status" to "discarded")
      }
    }

    // Only the salt comes from the app; owner, guardian, network and delay come from the stored pairing.
    AsyncFunction("pairPlan") { pairingId: String, salt: String ->
      pairOutcome {
        val bytes = Encoding.hex(salt.removePrefix("0x"))?.takeIf { it.size == PLAN_SALT_BYTES } ?: throw PairFailure(PairFailureCode.BadParams)
        mapOf("status" to "ok", "parts" to controller.pairPlan(pairingIdOf(pairingId), bytes))
      }
    }

    AsyncFunction("pairJoin") { pairingId: String, parts: List<String> ->
      pairOutcome { mapOf("status" to "joined", "vault" to vaultMap(controller.pairJoin(pairingIdOf(pairingId), parts))) }
    }

    // A vault handed over by its owner after a replacement. The reads must show it with this phone as guardian.
    AsyncFunction("pairJoinMoved") { pairingId: String, parts: List<String>, snapshot: List<String> ->
      pairOutcome {
        mapOf("status" to "joined", "vault" to vaultMap(controller.pairJoinMoved(pairingIdOf(pairingId), parts, snapshotOf(snapshot))))
      }
    }

    // The vault comes from the stored pin; the app only says which one.
    AsyncFunction("pairMove") { chainId: String, safe: String ->
      pairOutcome { mapOf("status" to "ok", "parts" to controller.pairMove(VaultKey(releaseChain(chainId), safe))) }
    }

    AsyncFunction("pairVaultCode") { chainId: String, safe: String ->
      pairOutcome { mapOf("status" to "ok", "parts" to controller.pairVaultCode(VaultKey(releaseChain(chainId), safe))) }
    }

    AsyncFunction("pairCancel") { controller.pairCancel() }

    // A transaction both keys sign. Each step is checked against the book, so the fields below are only what the
    // frames are built from, never who or what to trust.
    AsyncFunction("pairRelease") { chainId: String, tx: Map<String, Any?>, ownerSignature: String ->
      pairOutcome {
        val parts = controller.pairRelease(releaseChain(chainId), releaseTx(tx), releaseSignature(ownerSignature))
        mapOf("status" to "ok", "parts" to parts)
      }
    }

    AsyncFunction("pairReleaseAccept") { chainId: String, tx: Map<String, Any?>, parts: List<String> ->
      pairOutcome {
        val signature = controller.pairReleaseAccept(releaseChain(chainId), releaseTx(tx), parts)
        mapOf("status" to "accepted", "signature" to Encoding.toHex(signature))
      }
    }

    // The ticket the core issues for a request stays native; the app sees what the request asks for.
    AsyncFunction("pairReleaseRead") { parts: List<String> ->
      pairOutcome {
        val ticket = controller.pairReleaseRead(parts)
        val request = ticket.request
        mapOf(
          "status" to "read",
          "chainId" to request.chainId.toString(),
          "safeTx" to safeTxMap(request.tx),
          "hash" to Encoding.toHex(request.hash),
          "expiresAt" to ticket.expiresAt.toString(),
        )
      }
    }

    // Signs the request read last after the signing sheet, and returns the frame that carries the signature back.
    AsyncFunction("pairReleaseApprove") Coroutine { chainId: String, safe: String, replacement: Map<String, Any?>? ->
      pairOutcome {
        val replace = replacement?.let {
          try {
            (SignInputParser.parseReplace(it) as? VaultRequest.ReplaceGuardian) ?: throw PairFailure(PairFailureCode.BadParams)
          } catch (invalid: InvalidSignInput) {
            throw PairFailure(PairFailureCode.BadParams)
          }
        }
        guardianMap(controller.pairReleaseApprove(VaultKey(releaseChain(chainId), safe), replace))
      }
    }

    AsyncFunction("guardianCancelReads") { chainId: String, safe: String ->
      pairOutcome {
        val reads = controller.guardianCancelReads(VaultKey(releaseChain(chainId), safe))
        mapOf("status" to "ok", "reads" to reads.map { mapOf("to" to it.to, "data" to Encoding.toHex(it.data)) })
      }
    }

    // The core checks the nonce against the Delay's own counters in the reads and builds the call from the pin.
    AsyncFunction("guardianCancel") Coroutine { chainId: String, safe: String, newTxNonce: String, delayReads: List<String>, fee: Map<String, Any?> ->
      pairOutcome {
        val reads = snapshotOf(delayReads).takeIf { it.size == DELAY_READS } ?: throw PairFailure(PairFailureCode.BadParams)
        val outcome = controller.guardianCancel(
          VaultKey(releaseChain(chainId), safe), parsed { SignInputParser.amountOf(newTxNonce, "newTxNonce") },
          DelayReadsData(reads[0], reads[1]), parsed { SignInputParser.parseFee(fee) },
        )
        guardianMap(outcome)
      }
    }

    AsyncFunction("guardianSweep") Coroutine { chainId: String, safe: String, toWalletId: Double, balance: String, fee: Map<String, Any?> ->
      pairOutcome {
        val wallet = parsed { SignInputParser.walletId(toWalletId) }
        val outcome = controller.guardianSweep(
          VaultKey(releaseChain(chainId), safe), wallet,
          parsed { SignInputParser.amountOf(balance, "balance") }, parsed { SignInputParser.parseFee(fee) },
        )
        guardianMap(outcome)
      }
    }

    // The app's reads of the vault, as raw bytes: the core decides whether they show the vault as pinned.
    AsyncFunction("pairVerified") { chainId: String, safe: String, snapshot: List<String> ->
      pairOutcome {
        controller.pairVerified(VaultKey(releaseChain(chainId), safe), snapshotOf(snapshot))
        mapOf("status" to "ok")
      }
    }

    // The staged replacement takes over only if the core agrees the reads show it.
    AsyncFunction("pairReplaced") { chainId: String, safe: String, snapshot: List<String> ->
      pairOutcome {
        controller.pairReplaced(VaultKey(releaseChain(chainId), safe), snapshotOf(snapshot))
        mapOf("status" to "ok")
      }
    }

    // A vault found again from the seed or the guardian words. The key is the one the core derives, never the app's,
    // and the user vouches for the other key in a native window unless the book already does.
    AsyncFunction("pairRecover") Coroutine { vault: Map<String, Any?>, snapshot: List<String> ->
      pairOutcome {
        val recovered = parsed { SignInputParser.parseRecovered(vault) }
        mapOf("status" to if (controller.pairRecover(recovered, snapshotOf(snapshot))) "pinned" else "declined")
      }
    }

    // Drops a pin after the dialog and, while this phone is still the vault's guardian, the password.
    AsyncFunction("pairForget") Coroutine { chainId: String, safe: String ->
      pairOutcome {
        val forgotten = controller.pairForget(VaultKey(releaseChain(chainId), safe))
        mapOf("status" to if (forgotten) "forgotten" else "declined")
      }
    }

    // The creation failed or the chain holds something else: the plan salt and the unchecked pin are dropped.
    AsyncFunction("pairAbandon") Coroutine { -> pairOutcome { controller.pairAbandon(); mapOf("status" to "ok") } }

    AsyncFunction("guardianWordsChecked") { controller.guardianWordsChecked() }

    // The words are shown and checked in native windows; JavaScript gets the outcome only.
    AsyncFunction("showGuardianWords") Coroutine { -> controller.showGuardianWords() }

    AsyncFunction("checkGuardianWords") Coroutine { -> controller.checkGuardianWords() }

    AsyncFunction("restoreGuardianWords") Coroutine { -> controller.restoreGuardianWords() }

    AsyncFunction("openStore") { controller.openStore() }

    AsyncFunction("sealStore") Coroutine { token: String, document: String -> controller.sealStore(token, document) }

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

    AsyncFunction("restoreBackup") Coroutine { ->
      when (val outcome = controller.restoreBackup()) {
        RestoreOutcome.Restored -> mapOf("status" to "restored")
        RestoreOutcome.Cancelled -> mapOf("status" to "cancelled")
        is RestoreOutcome.Failed -> mapOf("status" to "failed", "reason" to outcome.reason)
      }
    }

    AsyncFunction("erase") Coroutine { auth: String ->
      controller.erase(auth)
    }

    View(SecretFieldView::class) {
      Events("onState", "onResult", "onSubmitting")

      // Anything that is not a known key leaves the field unbuilt, so nothing JavaScript sends
      // becomes text on screen.
      Prop("purpose") { view: SecretFieldView, value: String ->
        view.purpose = SecretPurpose.fromWire(value)
      }

      Prop("submitLabel") { view: SecretFieldView, value: String ->
        view.submitLabel = SubmitLabel.fromWire(value)
      }

      Prop("repeat") { view: SecretFieldView, value: Boolean ->
        view.repeat = value
      }

      Prop("different") { view: SecretFieldView, value: Boolean ->
        view.different = value
      }

      // Anything but a known key reads as the default words.
      Prop("placeholder") { view: SecretFieldView, value: String ->
        view.placeholder = Placeholder.fromWire(value) ?: Placeholder.New
      }

      Prop("submitSignal") { view: SecretFieldView, value: Int ->
        view.submitSignal = value
      }

      OnViewDidUpdateProps { view: SecretFieldView ->
        view.host = controller
        view.build()
      }

      OnViewDestroys { view: SecretFieldView -> view.destroy() }
    }

    // No props: the field takes nothing from a script, and its event carries only how many words there are.
    View(PhraseFieldView::class) {
      Events("onState")

      OnViewDidUpdateProps { view: PhraseFieldView ->
        view.host = controller
        view.build()
      }

      OnViewDestroys { view: PhraseFieldView -> view.destroy() }
    }

    // No events and one prop, the mood's key: what the eyes follow is not something a script sees.
    View(GuardianEyesView::class) {
      Prop("mood") { view: GuardianEyesView, value: String ->
        view.showMood(value)
      }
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
    const val PAIRING_ID_BYTES = 32
    const val GUARDIAN_KEYS = 64
    const val DELAY_READS = 2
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

  private fun vaultMap(pin: VaultPin) = mapOf(
    "chainId" to pin.chainId.toString(),
    "safe" to pin.safe,
    "delay" to pin.delay,
    "canceller" to pin.canceller,
    "guardian" to pin.guardian,
    "owner" to pin.owner,
  )

  /** [walletOf] names the wallet behind an owner account, so the app can sign for the vault without account indexes. */
  private fun pairingMap(pairing: BookPairing, walletOf: (UInt) -> UInt?) = mapOf(
    "id" to Encoding.toHex(pairing.id),
    "role" to pairing.role.wire,
    "key" to when (val key = pairing.key) {
      is PairKeyRef.Account -> mapOf("kind" to "account", "index" to key.index.toInt(), "walletId" to walletOf(key.index)?.toLong())
      is PairKeyRef.Guardian -> mapOf(
        "kind" to "guardian",
        "address" to key.address,
        "index" to (key.key as? GuardianKeyRef.Tree)?.index,
      )
    },
    "own" to pairing.own,
    "peer" to pairing.peer,
    "peerLabel" to pairing.peerLabel,
    "ownerName" to pairing.ownerName,
    "chainId" to pairing.settings.chainId.toString(),
    "cooldownSecs" to pairing.settings.cooldownSecs.toInt(),
    "expirationSecs" to pairing.settings.expirationSecs.toInt(),
    "createdAt" to pairing.createdAt.toString(),
    "restored" to pairing.restored,
  )

  private fun bookMap(view: BookView, walletOf: (UInt) -> UInt?) = mapOf(
    "pairings" to view.pairings.map { pairingMap(it, walletOf) },
    "vaults" to view.vaults.map { vault ->
      mapOf(
        "pairingId" to Encoding.toHex(vault.pairing),
        "role" to vault.role.wire,
        "state" to when (val state = vault.state) {
          PinStatus.Provisional -> mapOf("kind" to "provisional")
          PinStatus.Checked -> mapOf("kind" to "checked")
          is PinStatus.Inactive -> mapOf("kind" to "inactive", "successor" to state.successor)
        },
        "vault" to vaultMap(vault.pin),
        "legacyKey" to vault.legacyKey,
      )
    },
    "successors" to view.successors.map { mapOf("chainId" to it.vault.chainId.toString(), "safe" to it.vault.safe, "pairing" to pairingMap(it.pairing, walletOf)) },
  )

  private fun guardianMap(outcome: GuardianOutcome): Map<String, Any?> =
    when (outcome) {
      is GuardianOutcome.Signed -> mapOf("status" to "signed", "signedTx" to Encoding.toHex(outcome.signature))
      is GuardianOutcome.Answered -> mapOf("status" to "approved", "parts" to outcome.parts)
      GuardianOutcome.Rejected -> mapOf("status" to "rejected")
      is GuardianOutcome.Blocked -> mapOf("status" to "blocked", "reasons" to outcome.reasons)
      GuardianOutcome.Stale -> mapOf("status" to "stale")
      GuardianOutcome.Failed -> mapOf("status" to "failed", "reason" to "internal")
    }

  private fun pairingIdOf(hex: String): ByteArray =
    Encoding.hex(hex.removePrefix("0x"))?.takeIf { it.size == PAIRING_ID_BYTES } ?: throw PairFailure(PairFailureCode.BadParams)

  /** A wallet call's refusals as statuses. A failure with no sentence of its own is `failed`. */
  private inline fun walletOutcome(block: () -> Map<String, Any?>): Map<String, Any?> =
    try {
      block()
    } catch (failure: WalletFailure) {
      mapOf("status" to WalletWire.status(failure.code))
    } catch (invalid: InvalidSignInput) {
      mapOf("status" to "unknown")
    } catch (failure: KeyFailure) {
      mapOf("status" to if (failure.code == KeyFailureCode.Locked) "locked" else "failed")
    } catch (failure: java.security.GeneralSecurityException) {
      mapOf("status" to "failed")
    }

  private fun walletIdOf(value: Double): UInt = SignInputParser.walletId(value)

  private inline fun <T> parsed(block: () -> T): T =
    try {
      block()
    } catch (invalid: InvalidSignInput) {
      throw PairFailure(PairFailureCode.BadParams)
    }

  /** The reads as bytes. A list that is long, has an odd or non-hex entry, or is too big is not a snapshot. */
  private fun snapshotOf(entries: List<String>): List<ByteArray> {
    if (entries.size > MAX_SNAPSHOT_READS) throw PairFailure(PairFailureCode.BadParams)
    return entries.map { entry ->
      entry.removePrefix("0x").takeIf { it.length <= MAX_SNAPSHOT_READ_BYTES * 2 }?.let(Encoding::hex) ?: throw PairFailure(PairFailureCode.BadParams)
    }
  }
}
