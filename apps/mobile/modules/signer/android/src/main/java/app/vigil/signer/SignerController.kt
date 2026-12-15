package app.vigil.signer

import android.app.Activity
import android.content.Context
import android.content.pm.PackageManager
import app.vigil.signer.core.BackupFailure
import app.vigil.signer.core.BackupFailureCode
import app.vigil.signer.core.Confirmation
import app.vigil.signer.core.CoreBackup
import app.vigil.signer.core.CoreSeed
import app.vigil.signer.core.CoreSession
import app.vigil.signer.core.FilterEntry
import app.vigil.signer.core.GuardianReplacement
import app.vigil.signer.core.HardwareFailure
import app.vigil.signer.core.InstallMode
import app.vigil.signer.core.KeyCore
import app.vigil.signer.core.KeyFailure
import app.vigil.signer.core.KdfParams
import app.vigil.signer.core.KeyFailureCode
import app.vigil.signer.core.PairFailure
import app.vigil.signer.core.PairFailureCode
import app.vigil.signer.core.PairedPeer
import app.vigil.signer.core.PairedRecord
import app.vigil.signer.core.PairedRecordUnreadable
import app.vigil.signer.core.UnreadableDocument
import app.vigil.signer.core.PairedRole
import app.vigil.signer.core.PairedStore
import app.vigil.signer.core.PairingFlow
import app.vigil.signer.core.PairingSettings
import app.vigil.signer.core.VaultGuardian
import app.vigil.signer.core.PairingRules
import app.vigil.signer.core.Provisioned
import app.vigil.signer.core.ReleaseFlow
import app.vigil.signer.core.ReleasedRequest
import app.vigil.signer.core.SignFailure
import app.vigil.signer.core.SignFailureCode
import app.vigil.signer.core.SignInput
import app.vigil.signer.core.SlotLetter
import app.vigil.signer.core.UnlockFailure
import app.vigil.signer.core.UnlockFailureCode
import app.vigil.signer.core.VaultPin
import app.vigil.signer.core.VaultRequest
import app.vigil.signer.core.WordCount
import app.vigil.signer.flow.Documents
import app.vigil.signer.flow.InstallAlerts
import app.vigil.signer.flow.Picked
import app.vigil.signer.flow.Saved
import app.vigil.signer.flow.WalletFlows
import app.vigil.signer.hardware.BioBlob
import app.vigil.signer.hardware.DeviceBootClock
import app.vigil.signer.hardware.DeviceIntegrityCheck
import app.vigil.signer.hardware.FileBlobs
import app.vigil.signer.hardware.HardwareLevel
import app.vigil.signer.hardware.KeystoreKeys
import app.vigil.signer.hardware.PromptResult
import app.vigil.signer.hardware.Prompts
import app.vigil.signer.hardware.SealedAttemptStore
import app.vigil.signer.hardware.Vault
import app.vigil.signer.logic.AttemptCounter
import app.vigil.signer.logic.AttemptGate
import app.vigil.signer.logic.DeviceIntegrity
import app.vigil.signer.logic.IntegrityCache
import app.vigil.signer.logic.Encoding
import app.vigil.signer.logic.OutcomeKind
import app.vigil.signer.logic.LockedOutException
import app.vigil.signer.logic.ConfirmResult
import app.vigil.signer.logic.OwnPromptMarker
import app.vigil.signer.logic.SecretOutcome
import app.vigil.signer.logic.SecretPurpose
import app.vigil.signer.logic.SecretStage
import app.vigil.signer.logic.StageKind
import app.vigil.signer.logic.SubmitLabel
import app.vigil.signer.logic.withWiped
import app.vigil.signer.logic.SeedWords
import app.vigil.signer.logic.WordCheckFactory
import app.vigil.signer.logic.wipe
import app.vigil.signer.ui.ConfirmationSheet
import app.vigil.signer.ui.Copy
import app.vigil.signer.ui.FieldState
import app.vigil.signer.ui.HoldEvent
import app.vigil.signer.ui.HoldWindow
import app.vigil.signer.ui.SecretEncoding
import app.vigil.signer.ui.SecretEvent
import app.vigil.signer.ui.SecretWindow
import app.vigil.signer.ui.SecretWindowSpec
import app.vigil.signer.ui.PickerEvent
import app.vigil.signer.ui.SeedCheck
import app.vigil.signer.ui.SeedEvent
import app.vigil.signer.ui.CompareEvent
import app.vigil.signer.ui.ConfirmGuardian
import app.vigil.signer.ui.GuardianWords
import app.vigil.signer.ui.GuardianEvent
import app.vigil.signer.ui.PairCompare
import app.vigil.signer.ui.SeedReveal
import app.vigil.signer.ui.SheetEvent
import app.vigil.signer.ui.WordPickerView
import app.vigil.signer.ui.toLookup
import android.os.SystemClock
import java.io.File
import java.security.GeneralSecurityException
import java.security.SecureRandom
import javax.crypto.Cipher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

sealed interface ProvisionOutcome {
  data class Provisioned(val presenceKeys: Boolean) : ProvisionOutcome

  data object Cancelled : ProvisionOutcome

  data class Failed(val reason: String) : ProvisionOutcome
}

sealed interface BackupSealOutcome {
  data object Sealed : BackupSealOutcome

  data object Cancelled : BackupSealOutcome

  data class Failed(val reason: String) : BackupSealOutcome
}

sealed interface RestoreOutcome {
  data object Restored : RestoreOutcome

  data object Cancelled : RestoreOutcome

  data class Failed(val reason: String) : RestoreOutcome
}

sealed interface SignOutcome {
  data class Signed(val signature: ByteArray, val replacement: GuardianReplacement? = null) : SignOutcome

  data object Rejected : SignOutcome

  data class Blocked(val reasons: List<String>) : SignOutcome

  data object Stale : SignOutcome

  data object Failed : SignOutcome
}

class SignerUnavailable : Exception("The key functions are not part of this build")

/**
 * Every flow that touches a key, a PIN or a recovery word. JavaScript starts a flow and gets an
 * outcome back; the screens, the buffers and the Rust session stay in here. One flow runs at a
 * time, and [lock] interrupts whichever is open.
 */
