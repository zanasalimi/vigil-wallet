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
import app.vigil.signer.logic.PadVerdict
import app.vigil.signer.logic.PinCheck
import app.vigil.signer.logic.PinKind
import app.vigil.signer.logic.PinRules
import app.vigil.signer.logic.SeedWords
import app.vigil.signer.logic.WordCheckFactory
import app.vigil.signer.logic.padVerdict
import app.vigil.signer.logic.wipe
import app.vigil.signer.ui.ConfirmationSheet
import app.vigil.signer.ui.Copy
import app.vigil.signer.ui.PadState
import app.vigil.signer.ui.PickerEvent
import app.vigil.signer.ui.PinEvent
import app.vigil.signer.ui.PinPad
import app.vigil.signer.ui.PinPadSpec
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
) {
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
    var pin: ByteArray? = null
    return try {
      val entered = askNewPin() ?: return ProvisionOutcome.Cancelled
      pin = entered
      // The seed stays open: onboarding shows and checks the words after the PIN is set, and
      // JavaScript drops it with discardSeed once it is done.
      installKeys(entered, backupFile = null) { params, presenceA, presenceB ->
        core.provision(seed, mode, entered, params, presenceA, presenceB, keys)
      }
    } finally {
      pin?.wipe()
    }
  }

  /** Creates the slot keys, lets [derive] build the sealed blobs, stores them and opens the session. */
  private suspend fun installKeys(
    pin: ByteArray,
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
      // A device with no screen lock gets no presence keys; every signature then takes the PIN.
      val presence = if (keys.hasScreenLock) {
        SlotLetter.entries.map { keys.createPresenceKey(it) }
      } else {
        null
      }
      val provisioned = withContext(Dispatchers.Default) { derive(params, presence?.get(0), presence?.get(1)) }
      vault.writeProvisioned(provisioned, ByteArray(BioBlob.SIZE).also(random::nextBytes), backupFile)
      vault.writeFlags(Vault.Flags(passcode = pin.size != PinRules.DIGITS))
      counter.initialize()
      session = openSession(pin)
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

  /** Shows the lock screen and returns once the wallet is open. It cannot be dismissed. */
  suspend fun unlock(): Boolean = flow.withLock { unlockLocked() }

  private suspend fun unlockLocked(): Boolean {
    val passcode = vault.flags().passcode
    val spec = PinPadSpec(
      title = Copy.LOCK_TITLE,
      body = if (passcode) Copy.LOCK_PASSCODE else Copy.LOCK_PIN,
      kind = if (passcode) PinKind.Passcode else PinKind.Digits,
      canSwitchKind = true,
      biometricKey = vault.flags().biometricEnrolled,
      cancellable = false,
    )
    var pad = openPad(spec)
    val unregister = register { pad.events.trySend(PinEvent.Cancel) }
    try {
      renderGate(pad)
      if (vault.flags().biometricEnrolled && counter.gate() == AttemptGate.Open && tryBiometricUnlock(pad)) return true
      while (true) {
        when (val event = pad.events.receive()) {
          PinEvent.Cancel -> return false
          PinEvent.Biometric -> if (counter.gate() == AttemptGate.Open && tryBiometricUnlock(pad)) return true
          is PinEvent.SwitchKind -> {
            onMain { pad.dismiss() }
            pad = openPad(spec.copy(kind = event.kind, body = if (event.kind == PinKind.Passcode) Copy.LOCK_PASSCODE else Copy.LOCK_PIN))
            renderGate(pad)
          }
          is PinEvent.Submit -> if (submitUnlock(pad, event.pin)) return true
        }
      }
    } finally {
      unregister()
      onMain { pad.dismiss() }
    }
  }

  private suspend fun submitUnlock(pad: PinPad, pin: ByteArray): Boolean {
    try {
      // Input that cannot be any PIN is turned away without costing an attempt.
      val format = PinRules.check(if (pin.size == PinRules.DIGITS) PinKind.Digits else PinKind.Passcode, pin)
      if (format == PinCheck.BadCharacters || format == PinCheck.TooShort) {
        onMain { pad.render(PadState.Wrong(Copy.WRONG_PIN)) }
        return false
      }
      counter.begin()
      onMain { pad.render(PadState.Unlocking) }
      val opened = try {
        openSession(pin)
      } catch (failure: UnlockFailure) {
        onMain { pad.render(failedPadState(failure)) }
        return false
      }
      counter.succeeded()
      session = opened
      return true
    } catch (locked: LockedOutException) {
      onMain { pad.render(lockedOutState()) }
      return false
    } finally {
      pin.wipe()
    }
  }

  private fun failedPadState(failure: UnlockFailure): PadState {
    return when (padVerdict(counter.gate(), failure.code == UnlockFailureCode.WrongPin, counter.failedAttempts)) {
      PadVerdict.LockedOut -> lockedOutState()
      PadVerdict.Failed -> PadState.Wrong(Copy.PIN_FAILED)
      PadVerdict.WrongPinWarning -> PadState.Wrong(Copy.WRONG_PIN_WARNING)
      PadVerdict.WrongPin -> PadState.Wrong(Copy.WRONG_PIN)
    }
  }

  private fun lockedOutState(): PadState =
    PadState.LockedOut { (counter.gate() as? AttemptGate.LockedOut)?.remainingMillis ?: 0 }

  private suspend fun renderGate(pad: PinPad) {
    if (counter.gate() is AttemptGate.LockedOut) onMain { pad.render(lockedOutState()) }
  }

  private suspend fun openSession(pin: ByteArray): CoreSession {
    val (slotA, slotB) = vault.slots()
    return withContext(Dispatchers.Default) { core.unlock(pin, slotA, slotB, keys) }
  }

  /** One biometric prompt, bound to the cipher that opens both slots' keys. */
  private suspend fun tryBiometricUnlock(pad: PinPad): Boolean {
    val prompts = prompts() ?: return false
    val (slotA, slotB) = vault.slots()
    val blob = vault.bioBlob()
    val cipher = try {
      keys.bioCipher(Cipher.DECRYPT_MODE, BioBlob.nonce(blob)) ?: return false
    } catch (failure: HardwareFailure) {
      return biometricChanged(pad)
    }
    val result = onMain {
      prompts.biometricCipher(Copy.UNLOCK_TITLE, "", Copy.USE_DEVICE_PIN, cipher)
    }
    if (result !is PromptResult.Success) {
      if (result == PromptResult.LockedOut) onMain { pad.render(PadState.Wrong(Copy.BIOMETRIC_LOCKED)) }
      return false
    }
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
      counter.succeeded()
      true
    } catch (failure: UnlockFailure) {
      false
    } finally {
      keyA.wipe()
      keyB.wipe()
    }
  }

  // The fingerprints changed: biometric unlock is off until the PIN is used and it is offered again.
  private suspend fun biometricChanged(pad: PinPad): Boolean {
    keys.deleteBioKey()
    onMain { pad.render(PadState.Wrong(Copy.BIOMETRIC_CHANGED_BODY)) }
    return false
  }

  /** Words hide the moment the app leaves the foreground. */
  fun onBackground() {
    hideHooks.toList().forEach { it() }
  }

  fun lock() {
    session?.close()
    session = null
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
    if (!confirmCurrentPin(open.slot(), Copy.CURRENT_PIN_TITLE)) return "cancelled"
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
   * for both personas without a prompt; the other persona simply falls back to its PIN. Which
   * persona was enrolled is never revealed, so the shared flag stays on.
   */
  suspend fun disableBiometrics() {
    flow.withLock {
      session ?: return
      keys.deleteBioKey()
      vault.writeBioBlob(ByteArray(BioBlob.SIZE).also(random::nextBytes))
    }
  }

  // PIN change and recovery phrase -------------------------------------------------------------

  suspend fun changePin(): String = flow.withLock { changePinLocked() }

  private suspend fun changePinLocked(): String {
    val open = session ?: return "failed"
    var current: ByteArray? = null
    var next: ByteArray? = null
    try {
      current = askExistingPin(Copy.CURRENT_PIN_TITLE) { pin -> verify(open.slot(), pin) } ?: return "cancelled"
      while (true) {
        next = askNewPin(Copy.NEW_PIN_TITLE) ?: return "cancelled"
        val (slotA, slotB) = vault.slots()
        val otherSlot = if (open.slot() == SlotLetter.A) slotB else slotA
        try {
          counter.begin()
          val blob = withContext(Dispatchers.Default) { open.changePin(next, otherSlot, keys) }
          vault.writeSlot(open.slot(), blob)
          counter.succeeded()
          vault.writeFlags(vault.flags().copy(passcode = next.size != PinRules.DIGITS))
          return "changed"
        } catch (failure: KeyFailure) {
          // A refusal because the new PIN opens the other slot reads exactly like a weak PIN.
          if (failure.code != KeyFailureCode.PinsEqual) return "failed"
          next.wipe()
          next = null
        } catch (locked: LockedOutException) {
          return "failed"
        }
      }
    } finally {
      current?.wipe()
      next?.wipe()
    }
  }

  suspend fun showRecoveryPhrase(): String = flow.withLock { showRecoveryPhraseLocked() }

  private suspend fun showRecoveryPhraseLocked(): String {
    val open = session ?: return "failed"
    var indices: IntArray? = null
    return try {
      var pin: ByteArray? = null
      var packed: ByteArray? = null
      try {
        pin = askExistingPin(Copy.CURRENT_PIN_TITLE) { entered ->
          counter.begin()
          try {
            packed = withContext(Dispatchers.Default) { open.revealSeed(entered, keys) }
            counter.succeeded()
            true
          } catch (failure: KeyFailure) {
            if (failure.code == KeyFailureCode.WrongPin) false else throw failure
          }
        } ?: return "cancelled"
        if (keys.hasScreenLock) {
          val prompts = prompts() ?: return "failed"
          if (onMain { prompts.deviceCredential(Copy.PRESENCE_TITLE) } !is PromptResult.Success) return "cancelled"
        }
        indices = SeedWords.unpack(packed ?: return "failed")
      } finally {
        pin?.wipe()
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
          confirmCurrentPin(slot, Copy.FORGET_PIN_TITLE)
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

  // Second PIN, backup file and restore ------------------------------------------------------

  suspend fun setDuress(): String = flow.withLock { setDuressLocked() }

  private suspend fun setDuressLocked(): String {
    val open = session ?: return "failed"
    var pin: ByteArray? = null
    try {
      while (true) {
        val entered = askNewPin(Copy.DURESS_TITLE) ?: return "cancelled"
        pin = entered
        // The second persona has its own presence key; its public half is sealed into the slot.
        val presence = if (keys.hasScreenLock) keys.createPresenceKey(SlotLetter.B) else null
        try {
          counter.begin()
          withContext(Dispatchers.Default) { flows.sealDecoy(open, entered, presence, keys) }
          counter.succeeded()
          return "set"
        } catch (failure: KeyFailure) {
          // A PIN equal to the real one is refused with the same wording as a weak PIN.
          if (failure.code != KeyFailureCode.PinsEqual) return "failed"
          entered.wipe()
          pin = null
        }
      }
    } catch (failure: KeyFailure) {
      return "failed"
    } catch (failure: GeneralSecurityException) {
      return "failed"
    } catch (locked: LockedOutException) {
      return "failed"
    } finally {
      pin?.wipe()
    }
  }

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
          counter.succeeded()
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
    var pin: ByteArray? = null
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
      val entered = askNewPin() ?: return RestoreOutcome.Cancelled
      pin = entered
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
      pin?.wipe()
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
              pinConfirmation(Copy.GUARDED_PIN_TITLE, Copy.GUARDED_PIN_BODY)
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
              (confirmation as? Confirmation.Pin)?.pin?.wipe()
              return SignOutcome.Blocked(listOf(NOT_PAIRED))
            }
            // The pin the vault takes after the replacement is staged here, and applied only once the chain shows it.
            stageReplacement(open, input)?.let { refused ->
              (confirmation as? Confirmation.Pin)?.pin?.wipe()
              return refused
            }
            val signed = try {
              withContext(Dispatchers.Default) { open.sign(input, prepared.confirmDigest, confirmation, keys) }
            } catch (failure: SignFailure) {
              when (failure.code) {
                SignFailureCode.ConfirmationInvalid -> {
                  // A wrong PIN and a changed sheet look alike to the caller; only a changed sheet needs a new check.
                  if (confirmation is Confirmation.Pin && sameSheet(open, input, prepared.confirmDigest)) {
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
              (confirmation as? Confirmation.Pin)?.pin?.wipe()
            }
            if (confirmation is Confirmation.Pin) counter.succeeded()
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
          PromptResult.UsePin -> pinConfirmation()
          else -> null
        }
      }
    }
    return pinConfirmation()
  }

  private suspend fun pinConfirmation(title: String = Copy.SIGN_PIN_TITLE, body: String = Copy.SIGN_PIN_BODY): Confirmation? {
    val pad = openPad(PinPadSpec(title, body, if (vault.flags().passcode) PinKind.Passcode else PinKind.Digits))
    val unregister = register { pad.events.trySend(PinEvent.Cancel) }
    try {
      while (true) {
        when (val event = pad.events.receive()) {
          PinEvent.Cancel, PinEvent.Biometric -> return null
          is PinEvent.SwitchKind -> Unit
          is PinEvent.Submit -> {
            return try {
              counter.begin()
              Confirmation.Pin(event.pin)
            } catch (locked: LockedOutException) {
              event.pin.wipe()
              onMain { pad.render(lockedOutState()) }
              continue
            }
          }
        }
      }
    } finally {
      unregister()
      onMain { pad.dismiss() }
    }
  }

  // Erase ----------------------------------------------------------------------------------

  suspend fun erase(authWithPin: Boolean): Boolean = flow.withLock { eraseLocked(authWithPin) }

  private suspend fun eraseLocked(authWithPin: Boolean): Boolean {
    if (authWithPin) {
      val slot = session?.slot() ?: return false
      if (!confirmCurrentPin(slot, Copy.ERASE_PIN_TITLE)) return false
    } else if (keys.hasScreenLock) {
      val prompts = prompts() ?: return false
      if (onMain { prompts.deviceCredential(Copy.ERASE_TITLE) } !is PromptResult.Success) return false
    }
    lock()
    seeds.values.forEach { it.close() }
    seeds.clear()
    keys.deleteAll()
    vault.erase()
    return true
  }

  // Shared helpers ---------------------------------------------------------------------------

  private fun activity(): androidx.fragment.app.FragmentActivity? = currentActivity() as? androidx.fragment.app.FragmentActivity

  private fun requireActivity(): Activity = currentActivity() ?: error("No activity to show the screen in")

  private fun prompts(): Prompts? = activity()?.let(::Prompts)

  private suspend fun <T> onMain(block: suspend () -> T): T = withContext(Dispatchers.Main) { block() }

  private fun register(abort: () -> Unit): () -> Unit {
    aborts += abort
    return { aborts -= abort }
  }

  private suspend fun openPad(spec: PinPadSpec): PinPad = onMain { PinPad(requireActivity(), spec).also { it.show() } }

  /** A counted check of the current PIN by opening both slots again and comparing which one opened. */
  private suspend fun confirmCurrentPin(expected: SlotLetter, title: String): Boolean {
    val pin = askExistingPin(title) { entered -> verify(expected, entered) }
    pin?.wipe()
    return pin != null
  }

  private suspend fun verify(expected: SlotLetter, pin: ByteArray): Boolean {
    counter.begin()
    return try {
      val opened = openSession(pin)
      val matches = opened.slot() == expected
      opened.close()
      if (matches) counter.succeeded()
      matches
    } catch (failure: UnlockFailure) {
      false
    }
  }

  /**
   * Asks for the current PIN until [check] accepts it. The accepted PIN comes back to the
   * caller, who wipes it; null means the user cancelled.
   */
  private suspend fun askExistingPin(title: String, check: suspend (ByteArray) -> Boolean): ByteArray? {
    val passcode = vault.flags().passcode
    val pad = openPad(PinPadSpec(title, if (passcode) Copy.LOCK_PASSCODE else Copy.LOCK_PIN, if (passcode) PinKind.Passcode else PinKind.Digits))
    val unregister = register { pad.events.trySend(PinEvent.Cancel) }
    try {
      renderGate(pad)
      while (true) {
        when (val event = pad.events.receive()) {
          PinEvent.Cancel -> return null
          PinEvent.Biometric, is PinEvent.SwitchKind -> Unit
          is PinEvent.Submit -> {
            val accepted = try {
              onMain { pad.render(PadState.Unlocking) }
              check(event.pin)
            } catch (locked: LockedOutException) {
              event.pin.wipe()
              onMain { pad.render(lockedOutState()) }
              continue
            } catch (failure: UnlockFailure) {
              event.pin.wipe()
              onMain { pad.render(failedPadState(failure)) }
              continue
            }
            if (accepted) return event.pin
            event.pin.wipe()
            onMain { pad.render(if (counter.gate() is AttemptGate.LockedOut) lockedOutState() else PadState.Wrong(Copy.WRONG_PIN)) }
          }
        }
      }
    } finally {
      unregister()
      onMain { pad.dismiss() }
    }
  }

  /** Create and confirm a new PIN or passcode. Weak or mismatched entries are refused with the specified copy. */
  private suspend fun askNewPin(createTitle: String = Copy.CREATE_PIN_TITLE): ByteArray? {
    var kind = if (vault.flagsOrDefault().passcode) PinKind.Passcode else PinKind.Digits
    var pad = openPad(createSpec(createTitle, kind))
    val unregister = register { pad.events.trySend(PinEvent.Cancel) }
    try {
      var first: ByteArray? = null
      while (true) {
        when (val event = pad.events.receive()) {
          PinEvent.Cancel -> {
            first?.wipe()
            return null
          }
          PinEvent.Biometric -> Unit
          is PinEvent.SwitchKind -> {
            first?.wipe()
            first = null
            kind = event.kind
            onMain { pad.dismiss() }
            pad = openPad(createSpec(createTitle, kind))
          }
          is PinEvent.Submit -> {
            val entered = event.pin
            val held = first
            if (held == null) {
              when (PinRules.check(kind, entered)) {
                PinCheck.Valid -> {
                  first = entered
                  onMain { pad.setPrompt(Copy.CONFIRM_PIN_TITLE, Copy.CONFIRM_PIN_BODY) }
                }
                else -> {
                  val message = when (PinRules.check(kind, entered)) {
                    PinCheck.TooShort -> Copy.PASSCODE_SHORT
                    PinCheck.BadCharacters -> if (kind == PinKind.Passcode) Copy.PASSCODE_CHARS else Copy.WEAK_PIN
                    else -> Copy.WEAK_PIN
                  }
                  entered.wipe()
                  onMain { pad.render(PadState.Wrong(message)) }
                }
              }
            } else if (held.contentEquals(entered)) {
              entered.wipe()
              return held
            } else {
              entered.wipe()
              held.wipe()
              first = null
              onMain {
                pad.render(PadState.Wrong(Copy.PIN_MISMATCH))
                pad.setPrompt(createTitle, if (kind == PinKind.Passcode) Copy.CREATE_PASSCODE_BODY else Copy.CREATE_PIN_BODY)
              }
            }
          }
        }
      }
    } finally {
      unregister()
      onMain { pad.dismiss() }
    }
  }

  /** Create and confirm a backup password. [notice] explains why the previous one was refused. */
  private suspend fun askNewPassphrase(notice: String? = null): ByteArray? {
    val pad = openPad(PinPadSpec(Copy.BACKUP_TITLE, Copy.BACKUP_BODY, PinKind.Passcode))
    val unregister = register { pad.events.trySend(PinEvent.Cancel) }
    try {
      if (notice != null) onMain { pad.render(PadState.Wrong(notice)) }
      var first: ByteArray? = null
      while (true) {
        when (val event = pad.events.receive()) {
          PinEvent.Cancel -> {
            first?.wipe()
            return null
          }
          PinEvent.Biometric, is PinEvent.SwitchKind -> Unit
          is PinEvent.Submit -> {
            val entered = event.pin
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
                onMain { pad.setPrompt(Copy.BACKUP_CONFIRM_TITLE, Copy.BACKUP_CONFIRM_BODY) }
              } else {
                entered.wipe()
                onMain { pad.render(PadState.Wrong(problem)) }
              }
            } else if (held.contentEquals(entered)) {
              entered.wipe()
              return held
            } else {
              entered.wipe()
              held.wipe()
              first = null
              onMain {
                pad.render(PadState.Wrong(Copy.BACKUP_MISMATCH))
                pad.setPrompt(Copy.BACKUP_TITLE, Copy.BACKUP_BODY)
              }
            }
          }
        }
      }
    } finally {
      unregister()
      onMain { pad.dismiss() }
    }
  }

  /** Asks for the backup password until [check] accepts it; the accepted one comes back to be wiped. */
  private suspend fun askExistingPassphrase(check: suspend (ByteArray) -> Boolean): ByteArray? {
    val pad = openPad(PinPadSpec(Copy.RESTORE_TITLE, Copy.RESTORE_BODY, PinKind.Passcode))
    val unregister = register { pad.events.trySend(PinEvent.Cancel) }
    try {
      while (true) {
        when (val event = pad.events.receive()) {
          PinEvent.Cancel -> return null
          PinEvent.Biometric, is PinEvent.SwitchKind -> Unit
          is PinEvent.Submit -> {
            onMain { pad.render(PadState.Unlocking) }
            if (event.pin.isNotEmpty() && check(event.pin)) return event.pin
            event.pin.wipe()
            onMain { pad.render(PadState.Wrong(Copy.RESTORE_WRONG)) }
          }
        }
      }
    } finally {
      unregister()
      onMain { pad.dismiss() }
    }
  }

  private fun createSpec(title: String, kind: PinKind) =
    PinPadSpec(
      title = if (kind == PinKind.Passcode && title == Copy.CREATE_PIN_TITLE) Copy.CREATE_PASSCODE_TITLE else title,
      body = if (kind == PinKind.Passcode) Copy.CREATE_PASSCODE_BODY else Copy.CREATE_PIN_BODY,
      kind = kind,
      canSwitchKind = true,
    )

  private fun Vault.flagsOrDefault(): Vault.Flags = runCatching { flags() }.getOrDefault(Vault.Flags())

  private companion object {
    const val HANDLE_BYTES = 16
    const val NOT_PAIRED = "safe_not_paired"
    const val REPLACEMENT_ATTEMPTS = "replacement_attempts"
    const val AUTO_HIDE_MILLIS = 60_000L
    const val BACKUP_FILE_NAME = "vigil-backup.vigil"
    val CONFIRM_PREFIX = "VIGIL-CONFIRM-V1\n".toByteArray(Charsets.UTF_8)
  }
}