class SignerController(
  private val context: Context,
  private val currentActivity: () -> Activity?,
  private val keyCore: KeyCore?,
  private val documents: Documents,
  /** Marks the system prompts this controller opens, so they start no auto-lock. */
  private val marker: OwnPromptMarker = OwnPromptMarker { SystemClock.elapsedRealtime() },
) : SecretHost {
  private val keys = KeystoreKeys(context)
  private val files = FileBlobs(File(context.noBackupFilesDir, "vigil"))
  private val wrapper by lazy { keys.wrapper() }
  private val vault by lazy { Vault(files, wrapper) }
  private val counter by lazy { AttemptCounter(SealedAttemptStore(files, wrapper), DeviceBootClock(context)) }
  private val flows by lazy { WalletFlows(vault, counter) }
  private val seeds = HashMap<String, CoreSeed>()
  private val flow = Mutex()
  private val aborts = LinkedHashSet<() -> Unit>()
  private val hideHooks = LinkedHashSet<() -> Unit>()
  private val random = SecureRandom()
  private var session: CoreSession? = null
  private val stage = SecretStage()

  /** The open slot was opened with a secret that may no longer be set, such as an old PIN. */
  private var mustSetPassword = false

  private val core: KeyCore
    get() = keyCore ?: throw SignerUnavailable()
  private val words by lazy { core.bip39Words().toLookup() }

  val isUnlocked: Boolean
    get() = session != null

  val biometricsEnrolled: Boolean
    get() = runCatching { vault.flags().biometricEnrolled }.getOrDefault(false)

  fun walletExists(): Boolean = flows.walletExists()

  fun lockoutRemainingMs(): Long = flows.lockoutRemainingMs()

  /** A run killed before it finished leaves nothing behind: its keys and files are removed on start. */
  fun discardIncompleteProvisioning() {
    if (!keys.supported) return
    if (!runCatching { vault.isProvisioned() }.getOrDefault(false)) {
      keys.deleteAll()
      vault.erase()
    }
  }

  fun capabilities(): Map<String, Any> {
    val level = when {
      !keys.supported -> HardwareLevel.Software
      runCatching { vault.isProvisioned() }.getOrDefault(false) -> keys.hardwareLevel()
      context.packageManager.hasSystemFeature(PackageManager.FEATURE_STRONGBOX_KEYSTORE) -> HardwareLevel.StrongBox
      else -> HardwareLevel.TrustedEnvironment
    }
    val prompts = activity()?.let(::Prompts)
    val biometrics = when {
      prompts == null || !prompts.biometricsPresent -> "none"
      prompts.biometricsEnrolled -> "enrolled"
      else -> "available"
    }
    return mapOf("screenLock" to keys.hasScreenLock, "biometrics" to biometrics, "hardware" to level.wire)
  }

  /** A check that throws is reported as unknown; it must never read as clean. */
  fun deviceIntegrity(): Map<String, Any> =
    runCatching { DeviceIntegrityCheck(context).run() }.getOrDefault(DeviceIntegrity.Unknown).also(IntegrityCache::record).toWire()

  // Seeds ---------------------------------------------------------------------------------

  fun generateSeed(wordCount: Int): String {
    val count = if (wordCount == WordCount.TwentyFour.words) WordCount.TwentyFour else WordCount.Twelve
    return remember(core.generateSeed(count))
  }

  suspend fun revealSeed(handle: String): String = flow.withLock { revealSeedLocked(handle) }

  private suspend fun revealSeedLocked(handle: String): String {
    val seed = seeds[handle] ?: return "dismissed"
    val indices = SeedWords.unpack(seed.wordIndices())
    return try {
      val event = showReveal(indices, finishLabel = Copy.WROTE_DOWN, offerCheck = false)
      if (event == SeedEvent.Done) "done" else "dismissed"
    } finally {
      indices.fill(0)
    }
  }

  suspend fun checkSeed(handle: String): String = flow.withLock { checkSeedLocked(handle) }

  private suspend fun checkSeedLocked(handle: String): String {
    val seed = seeds[handle] ?: return "dismissed"
    val phrase = SeedWords.unpack(seed.wordIndices())
    return try {
      runSeedCheck(phrase)
    } finally {
      phrase.fill(0)
    }
  }

  private suspend fun runSeedCheck(phrase: IntArray): String {
    val check = WordCheckFactory.create(phrase, random)
    val screen = onMain { SeedCheck(requireActivity(), phrase, check, words).also { it.show() } }
    val unregister = register { screen.events.trySend(app.vigil.signer.ui.CheckEvent.Dismissed) }
    return try {
      when (screen.events.receive()) {
        app.vigil.signer.ui.CheckEvent.Passed -> "passed"
        app.vigil.signer.ui.CheckEvent.Failed -> "failed"
        app.vigil.signer.ui.CheckEvent.Dismissed -> "dismissed"
      }
    } finally {
      unregister()
      onMain { screen.dismiss() }
    }
  }

  /** Returns a handle for the imported phrase, or null if the user backed out. */
  suspend fun pickSeed(): String? = flow.withLock { pickSeedLocked() }

  private suspend fun pickSeedLocked(): String? {
    val picker = onMain { WordPickerView(requireActivity(), words).also { it.show() } }
    val unregister = register { picker.events.trySend(PickerEvent.Cancel) }
    try {
      while (true) {
        when (val event = picker.events.receive()) {
          PickerEvent.Cancel -> return null
          is PickerEvent.Submit -> {
            try {
              return remember(core.seedFromWordIndices(event.packed))
            } catch (failure: KeyFailure) {
              if (failure.code != KeyFailureCode.InvalidChecksum && failure.code != KeyFailureCode.InvalidWordCount) throw failure
              onMain { picker.showChecksumError() }
            } finally {
              event.packed.wipe()
            }
          }
        }
      }
    } finally {
      unregister()
      onMain { picker.dismiss() }
    }
  }

  fun discardSeed(handle: String) {
    seeds.remove(handle)?.close()
  }

  private fun remember(seed: CoreSeed): String {
    val handle = Encoding.toHex(ByteArray(HANDLE_BYTES).also(random::nextBytes))
    seeds[handle] = seed
    return handle
  }

  // Provisioning ---------------------------------------------------------------------------

  suspend fun provision(handle: String, mode: InstallMode): ProvisionOutcome = flow.withLock { provisionLocked(handle, mode) }

  private suspend fun provisionLocked(handle: String, mode: InstallMode): ProvisionOutcome {
    val seed = seeds[handle] ?: return ProvisionOutcome.Failed("internal")
    // Provisioning replaces the key slots. Over a live wallet it would destroy it, so the
    // authenticated erase has to come first.
    if (runCatching { vault.isProvisioned() }.getOrDefault(true)) return ProvisionOutcome.Failed("already_provisioned")
    if (!keys.supported) return ProvisionOutcome.Failed("hardware")
    val entered = newPassword() ?: return ProvisionOutcome.Cancelled
    // The seed stays open: onboarding shows and checks the words after the password is set, and
    // JavaScript drops it with discardSeed once it is done.
    return withWiped(entered) {
      installKeys(entered, backupFile = null) { params, presenceA, presenceB ->
        core.provision(seed, mode, entered, params, presenceA, presenceB, keys)
      }
    }
  }

  /** Creates the slot keys, lets [derive] build the sealed blobs, stores them and opens the session. */
  private suspend fun installKeys(
    password: ByteArray,
    backupFile: ByteArray?,
    derive: (KdfParams, ByteArray?, ByteArray?) -> Provisioned,
  ): ProvisionOutcome {
    return try {
      val params = withContext(Dispatchers.Default) { core.calibrateKdf() }
      val level = keys.createSlotKeys()
      if (level == HardwareLevel.Software && !keys.allowsSoftwareKeys) {
        cleanUpProvisioning()
        return ProvisionOutcome.Failed("hardware")
      }
      // A device with no screen lock gets no presence keys; every signature then takes the password.
      val presence = if (keys.hasScreenLock) {
        SlotLetter.entries.map { keys.createPresenceKey(it) }
      } else {
        null
      }
      val provisioned = withContext(Dispatchers.Default) { derive(params, presence?.get(0), presence?.get(1)) }
      vault.writeProvisioned(provisioned, ByteArray(BioBlob.SIZE).also(random::nextBytes), backupFile)
      vault.writeFlags(Vault.Flags())
      counter.initialize()
      session = openSession(password)
      mustSetPassword = false
      ProvisionOutcome.Provisioned(presenceKeys = presence != null)
    } catch (failure: KeyFailure) {
      cleanUpProvisioning()
      ProvisionOutcome.Failed(
        when (failure.code) {
          KeyFailureCode.InsufficientMemory -> "memory"
          KeyFailureCode.Hardware -> "hardware"
          else -> "internal"
        },
      )
    } catch (failure: UnlockFailure) {
      cleanUpProvisioning()
      ProvisionOutcome.Failed(if (failure.code == UnlockFailureCode.Hardware) "hardware" else "internal")
    } catch (failure: GeneralSecurityException) {
      cleanUpProvisioning()
      ProvisionOutcome.Failed("hardware")
    }
  }

  private fun cleanUpProvisioning() {
    keys.deleteAll()
    vault.erase()
  }

  // Unlock and lock ------------------------------------------------------------------------

  /**
   * The biometric unlock. The password is typed into the lock screen's own field and arrives in
   * [submitSecret]. While the password is required, or the attempts are locked out, this resolves
   * false without showing a prompt.
   */
  suspend fun unlock(): Boolean = flow.withLock { unlockLocked() }

  private suspend fun unlockLocked(): Boolean {
    if (session != null) return true
    if (!vault.flags().biometricEnrolled || passwordRequiredNow() || counter.gate() is AttemptGate.LockedOut) return false
    return tryBiometricUnlock()
  }

  /**
   * True after a restart, after 72 hours without the password, after five failed biometric scans
   * and after the enrolled biometrics changed. The lock screen then offers only the field.
   */
  fun passwordRequired(): Boolean = passwordRequiredNow()

  private fun passwordRequiredNow(): Boolean {
    dropChangedBiometrics()
    return counter.passwordRequired()
  }

  // A key invalidated by a change to the enrolled fingerprints or face can never open again.
  // Biometric unlock is switched off for both personas, so it is offered for enrolment again.
  private fun dropChangedBiometrics() {
    val flags = runCatching { vault.flags() }.getOrNull() ?: return
    if (!flags.biometricEnrolled) return
    val usable = keys.hasBioKey() && try {
      keys.bioCipher(Cipher.DECRYPT_MODE, BioBlob.nonce(vault.bioBlob())) != null
    } catch (failure: HardwareFailure) {
      false
    }
    if (usable) return
    keys.deleteBioKey()
    vault.writeFlags(flags.copy(biometricEnrolled = false))
  }

  private suspend fun openSession(password: ByteArray): CoreSession {
    val (slotA, slotB) = vault.slots()
    return withContext(Dispatchers.Default) { core.unlock(password, slotA, slotB, keys) }
  }

  /** One biometric prompt, bound to the cipher that opens both slots' keys. */
  private suspend fun tryBiometricUnlock(): Boolean {
    val prompts = prompts() ?: return false
    val (slotA, slotB) = vault.slots()
    val blob = vault.bioBlob()
    val cipher = try {
      keys.bioCipher(Cipher.DECRYPT_MODE, BioBlob.nonce(blob)) ?: return false
    } catch (failure: HardwareFailure) {
      return false
    }
    val result = onMain { prompts.biometricCipher(Copy.UNLOCK_TITLE, "", Copy.CANCEL, cipher) }
    if (result !is PromptResult.Success) return false
    val plaintext = try {
      result.value.doFinal(BioBlob.ciphertext(blob))
    } catch (failure: GeneralSecurityException) {
      return false
    }
    val keyA = BioBlob.key(plaintext, SlotLetter.A)
    val keyB = BioBlob.key(plaintext, SlotLetter.B)
    plaintext.wipe()
    return try {
      session = withContext(Dispatchers.Default) { core.unlockWithKeys(keyA, keyB, slotA, slotB) }
      mustSetPassword = false
      counter.biometricSucceeded()
      true
    } catch (failure: UnlockFailure) {
      false
    } finally {
      keyA.wipe()
      keyB.wipe()
    }
  }

  // The embedded password field -------------------------------------------------------------

  override fun normalise(text: String): ByteArray? = runCatching { core.normalisePassword(text) }.getOrNull()

  override fun settable(password: ByteArray): Boolean = runCatching { core.passwordSettable(password) }.getOrDefault(false)

  /** Carries out what the field's purpose says with [secret], which is wiped here whatever happens. */
  override suspend fun submitSecret(purpose: SecretPurpose, secret: ByteArray): SecretOutcome =
    flow.withLock {
      withWiped(secret) {
        try {
          submitLocked(purpose, it)
        } catch (unavailable: SignerUnavailable) {
          SecretOutcome.Failed
        } catch (failure: KeyFailure) {
          SecretOutcome.Failed
        } catch (failure: GeneralSecurityException) {
          SecretOutcome.Failed
        }
      }
    }

  private suspend fun submitLocked(purpose: SecretPurpose, secret: ByteArray): SecretOutcome =
    when (purpose) {
      SecretPurpose.Unlock -> unlockWithPassword(secret)
      SecretPurpose.Set -> stageNew(StageKind.New, secret)
      // Only the step that replaces an old PIN may set a password without the current one.
      SecretPurpose.Change -> if (session != null && mustSetPassword) stageNew(StageKind.Change, secret) else SecretOutcome.Failed
      SecretPurpose.Second -> if (session != null) stageNew(StageKind.Second, secret) else SecretOutcome.Failed
      SecretPurpose.ConfirmSet -> confirmStaged(secret)
      SecretPurpose.Erase -> eraseWithPassword(secret)
      // A signature is confirmed in the signing sheet, never from a screen JavaScript draws.
      SecretPurpose.SignFallback -> SecretOutcome.Failed
    }

  private suspend fun unlockWithPassword(password: ByteArray): SecretOutcome {
    if (session != null) return SecretOutcome.Failed
    return when (val result = withContext(Dispatchers.Default) { flows.unlockWithPassword(core, password, keys) }) {
      is WalletFlows.PasswordUnlock.Opened -> {
        session = result.session
        mustSetPassword = result.mustSetPassword
        stage.clear()
        SecretOutcome.Unlocked(result.mustSetPassword)
      }
      is WalletFlows.PasswordUnlock.Refused -> result.outcome
    }
  }

  private suspend fun stageNew(kind: StageKind, secret: ByteArray): SecretOutcome {
    if (!withContext(Dispatchers.Default) { settable(secret) }) return SecretOutcome.Weak
    stage.stage(kind, secret.copyOf())
    return SecretOutcome.Done
  }

  private suspend fun confirmStaged(repeat: ByteArray): SecretOutcome =
    when (val result = stage.confirm(repeat.copyOf())) {
      ConfirmResult.Mismatch -> SecretOutcome.Mismatch
      ConfirmResult.NothingStaged -> SecretOutcome.Failed
      is ConfirmResult.Matched -> if (result.kind == StageKind.Change) commitChange() else SecretOutcome.Done
    }

  private suspend fun commitChange(): SecretOutcome {
    val open = session ?: return SecretOutcome.Failed
    val next = stage.take(StageKind.Change) ?: return SecretOutcome.Failed
    return withWiped(next) {
      val outcome = withContext(Dispatchers.Default) { flows.changePassword(core, open, it, keys) }
      if (outcome == SecretOutcome.Done) mustSetPassword = false
      outcome
    }
  }

  private suspend fun eraseWithPassword(password: ByteArray): SecretOutcome {
    val slot = session?.slot() ?: return SecretOutcome.Failed
    val outcome = withContext(Dispatchers.Default) { flows.verifyPassword(core, slot, password, keys) }
    if (outcome == SecretOutcome.Done) eraseEverything()
    return outcome
  }

  /** Words hide the moment the app leaves the foreground. */
  fun onBackground() {
    marker.enteredBackground()
    hideHooks.toList().forEach { it() }
  }

  fun onForeground() = marker.becameActive()

  /** The device screen went off: the wallet locks whether or not a prompt was marked. */
  fun onDeviceLocked() {
    marker.deviceLocked()
    lock()
  }

  /** Marks a system prompt JavaScript is about to open as the app's own. */
  fun markOwnPrompt() = marker.mark()

  /** How long ago a marked prompt opened, or null when none is live. */
  fun ownPromptAgeMs(): Long? = marker.ageMillis()

  /** Runs [hide] when the app leaves the foreground, until the returned handle is called. */
  override fun onHide(hide: () -> Unit): () -> Unit {
    hideHooks += hide
    return { hideHooks -= hide }
  }

  fun lock() {
    session?.close()
    session = null
    mustSetPassword = false
    stage.clear()
    storeToken = null
    pairing?.cancel()
    pairing = null
    aborts.toList().forEach { it() }
  }

  // Biometrics -----------------------------------------------------------------------------

  suspend fun enrolBiometrics(): String = flow.withLock { enrolBiometricsLocked() }

  private suspend fun enrolBiometricsLocked(): String {
    val open = session ?: return "unavailable"
    val prompts = prompts() ?: return "unavailable"
    if (!prompts.biometricsEnrolled) return "unavailable"
    if (!askCurrentPassword(open.slot(), Copy.BIOMETRIC_ENROL_TITLE)) return "cancelled"
    val blob = vault.bioBlob()
    // The other slot's key lives in the same ciphertext, so it is read out first to be sealed again.
    var other: ByteArray? = null
    if (keys.hasBioKey() && vault.flags().biometricEnrolled) {
      val existing = try {
        keys.bioCipher(Cipher.DECRYPT_MODE, BioBlob.nonce(blob))
      } catch (failure: HardwareFailure) {
        null
      }
      if (existing != null) {
        val opened = onMain { prompts.biometricCipher(Copy.BIOMETRIC_ENROL_TITLE, "", Copy.CANCEL, existing) }
        if (opened !is PromptResult.Success) return "cancelled"
        val plain = try {
          opened.value.doFinal(BioBlob.ciphertext(blob))
        } catch (failure: GeneralSecurityException) {
          null
        }
        if (plain != null) {
          other = BioBlob.key(plain, if (open.slot() == SlotLetter.A) SlotLetter.B else SlotLetter.A)
          plain.wipe()
        }
      }
    }
    keys.createBioKey()
    val kek = open.biometricKey()
    val otherKey = other ?: ByteArray(BioBlob.KEY_BYTES).also(random::nextBytes)
    val plaintext = if (open.slot() == SlotLetter.A) BioBlob.plaintext(kek, otherKey) else BioBlob.plaintext(otherKey, kek)
    return try {
      val cipher = keys.bioCipher(Cipher.ENCRYPT_MODE, null) ?: throw HardwareFailure(app.vigil.signer.core.HardwareFailureCode.Unavailable)
      val sealedPrompt = onMain { prompts.biometricCipher(Copy.BIOMETRIC_ENROL_TITLE, "", Copy.CANCEL, cipher) }
      if (sealedPrompt !is PromptResult.Success) return "cancelled"
      val sealed = sealedPrompt.value.let { it.iv + it.doFinal(plaintext) }
      vault.writeBioBlob(BioBlob.compose(sealed, ByteArray(BioBlob.SIZE - BioBlob.SEALED_BYTES).also(random::nextBytes)))
      vault.writeFlags(vault.flags().copy(biometricEnrolled = true))
      "enrolled"
    } finally {
      kek.wipe()
      otherKey.wipe()
      plaintext.wipe()
    }
  }

  /**
   * One ciphertext holds both slots' keys, so turning biometrics off drops the key and the file
   * for both personas without a prompt; the other persona simply falls back to its password. Which
   * persona was enrolled is never revealed, so the shared flag stays on.
   */
  suspend fun disableBiometrics() {
    flow.withLock {
      session ?: return
      keys.deleteBioKey()
      vault.writeBioBlob(ByteArray(BioBlob.SIZE).also(random::nextBytes))
    }
  }

  // Password change and recovery phrase -------------------------------------------------------

  /** The current password, then a new one and its repeat, all in native windows. */
  suspend fun changePassword(): String = flow.withLock { changePasswordLocked() }

  private suspend fun changePasswordLocked(): String {
    val open = session ?: return "failed"
    if (!askCurrentPassword(open.slot(), Copy.PASSWORD_CHANGE_TITLE)) return "cancelled"
    var notice: String? = null
    while (true) {
      val next = askNewPassword(Copy.PASSWORD_CHANGE_TITLE, "", Copy.PASSWORD_NEW, Copy.PASSWORD_REPEAT, notice = notice) ?: return "cancelled"
      val outcome = withWiped(next) { withContext(Dispatchers.Default) { flows.changePassword(core, open, it, keys) } }
      when (outcome) {
        SecretOutcome.Done -> {
          mustSetPassword = false
          return "changed"
        }
        // A password that opens the other slot is refused in the same words as a weak one.
        SecretOutcome.DifferentRequired, SecretOutcome.Weak -> notice = Copy.PASSWORD_DIFFERENT
        else -> return "failed"
      }
    }
  }

  suspend fun showRecoveryPhrase(): String = flow.withLock { showRecoveryPhraseLocked() }

  private suspend fun showRecoveryPhraseLocked(): String {
    val open = session ?: return "failed"
    var indices: IntArray? = null
    return try {
      var packed: ByteArray? = null
      try {
        val accepted = askPassword(currentSpec(Copy.PASSWORD_CURRENT)) { entered ->
          try {
            counter.begin()
            packed = withContext(Dispatchers.Default) { open.revealSeed(entered, keys) }
            counter.passwordSucceeded()
            SecretOutcome.Done
          } catch (locked: LockedOutException) {
            SecretOutcome.LockedOut(locked.remainingMillis)
          } catch (failure: KeyFailure) {
            if (failure.code == KeyFailureCode.WrongPassword) flows.refusal(wrongPassword = true) else throw failure
          }
        }
        if (!accepted) return "cancelled"
        if (keys.hasScreenLock) {
          val prompts = prompts() ?: return "failed"
          if (onMain { prompts.deviceCredential(Copy.PRESENCE_TITLE) } !is PromptResult.Success) return "cancelled"
        }
        indices = SeedWords.unpack(packed ?: return "failed")
      } finally {
        packed?.wipe()
      }
      val phrase = indices ?: return "failed"
      // Only a passed check counts; a failed or dismissed one leaves the phrase unchecked.
      var checked = false
      var event: SeedEvent
      do {
        event = showReveal(phrase, finishLabel = Copy.DONE, offerCheck = true, autoHideMillis = AUTO_HIDE_MILLIS)
        if (event == SeedEvent.CheckMyWords && runSeedCheck(phrase) == "passed") checked = true
      } while (event == SeedEvent.CheckMyWords)
      if (checked) "checked" else if (event == SeedEvent.Done) "done" else "cancelled"
    } catch (failure: KeyFailure) {
      "failed"
    } catch (locked: LockedOutException) {
      "failed"
    } finally {
      indices?.fill(0)
    }
  }

  private suspend fun showReveal(
    indices: IntArray,
    finishLabel: String,
    offerCheck: Boolean,
    autoHideMillis: Long? = null,
  ): SeedEvent {
    val screen = onMain { SeedReveal(requireActivity(), indices, words, finishLabel, offerCheck).also { it.show() } }
    val unregister = register { screen.events.trySend(SeedEvent.Dismissed) }
    val hide = { screenTimer.post { screen.hideWords() }; Unit }
    hideHooks += hide
    val timer = autoHideMillis?.let { millis ->
      Runnable { screen.hideWords() }.also { screenTimer.postDelayed(it, millis) }
    }
    return try {
      screen.events.receive()
    } finally {
      timer?.let(screenTimer::removeCallbacks)
      hideHooks -= hide
      unregister()
      onMain { screen.dismiss() }
    }
  }

  private val screenTimer = android.os.Handler(android.os.Looper.getMainLooper())

  // Persona store --------------------------------------------------------------------------

  fun address(index: Int): String {
    val open = session ?: throw KeyFailure(KeyFailureCode.Locked)
    return open.address(index.toUInt())
  }

  // Names the open session for store writes. A write presenting an older name is refused, so a
  // delayed write from before a lock cannot land in the persona opened after it.
  private var storeToken: String? = null

  fun openStore(): Map<String, String> {
    val open = session ?: throw KeyFailure(KeyFailureCode.Locked)
    val token = Encoding.toHex(ByteArray(16).also(random::nextBytes))
    storeToken = token
    val (storeA, storeB) = vault.stores()
    val document = open.storeOpen(if (open.slot() == SlotLetter.A) storeA else storeB)
    return try {
      mapOf("token" to token, "document" to Encoding.toBase64(document))
    } finally {
      document.wipe()
    }
  }

  fun sealStore(token: String, documentBase64: String) {
    val open = session ?: throw KeyFailure(KeyFailureCode.Locked)
    val current = storeToken
    if (current == null || !java.security.MessageDigest.isEqual(current.toByteArray(), token.toByteArray())) {
      throw KeyFailure(KeyFailureCode.Locked)
    }
    val incoming = Encoding.base64(documentBase64) ?: throw KeyFailure(KeyFailureCode.Internal)
    val stored = openOwnStore(open)
    try {
      // What the app sends never decides who this phone is paired with or which vaults it recognises.
      val document = try {
        PairedRecord.carryOver(stored, incoming)
      } catch (unreadable: UnreadableDocument) {
        throw KeyFailure(KeyFailureCode.Internal)
      }
      try {
        vault.writeStore(open.slot(), open.storeSeal(document))
      } finally {
        document.wipe()
      }
    } finally {
      stored.wipe()
      incoming.wipe()
    }
  }

  private fun openOwnStore(open: CoreSession): ByteArray {
    val (storeA, storeB) = vault.stores()
    return open.storeOpen(if (open.slot() == SlotLetter.A) storeA else storeB)
  }

  // Install alerts ------------------------------------------------------------------------

  private val installAlerts by lazy { InstallAlerts(vault, core) }

  /** The public flag cache, readable with no persona open so the push handler can use it. */
  fun installFlagsLoad(): String? = installAlerts.loadFlags()

  fun installFlagsSave(text: String) = installAlerts.saveFlags(text)

  fun wakeMatches(pages: List<Map<String, Any?>>): Boolean = installAlerts.wakeMatches(InstallAlerts.pagesFrom(pages))

  /**
   * Swaps the open persona's share of the union filter. The entries it replaces are the ones this
   * side sealed last time, not a list from the app, which could otherwise name another persona's.
   */
  fun updateFilter(entries: List<Map<String, Any?>>) {
    val open = session ?: throw KeyFailure(KeyFailureCode.Locked)
    val own = entries.mapNotNull { entry ->
      val chainId = entry["chainId"] as? String
      val address = entry["address"] as? String
      if (chainId == null || address == null) null else FilterEntry(chainId, address)
    }
    val document = openOwnStore(open)
    try {
      val previous = Encoding.base64(PairedRecord.previousInserts(document)) ?: throw KeyFailure(KeyFailureCode.Internal)
      val inserts = installAlerts.updateFilter(open, previous, own)
      try {
        val record = try {
          PairedRecord.readStrict(document)
        } catch (unreadable: PairedRecordUnreadable) {
          throw KeyFailure(KeyFailureCode.Internal)
        }
        val updated = PairedRecord.write(document, record.copy(filterInserts = Encoding.toBase64(inserts)))
        try {
          vault.writeStore(open.slot(), open.storeSeal(updated))
        } finally {
          updated.wipe()
        }
      } finally {
        inserts.wipe()
      }
    } finally {
      document.wipe()
    }
  }

  fun decoyAddress(index: Int): String {
    val open = session ?: throw KeyFailure(KeyFailureCode.Locked)
    return open.decoyAddress(index.toUInt())
  }

  // Pairing and the vaults this phone recognises ----------------------------------------------

  private var pairing: PairingFlow? = null

  fun installMode(): String = (session ?: throw KeyFailure(KeyFailureCode.Locked)).installMode().wire

  /** What the sealed store says this phone is paired with. Unreadable reads as nothing, which is the safe side. */
  fun paired(): PairedRecord {
    val open = session ?: return PairedRecord.empty
    return readPaired(open)
  }

  private fun readPaired(open: CoreSession): PairedRecord =
    runCatching {
      val document = openOwnStore(open)
      try {
        PairedRecord.read(document)
      } finally {
        document.wipe()
      }
    }.getOrDefault(PairedRecord.empty)

  private fun pairedStore(open: CoreSession) = object : PairedStore {
    override fun read(): PairedRecord =
      try {
        val document = openOwnStore(open)
        try {
          PairedRecord.readStrict(document)
        } finally {
          document.wipe()
        }
      } catch (unreadable: PairedRecordUnreadable) {
        throw PairFailure(PairFailureCode.Internal)
      } catch (failure: KeyFailure) {
        throw PairFailure(PairFailureCode.Internal)
      }

    override fun write(record: PairedRecord) {
      val document = openOwnStore(open)
      try {
        val updated = PairedRecord.write(document, record)
        try {
          vault.writeStore(open.slot(), open.storeSeal(updated))
        } finally {
          updated.wipe()
        }
      } finally {
        document.wipe()
      }
    }
  }

  private fun pairingFlow(): PairingFlow {
    val open = session ?: throw PairFailure(PairFailureCode.Locked)
    return pairing ?: PairingFlow(
      begin = { role, account, label, settings -> open.beginPairing(role, account, label, settings) },
      store = pairedStore(open),
      plan = open::readPlan,
      signPlan = open::signPlan,
      signMove = open::signMove,
      holds = open::vaultHolds,
      ownerOf = open::address,
    ).also { pairing = it }
  }

  fun pairBegin(role: PairedRole, account: UInt, label: String, settings: PairingSettings?) =
    pairingFlow().begin(role, account, label, settings)

  /** Main phone: pairs the guardian that is to take over; the pairing in force stays until the chain shows the change. */
  fun pairBeginReplacement(label: String) = pairingFlow().beginReplacement(label)

  fun pairFrames(): List<String> = pairingFlow().frames()

  fun pairAccept(parts: List<String>) = pairingFlow().accept(parts)

  /**
   * Shows the six digits in a native window and returns what the user decided. The digits never
   * reach JavaScript, and neither does a way to confirm: only a tap in the window can.
   */
  suspend fun pairCompare(): PairedPeer? =
    pairingFlow().compare { digits ->
      val screen = onMain { PairCompare(requireActivity(), digits).also { it.show() } }
      // Locking while the digits are up counts as "different".
      val unregister = register { screen.events.trySend(CompareEvent.Differ) }
      try {
        screen.events.receive() == CompareEvent.Match
      } finally {
        unregister()
        onMain { screen.dismiss() }
      }
    }

  fun pairJoin(parts: List<String>): VaultPin = pairingFlow().join(parts)

  fun pairPlan(salt: ByteArray): List<String> = pairingFlow().plan(salt)

  /** Main phone: hands the vault to the guardian that has just replaced the old one. */
  fun pairMove(chainId: ULong, safe: String): List<String> = pairingFlow().moveFrame(chainId, safe)

  fun pairCancel() {
    pairing?.cancel()
  }

  // A transaction both owners sign, handed between the paired phones --------------------------

  private fun releaseFlow(): ReleaseFlow {
    val open = session ?: throw PairFailure(PairFailureCode.Locked)
    return ReleaseFlow(pairedStore(open), open)
  }

  /** Main phone: the frame that asks the guardian to co-sign [tx], carrying this phone's own signature. */
  fun pairRelease(chainId: ULong, tx: VaultRequest.Safe, ownerSignature: ByteArray): List<String> =
    releaseFlow().request(chainId, tx, ownerSignature)

  /** Guardian: the fields of a request that passed every check; the signing sheet shows what the core makes of them. */
  fun pairReleaseRead(parts: List<String>): ReleasedRequest = releaseFlow().read(parts)

  /** Guardian: the frame that carries its signature back. */
  fun pairReleaseAnswer(chainId: ULong, tx: VaultRequest.Safe, signature: ByteArray): List<String> =
    releaseFlow().answer(chainId, tx, signature)

  /** Main phone: the guardian's signature over [tx], if the frame is for exactly that transaction. */
  fun pairReleaseAccept(chainId: ULong, tx: VaultRequest.Safe, parts: List<String>): ByteArray =
    releaseFlow().accept(chainId, tx, parts)

  /** The app's reads show this vault as pinned and the core agrees: its provisional pin becomes permanent. */
  fun pairVerified(chainId: ULong, safe: String, snapshot: List<ByteArray>) = pairingFlow().verified(chainId, safe, snapshot)

  /** The app's reads show this vault with the guardian this phone staged and the core agrees: the staged pin takes over. */
  fun pairReplaced(chainId: ULong, safe: String, snapshot: List<ByteArray>) = pairingFlow().replaced(chainId, safe, snapshot)

  /**
   * A vault found again from the seed is pinned, so the core applies its vault rules to it. The user vouches for
   * the guardian in a native window the app cannot answer, unless this phone is paired with that guardian already.
   */
  suspend fun pairRecover(
    chainId: ULong,
    account: UInt,
    safe: String,
    delay: String,
    canceller: String,
    guardian: String,
    cooldownSecs: UInt,
    snapshot: List<ByteArray>,
  ): VaultPin? =
    pairingFlow().recovered(chainId, account, safe, delay, canceller, guardian, cooldownSecs, snapshot) { address ->
      askAboutAddress(address, GuardianWords.Guardian)
    }

  /** A guardian restored from its words pins the vault after the user vouches for the main phone's address. */
  suspend fun pairRecoverGuardian(
    chainId: ULong,
    safe: String,
    delay: String,
    canceller: String,
    owner: String,
    cooldownSecs: UInt,
    snapshot: List<ByteArray>,
  ): VaultPin? =
    pairingFlow().recoveredAsGuardian(chainId, safe, delay, canceller, owner, cooldownSecs, snapshot) { address ->
      askAboutAddress(address, GuardianWords.Owner)
    }

  /** The guardian drops a vault after the dialog, and after the PIN while it is still the vault's guardian. */
  suspend fun pairForget(chainId: ULong, safe: String): Boolean =
    flow.withLock {
      pairingFlow().forgotten(
        chainId,
        safe,
        confirm = { stillGuarding ->
          askAboutAddress(safe, if (stillGuarding) GuardianWords.Forget else GuardianWords.Remove)
        },
        authorize = {
          val slot = session?.slot() ?: return@forgotten false
          askCurrentPassword(slot, Copy.PASSWORD_FORGET_TITLE)
        },
      )
    }

  /** A native window the app cannot answer. Locking while it is up counts as "no". */
  private suspend fun askAboutAddress(address: String, words: GuardianWords): Boolean {
    val screen = onMain { ConfirmGuardian(requireActivity(), address, words).also { it.show() } }
    val unregister = register { screen.events.trySend(GuardianEvent.Decline) }
    try {
      return screen.events.receive() == GuardianEvent.Confirm
    } finally {
      unregister()
      onMain { screen.dismiss() }
    }
  }

  /** The setup failed: its unchecked pin and plan salt go, so the next attempt needs a new plan. */
  fun pairAbandon() = pairingFlow().abandon()

  // Second password, backup file and restore --------------------------------------------------

  /**
   * Seals the other slot under a new second password, from either persona with the same work:
   * the open persona's password, the new password and its repeat (or the one a screen staged),
   * a hold, the user's presence, then the seal.
   */
  suspend fun setSecondPassword(): String = flow.withLock { setSecondPasswordLocked() }

  private suspend fun setSecondPasswordLocked(): String {
    val open = session ?: return "failed"
    if (!askCurrentPassword(open.slot(), Copy.DURESS_SECOND_TITLE)) return "cancelled"
    var notice: String? = null
    while (true) {
      val next = stage.take(StageKind.Second)
        ?: askNewPassword(
          Copy.DURESS_SECOND_TITLE,
          Copy.DURESS_SECOND_BODY,
          Copy.DURESS_SECOND_LABEL,
          Copy.DURESS_SECOND_REPEAT,
          warning = Copy.DURESS_SECOND_WARNING,
          notice = notice,
        )
        ?: return "cancelled"
      val outcome = withWiped(next) {
        if (!holdAndPresence(Copy.DURESS_HOLD_SET)) return "cancelled"
        // The other slot gets its own presence key; its public half is sealed into the slot.
        val presence = if (keys.hasScreenLock) keys.createPresenceKey(other(open.slot())) else null
        withContext(Dispatchers.Default) { flows.sealOther(core, open, it, presence, keys) }
      }
      when (outcome) {
        SecretOutcome.Done -> return "set"
        SecretOutcome.DifferentRequired, SecretOutcome.Weak -> notice = Copy.PASSWORD_DIFFERENT
        else -> return "failed"
      }
    }
  }

  /** Seals the other slot under a key nobody keeps, after the password, a hold and presence. */
  suspend fun removeSecondPassword(): String = flow.withLock { removeSecondPasswordLocked() }

  private suspend fun removeSecondPasswordLocked(): String {
    val open = session ?: return "failed"
    if (!askCurrentPassword(open.slot(), Copy.DURESS_SECOND_TITLE)) return "cancelled"
    if (!holdAndPresence(Copy.DURESS_HOLD_REMOVE)) return "cancelled"
    return when (withContext(Dispatchers.Default) { flows.clearOther(open, keys) }) {
      SecretOutcome.Done -> "removed"
      else -> "failed"
    }
  }

  private suspend fun holdAndPresence(holdLabel: String): Boolean {
    val window = onMain {
      HoldWindow(requireActivity(), Copy.DURESS_SECOND_TITLE, Copy.DURESS_SECOND_BODY, Copy.DURESS_SECOND_WARNING, holdLabel)
        .also { it.show() }
    }
    val unregister = register { window.events.trySend(HoldEvent.Cancelled) }
    val held = try {
      window.events.receive() == HoldEvent.Confirmed
    } finally {
      unregister()
      onMain { window.dismiss() }
    }
    if (!held) return false
    if (!keys.hasScreenLock) return true
    val prompts = prompts() ?: return false
    return onMain { prompts.deviceCredential(Copy.DURESS_SECOND_TITLE) } is PromptResult.Success
  }

  private fun other(slot: SlotLetter) = if (slot == SlotLetter.A) SlotLetter.B else SlotLetter.A

  suspend fun sealBackup(): BackupSealOutcome = flow.withLock { sealBackupLocked() }

  private suspend fun sealBackupLocked(): BackupSealOutcome {
    val open = session ?: return BackupSealOutcome.Failed("internal")
    var passphrase: ByteArray? = null
    var notice: String? = null
    try {
      while (true) {
        val chosen = askNewPassphrase(notice) ?: return BackupSealOutcome.Cancelled
        passphrase = chosen
        val params = withContext(Dispatchers.Default) { core.calibrateKdf() }
        try {
          counter.begin()
          withContext(Dispatchers.Default) { flows.sealBackup(open, chosen, params, keys) }
          counter.cleared()
          return BackupSealOutcome.Sealed
        } catch (failure: KeyFailure) {
          notice = when (failure.code) {
            KeyFailureCode.WeakPassphrase -> Copy.BACKUP_WEAK
            KeyFailureCode.PassphraseInUse -> Copy.BACKUP_IN_USE
            KeyFailureCode.InsufficientMemory -> return BackupSealOutcome.Failed("memory")
            else -> return BackupSealOutcome.Failed("internal")
          }
          chosen.wipe()
          passphrase = null
        }
      }
    } catch (locked: LockedOutException) {
      return BackupSealOutcome.Failed("internal")
    } catch (failure: GeneralSecurityException) {
      return BackupSealOutcome.Failed("internal")
    } finally {
      passphrase?.wipe()
    }
  }

  /** Hands the sealed file to the system's save screen. */
  suspend fun exportBackup(): String = flow.withLock {
    val file = runCatching { vault.backupFile() }.getOrNull() ?: return@withLock "failed"
    when (documents.save(BACKUP_FILE_NAME, file)) {
      Saved.Done -> "exported"
      Saved.Cancelled -> "cancelled"
      Saved.Failed -> "failed"
    }
  }

  suspend fun restoreBackup(mode: InstallMode): RestoreOutcome = flow.withLock { restoreBackupLocked(mode) }

  private suspend fun restoreBackupLocked(mode: InstallMode): RestoreOutcome {
    if (runCatching { vault.isProvisioned() }.getOrDefault(true) || !keys.supported) return RestoreOutcome.Failed("internal")
    val file = when (val picked = documents.pick()) {
      Picked.Cancelled -> return RestoreOutcome.Cancelled
      Picked.Unreadable -> return RestoreOutcome.Failed("unreadable")
      is Picked.Bytes -> picked.bytes
    }
    var backup: CoreBackup? = null
    var password: ByteArray? = null
    try {
      val opened = askExistingPassphrase { passphrase ->
        try {
          backup = withContext(Dispatchers.Default) { core.openBackup(file, passphrase) }
          true
        } catch (failure: BackupFailure) {
          // A wrong password, a damaged file and a file that is no backup look alike by design.
          if (failure.code == BackupFailureCode.Unreadable) false else throw failure
        }
      } ?: return RestoreOutcome.Cancelled
      opened.wipe()
      val restoring = backup ?: return RestoreOutcome.Failed("internal")
      val entered = newPassword() ?: return RestoreOutcome.Cancelled
      password = entered
      return when (val outcome = installKeys(entered, backupFile = file) { params, presenceA, presenceB ->
        core.restore(restoring, mode, entered, params, presenceA, presenceB, keys)
      }) {
        is ProvisionOutcome.Provisioned -> RestoreOutcome.Restored
        ProvisionOutcome.Cancelled -> RestoreOutcome.Cancelled
        is ProvisionOutcome.Failed -> RestoreOutcome.Failed(if (outcome.reason == "memory") "memory" else "internal")
      }
    } catch (failure: BackupFailure) {
      return RestoreOutcome.Failed(if (failure.code == BackupFailureCode.InsufficientMemory) "memory" else "internal")
    } finally {
      backup?.close()
      password?.wipe()
      file.fill(0)
    }
  }

  // Signing --------------------------------------------------------------------------------

  suspend fun sign(input: SignInput): SignOutcome = flow.withLock { signLocked(input) }

  private suspend fun signLocked(request: SignInput): SignOutcome {
    val open = session ?: return SignOutcome.Failed
    val paired = readPaired(open)
    var input = request.copy(vaults = paired.vaults)
    // Which guardian goes into a new vault is decided here, from the pairing this phone stored,
    // and never by what the app sent.
    var guardian: VaultGuardian? = null
    (input.vault as? VaultRequest.Create)?.let { create ->
      val peer = try {
        PairingRules.creatable(create, input.chainId, paired.peer)
      } catch (refused: PairFailure) {
        return SignOutcome.Blocked(listOf(NOT_PAIRED))
      }
      guardian = VaultGuardian(peer.peerLabel, peer.peer)
    }
    // A guardian replacement is rebuilt from the stored pairing and pin; the app names only the new guardian.
    (input.vault as? VaultRequest.ReplaceGuardian)?.let { replace ->
      val rebuilt = try {
        PairingRules.replaceable(replace, input.chainId, paired)
      } catch (refused: PairFailure) {
        return SignOutcome.Blocked(listOf(NOT_PAIRED))
      }
      input = input.copy(vault = rebuilt)
    }
    val prepared = try {
      withContext(Dispatchers.Default) { open.prepare(input) }.withGuardian(guardian)
    } catch (failure: SignFailure) {
      return if (failure.code == SignFailureCode.Refused || failure.code == SignFailureCode.Blocked) {
        SignOutcome.Blocked(failure.reasons)
      } else {
        SignOutcome.Failed
      }
    }
    val sheet = onMain { ConfirmationSheet(requireActivity(), prepared.sheet, prepared.outcome).also { it.show() } }
    val unregister = register { sheet.events.trySend(SheetEvent.Reject) }
    try {
      while (true) {
        when (sheet.events.receive()) {
          SheetEvent.Reject -> return SignOutcome.Rejected
          SheetEvent.RequestPresence -> {
            val confirmation = if (prepared.outcome == OutcomeKind.Guarded) {
              passwordConfirmation(Copy.PASSWORD_GUARDED_TITLE, Copy.PASSWORD_GUARDED_BODY)
            } else {
              confirm(open, prepared.confirmDigest, prepared.sheet.chainName)
            }
            if (confirmation == null) {
              onMain { sheet.presenceCancelled() }
              continue
            }
            onMain { sheet.presenceConfirmed() }
            // Pinned before signing so that a pin that cannot be kept stops the signature instead of following it.
            if (!pinCreatedVault(open, input)) {
              (confirmation as? Confirmation.Password)?.password?.wipe()
              return SignOutcome.Blocked(listOf(NOT_PAIRED))
            }
            // The pin the vault takes after the replacement is staged here, and applied only once the chain shows it.
            stageReplacement(open, input)?.let { refused ->
              (confirmation as? Confirmation.Password)?.password?.wipe()
              return refused
            }
            val signed = try {
              withContext(Dispatchers.Default) { open.sign(input, prepared.confirmDigest, confirmation, keys) }
            } catch (failure: SignFailure) {
              when (failure.code) {
                SignFailureCode.ConfirmationInvalid -> {
                  // A wrong password and a changed sheet look alike to the caller; only a changed sheet needs a new check.
                  if (confirmation is Confirmation.Password && sameSheet(open, input, prepared.confirmDigest)) {
                    onMain { sheet.signingFailed() }
                    continue
                  }
                  return SignOutcome.Stale
                }
                SignFailureCode.Refused, SignFailureCode.Blocked -> return SignOutcome.Blocked(failure.reasons)
                else -> {
                  onMain { sheet.signingFailed() }
                  continue
                }
              }
            } finally {
              (confirmation as? Confirmation.Password)?.password?.wipe()
            }
            if (confirmation is Confirmation.Password) counter.passwordSucceeded()
            onMain { sheet.signed() }
            // The replacement was built once for this attempt; the app must use that one, never build its own.
            val replacement = (input.vault as? VaultRequest.ReplaceGuardian)?.let { open.replacement(input.chainId, it) }
            return SignOutcome.Signed(signed, replacement)
          }
        }
      }
    } finally {
      unregister()
      onMain { sheet.dismiss() }
    }
  }

  /**
   * A vault this phone is about to sign the creation of is one it must recognise, with the addresses
   * the core computes from the same request, until the chain check settles it. False when the list
   * of checked vaults is full; any other failure is thrown, never swallowed.
   */
  private fun pinCreatedVault(open: CoreSession, input: SignInput): Boolean {
    val create = input.vault as? VaultRequest.Create ?: return true
    val planned = open.planVault(input.chainId, create.owner, create.guardian, create.cooldownSecs, create.salt)
    return try {
      pairingFlow().pinOwn(planned)
      true
    } catch (full: PairFailure) {
      if (full.code != PairFailureCode.VaultsFull) throw full
      false
    }
  }

  /** Null once the pin is staged; otherwise why this phone will not sign. */
  private fun stageReplacement(open: CoreSession, input: SignInput): SignOutcome.Blocked? {
    val replace = input.vault as? VaultRequest.ReplaceGuardian ?: return null
    val built = open.replacement(input.chainId, replace)
    val after = built.after
    return try {
      pairingFlow().stageReplacement(
        VaultPin(input.chainId, after.safe, after.delay, after.canceller, after.guardian, after.owner),
        built.tx.nonce,
      )
      null
    } catch (refused: PairFailure) {
      val reason = if (refused.code == PairFailureCode.AttemptsExhausted) REPLACEMENT_ATTEMPTS else NOT_PAIRED
      SignOutcome.Blocked(listOf(reason))
    }
  }

  private suspend fun sameSheet(open: CoreSession, input: SignInput, confirmDigest: ByteArray): Boolean =
    runCatching { withContext(Dispatchers.Default) { open.prepare(input).confirmDigest.contentEquals(confirmDigest) } }.getOrDefault(false)

  /**
   * The user's presence for this one signature: the key that signs only after a prompt, or the
   * PIN where there is no such key. Null means nothing was confirmed.
   */
  private suspend fun confirm(open: CoreSession, confirmDigest: ByteArray, summary: String): Confirmation? {
    val prompts = prompts()
    if (prompts != null && prompts.presenceAvailable && keys.hasPresenceKey(open.slot())) {
      val signature = keys.presenceSignature(open.slot())
      if (signature != null) {
        val message = CONFIRM_PREFIX + confirmDigest
        val result = onMain { prompts.signPresence(signature, message, Copy.PRESENCE_TITLE, summary, Copy.USE_DEVICE_PIN) }
        return when (result) {
          is PromptResult.Success -> Confirmation.Presence(result.value)
          PromptResult.UsePin -> passwordConfirmation()
          else -> null
        }
      }
    }
    return passwordConfirmation()
  }

  private suspend fun passwordConfirmation(title: String = Copy.PASSWORD_SIGN_TITLE, body: String = Copy.PASSWORD_SIGN_BODY): Confirmation? {
    val window = openSecret(SecretWindowSpec(title, body, Copy.PASSWORD_LABEL, SecretPurpose.SignFallback, SubmitLabel.Continue))
    val unregister = register { window.events.trySend(SecretEvent.Cancel) }
    try {
      renderGate(window)
      while (true) {
        when (val event = window.events.receive()) {
          SecretEvent.Cancel -> return null
          is SecretEvent.Submit -> {
            return try {
              // Counted here; the core checks it when it signs.
              counter.begin()
              Confirmation.Password(event.secret)
            } catch (locked: LockedOutException) {
              event.secret.wipe()
              onMain { window.render(lockedOutState()) }
              continue
            }
          }
        }
      }
    } finally {
      unregister()
      onMain { window.dismiss() }
    }
  }

  // Erase ----------------------------------------------------------------------------------

  suspend fun erase(authWithPassword: Boolean): Boolean = flow.withLock { eraseLocked(authWithPassword) }

  private suspend fun eraseLocked(authWithPassword: Boolean): Boolean {
    if (authWithPassword) {
      val slot = session?.slot() ?: return false
      if (!askCurrentPassword(slot, Copy.PASSWORD_ERASE_TITLE)) return false
    } else if (keys.hasScreenLock) {
      val prompts = prompts() ?: return false
      if (onMain { prompts.deviceCredential(Copy.ERASE_TITLE) } !is PromptResult.Success) return false
    }
    eraseEverything()
    return true
  }

  private fun eraseEverything() {
    lock()
    seeds.values.forEach { it.close() }
    seeds.clear()
    keys.deleteAll()
    vault.erase()
  }

  // Shared helpers ---------------------------------------------------------------------------

  private fun activity(): androidx.fragment.app.FragmentActivity? = currentActivity() as? androidx.fragment.app.FragmentActivity

  private fun requireActivity(): Activity = currentActivity() ?: error("No activity to show the screen in")

  private fun prompts(): Prompts? =
    activity()?.let { Prompts(it, onOpen = marker::mark, onFailedScan = { runCatching { counter.biometricFailed() } }) }

  private suspend fun <T> onMain(block: suspend () -> T): T = withContext(Dispatchers.Main) { block() }

  private fun register(abort: () -> Unit): () -> Unit {
    aborts += abort
    return { aborts -= abort }
  }

  private suspend fun openSecret(spec: SecretWindowSpec): SecretWindow =
    onMain { SecretWindow(requireActivity(), spec, this@SignerController).also { it.show() } }

  private fun currentSpec(title: String) = SecretWindowSpec(title, "", Copy.PASSWORD_CURRENT, SecretPurpose.Unlock)

  private fun lockedOutState(): FieldState =
    FieldState.LockedOut { (counter.gate() as? AttemptGate.LockedOut)?.remainingMillis ?: 0 }

  private suspend fun renderGate(window: SecretWindow) {
    if (counter.gate() is AttemptGate.LockedOut) onMain { window.render(lockedOutState()) }
  }

  private fun fieldState(outcome: SecretOutcome): FieldState =
    when (outcome) {
      is SecretOutcome.Wrong -> FieldState.Wrong(outcome.triesLeft)
      is SecretOutcome.LockedOut -> lockedOutState()
      else -> FieldState.Message(Copy.PASSWORD_FAILED)
    }

  /** A counted check of the open persona's password, by opening both slots again. */
  private suspend fun askCurrentPassword(expected: SlotLetter, title: String): Boolean =
    askPassword(currentSpec(title)) { entered ->
      withContext(Dispatchers.Default) { flows.verifyPassword(core, expected, entered, keys) }
    }

  /**
   * Asks until [check] answers Done or the user cancels. Each entry is wiped after its check;
   * a check that needs to keep anything copies it out first.
   */
  private suspend fun askPassword(spec: SecretWindowSpec, check: suspend (ByteArray) -> SecretOutcome): Boolean {
    val window = openSecret(spec)
    val unregister = register { window.events.trySend(SecretEvent.Cancel) }
    try {
      renderGate(window)
      while (true) {
        when (val event = window.events.receive()) {
          SecretEvent.Cancel -> return false
          is SecretEvent.Submit -> {
            val outcome = withWiped(event.secret) { check(it) }
            if (outcome == SecretOutcome.Done) return true
            onMain { window.render(fieldState(outcome)) }
          }
        }
      }
    } finally {
      unregister()
      onMain { window.dismiss() }
    }
  }

  /** The new password a screen staged and confirmed, or one chosen now in a native window. */
  private suspend fun newPassword(): ByteArray? =
    stage.take(StageKind.New) ?: askNewPassword(Copy.PASSWORD_CREATE_TITLE, "", Copy.PASSWORD_NEW, Copy.PASSWORD_REPEAT)

  /**
   * A new password and its repeat in one window. The core's rules refuse it before the repeat;
   * a repeat that differs starts over. The accepted password is the caller's to wipe.
   */
  private suspend fun askNewPassword(
    title: String,
    body: String,
    label: String,
    repeatLabel: String,
    warning: String? = null,
    notice: String? = null,
  ): ByteArray? {
    val window = openSecret(SecretWindowSpec(title, body, label, SecretPurpose.Set, SubmitLabel.Next, warning = warning))
    val unregister = register { window.events.trySend(SecretEvent.Cancel) }
    var first: ByteArray? = null
    try {
      if (notice != null) onMain { window.render(FieldState.Message(notice)) }
      while (true) {
        when (val event = window.events.receive()) {
          SecretEvent.Cancel -> return null
          is SecretEvent.Submit -> {
            val entered = event.secret
            val held = first
            when {
              held == null && withContext(Dispatchers.Default) { settable(entered) } -> {
                first = entered
                onMain { window.setPrompt(title, body, repeatLabel) }
              }
              held == null -> {
                entered.wipe()
                onMain { window.render(FieldState.Message(Copy.PASSWORD_DIFFERENT)) }
              }
              java.security.MessageDigest.isEqual(held, entered) -> {
                entered.wipe()
                first = null
                return held
              }
              else -> {
                entered.wipe()
                held.wipe()
                first = null
                onMain {
                  window.setPrompt(title, body, label)
                  window.render(FieldState.Message(Copy.PASSWORD_MISMATCH))
                }
              }
            }
          }
        }
      }
    } finally {
      first?.wipe()
      unregister()
      onMain { window.dismiss() }
    }
  }

  /** Create and confirm a backup password. [notice] explains why the previous one was refused. */
  private suspend fun askNewPassphrase(notice: String? = null): ByteArray? {
    val spec = SecretWindowSpec(Copy.BACKUP_TITLE, Copy.BACKUP_BODY, Copy.PASSWORD_LABEL, SecretPurpose.Unlock, SubmitLabel.Next, SecretEncoding.Ascii)
    val window = openSecret(spec)
    val unregister = register { window.events.trySend(SecretEvent.Cancel) }
    var first: ByteArray? = null
    try {
      if (notice != null) onMain { window.render(FieldState.Message(notice)) }
      while (true) {
        when (val event = window.events.receive()) {
          SecretEvent.Cancel -> return null
          is SecretEvent.Submit -> {
            val entered = event.secret
            val held = first
            if (held == null) {
              // Empty means the field held characters outside 7-bit ASCII.
              val problem = when {
                entered.isEmpty() -> Copy.PASSCODE_CHARS
                !withContext(Dispatchers.Default) { core.passphraseAcceptable(entered) } -> Copy.BACKUP_WEAK
                else -> null
              }
              if (problem == null) {
                first = entered
                onMain { window.setPrompt(Copy.BACKUP_CONFIRM_TITLE, Copy.BACKUP_CONFIRM_BODY, Copy.PASSWORD_REPEAT) }
              } else {
                entered.wipe()
                onMain { window.render(FieldState.Message(problem)) }
              }
            } else if (java.security.MessageDigest.isEqual(held, entered)) {
              entered.wipe()
              first = null
              return held
            } else {
              entered.wipe()
              held.wipe()
              first = null
              onMain {
                window.setPrompt(Copy.BACKUP_TITLE, Copy.BACKUP_BODY, Copy.PASSWORD_LABEL)
                window.render(FieldState.Message(Copy.BACKUP_MISMATCH))
              }
            }
          }
        }
      }
    } finally {
      first?.wipe()
      unregister()
      onMain { window.dismiss() }
    }
  }

  /** Asks for the backup password until [check] accepts it; the accepted one comes back to be wiped. */
  private suspend fun askExistingPassphrase(check: suspend (ByteArray) -> Boolean): ByteArray? {
    val spec = SecretWindowSpec(Copy.RESTORE_TITLE, Copy.RESTORE_BODY, Copy.PASSWORD_LABEL, SecretPurpose.Unlock, encoding = SecretEncoding.Ascii)
    val window = openSecret(spec)
    val unregister = register { window.events.trySend(SecretEvent.Cancel) }
    try {
      while (true) {
        when (val event = window.events.receive()) {
          SecretEvent.Cancel -> return null
          is SecretEvent.Submit -> {
            if (event.secret.isNotEmpty() && check(event.secret)) return event.secret
            event.secret.wipe()
            onMain { window.render(FieldState.Message(Copy.RESTORE_WRONG)) }
          }
        }
      }
    } finally {
      unregister()
      onMain { window.dismiss() }
    }
  }


  private companion object {
    const val HANDLE_BYTES = 16
    const val NOT_PAIRED = "safe_not_paired"
    const val REPLACEMENT_ATTEMPTS = "replacement_attempts"
    const val AUTO_HIDE_MILLIS = 60_000L
    const val BACKUP_FILE_NAME = "vigil-backup.vigil"
    val CONFIRM_PREFIX = "VIGIL-CONFIRM-V1\n".toByteArray(Charsets.UTF_8)
  }
}
