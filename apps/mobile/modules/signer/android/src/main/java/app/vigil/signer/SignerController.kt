package app.vigil.signer

import android.app.Activity
import android.util.Log
import android.content.Context
import android.content.pm.PackageManager
import app.vigil.signer.BuildConfig
import app.vigil.signer.core.PlannedVault
import app.vigil.signer.core.BackupFailure
import app.vigil.signer.core.BookFailure
import app.vigil.signer.core.BookFlow
import app.vigil.signer.core.BookSection
import app.vigil.signer.core.BookStore
import app.vigil.signer.core.BookView
import app.vigil.signer.core.ChainCallData
import app.vigil.signer.core.ContextData
import app.vigil.signer.core.HeldSecret
import app.vigil.signer.core.StoreSeal
import app.vigil.signer.core.DelayReadsData
import app.vigil.signer.core.FeeFields
import app.vigil.signer.core.GuardianFailure
import app.vigil.signer.core.GuardianFailureCode
import app.vigil.signer.core.GuardianKeyRef
import app.vigil.signer.core.GuardianRequest
import app.vigil.signer.core.PairingSettings
import app.vigil.signer.core.RecoveredVaultData
import app.vigil.signer.core.RestoredWallets
import app.vigil.signer.core.ReleaseTicket
import app.vigil.signer.core.RequesterData
import app.vigil.signer.core.SlotPlanData
import app.vigil.signer.core.UnreadableDocument
import app.vigil.signer.core.ImportKeyText
import app.vigil.signer.core.DroppedWallet
import app.vigil.signer.core.PairKeyRef
import app.vigil.signer.core.WalletBook
import app.vigil.signer.core.WalletFailure
import app.vigil.signer.core.WalletFailureCode
import app.vigil.signer.core.WalletKindData
import app.vigil.signer.core.WalletLookup
import app.vigil.signer.core.WalletRow
import app.vigil.signer.core.WalletStorage
import app.vigil.signer.core.WalletsResult
import app.vigil.signer.core.VaultKey
import app.vigil.signer.core.VaultRole
import app.vigil.signer.core.asPairFailure
import app.vigil.signer.core.BackupFailureCode
import app.vigil.signer.core.Confirmation
import app.vigil.signer.core.CoreBackup
import app.vigil.signer.core.CoreSeed
import app.vigil.signer.core.CoreSession
import app.vigil.signer.core.FilterEntry
import app.vigil.signer.core.GuardianReplacement
import app.vigil.signer.core.HardwareFailure
import app.vigil.signer.core.KeyCore
import app.vigil.signer.core.KeyFailure
import app.vigil.signer.core.KdfParams
import app.vigil.signer.core.KeyFailureCode
import app.vigil.signer.core.PairFailure
import app.vigil.signer.core.PairFailureCode
import app.vigil.signer.core.VaultGuardian
import app.vigil.signer.core.PairingRules
import app.vigil.signer.core.Prepared
import app.vigil.signer.core.Provisioned
import app.vigil.signer.core.ReleaseFlow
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
import app.vigil.signer.hardware.SealedInstallFacts
import app.vigil.signer.hardware.DeviceIntegrityCheck
import app.vigil.signer.hardware.FileBlobs
import app.vigil.signer.hardware.HardwareLevel
import app.vigil.signer.hardware.KeystoreKeys
import app.vigil.signer.hardware.PromptResult
import app.vigil.signer.hardware.Prompts
import app.vigil.signer.hardware.SealedAttemptStore
import app.vigil.signer.hardware.Vault
import app.vigil.signer.logic.AttemptCounter
import app.vigil.signer.logic.SignFailureText
import app.vigil.signer.logic.AttemptGate
import app.vigil.signer.logic.ConfirmRoute
import app.vigil.signer.logic.AttemptSchedule
import app.vigil.signer.logic.BiometricSensor
import app.vigil.signer.logic.EraseGate
import app.vigil.signer.logic.EraseRoute
import app.vigil.signer.logic.DeviceIntegrity
import app.vigil.signer.logic.IntegrityCache
import app.vigil.signer.logic.IntentGate
import app.vigil.signer.logic.Encoding
import app.vigil.signer.logic.OutcomeKind
import app.vigil.signer.logic.LockedOutException
import app.vigil.signer.logic.ConfirmResult
import app.vigil.signer.logic.OwnPromptMarker
import app.vigil.signer.logic.PresenceRepair
import app.vigil.signer.logic.SecretOutcome
import app.vigil.signer.logic.SecretPurpose
import app.vigil.signer.logic.SecretStage
import app.vigil.signer.logic.StageKind
import app.vigil.signer.logic.SubmitLabel
import app.vigil.signer.logic.withWiped
import app.vigil.signer.logic.SeedWords
import app.vigil.signer.logic.WordLookup
import app.vigil.signer.logic.WordCheckFactory
import app.vigil.signer.logic.wipe
import app.vigil.signer.ui.ConfirmationSheet
import app.vigil.signer.ui.Copy
import app.vigil.signer.ui.FieldState
import app.vigil.signer.ui.HoldEvent
import app.vigil.signer.ui.HoldWindow
import app.vigil.signer.ui.ClipboardWipe
import app.vigil.signer.ui.SecretEncoding
import app.vigil.signer.ui.SecretEvent
import app.vigil.signer.ui.SecretWindow
import app.vigil.signer.ui.SecretWindowSpec
import app.vigil.signer.ui.PickerEvent
import app.vigil.signer.ui.SeedCheck
import app.vigil.signer.ui.SeedEvent
import app.vigil.signer.ui.CompareEvent
import app.vigil.signer.ui.ConfirmGuardian
import app.vigil.signer.ui.ImportKeyEvent
import app.vigil.signer.ui.ImportKeyWindow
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

/** How a guardian transaction or release answer ended. */
sealed interface GuardianOutcome {
  class Signed(val signature: ByteArray) : GuardianOutcome

  class Answered(val parts: List<String>) : GuardianOutcome

  data object Rejected : GuardianOutcome

  data class Blocked(val reasons: List<String>) : GuardianOutcome

  /** The Delay's counters moved since they were read: read again. */
  data object Stale : GuardianOutcome

  data object Failed : GuardianOutcome
}

class SignerUnavailable : Exception("The key functions are not part of this build")

/**
 * Every flow that touches a key, a PIN or a recovery word. JavaScript starts a flow and gets an
 * outcome back; the screens, the buffers and the Rust session stay in here. One flow runs at a
 * time, and [lock] interrupts whichever is open.
 */
/** How importing the phrase on the page ended. */
sealed interface PhraseImport {
  data class Imported(val handle: String) : PhraseImport

  /** The words do not make a valid phrase; the field has said so. */
  data object Invalid : PhraseImport

  /** There was nothing to import: no field, or a phrase not yet complete. */
  data object Cancelled : PhraseImport
}

class SignerController(
  private val context: Context,
  private val currentActivity: () -> Activity?,
  private val keyCore: KeyCore?,
  private val documents: Documents,
  /** Marks the system prompts this controller opens, so they start no auto-lock. */
  private val marker: OwnPromptMarker = OwnPromptMarker { SystemClock.elapsedRealtime() },
) : SecretHost, PhraseHost {
  private val keys = KeystoreKeys(context)
  private val files = FileBlobs(File(context.noBackupFilesDir, "vigil"))
  private val wrapper by lazy { keys.wrapper() }
  private val vault by lazy { Vault(files, wrapper) }
  // Apart from the vault's directory, so erasing the wallet does not make the device warning show again.
  private val installFacts by lazy { SealedInstallFacts(FileBlobs(File(context.noBackupFilesDir, "vigil-install")), wrapper) }
  private val counter by lazy { AttemptCounter(SealedAttemptStore(files, wrapper), core.attempts, DeviceBootClock(context)) }
  private val flows by lazy { WalletFlows(vault, counter) }
  private val seeds = HashMap<String, CoreSeed>()
  private val flow = Mutex()
  private val aborts = LinkedHashSet<() -> Unit>()
  private val hideHooks = LinkedHashSet<() -> Unit>()
  private val random = SecureRandom()
  private var session: CoreSession? = null
  private var walletBook: WalletBook? = null

  /** The list a restored backup carried, kept until the restored persona's first open creates its list. */

  private val wallets: WalletBook
    get() = walletBook ?: throw WalletFailure(WalletFailureCode.Locked)

  /** Signing needs the list the stored one resolves to; one that cannot be had is a signing failure, not a crash. */
  private fun signingList(): ByteArray =
    try {
      wallets.signingList()
    } catch (failure: WalletFailure) {
      throw SignFailure(SignFailureCode.Locked)
    }

  /** A backup is made from the stored list only: one made from the in-memory fallback would leave wallets out of the file. */
  private fun backupList(): ByteArray =
    try {
      wallets.backupList()
    } catch (failure: WalletFailure) {
      throw SignFailure(SignFailureCode.Locked)
    }

  /** Called after every stored change to the wallet list; set by the module. */
  var onWalletsChanged: (List<DroppedWallet>) -> Unit = { }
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

  // The phrase typed on the import page ------------------------------------------------------

  private var phraseSource: PhraseSource? = null

  override val lookup: WordLookup
    get() = words

  override fun attachPhrase(source: PhraseSource) {
    phraseSource = source
  }

  override fun detachPhrase(source: PhraseSource) {
    if (phraseSource === source) phraseSource = null
  }

  /**
   * Takes the words typed on the page as a seed. A phrase whose checksum fails is shown as such in
   * the field itself; JavaScript only learns that it was not accepted, never which word.
   */
  suspend fun importPhrase(): PhraseImport = flow.withLock {
    val source = phraseSource ?: return@withLock PhraseImport.Cancelled
    val packed = source.takePacked() ?: return@withLock PhraseImport.Cancelled
    try {
      val handle = remember(core.seedFromWordIndices(packed))
      source.wipe()
      PhraseImport.Imported(handle)
    } catch (failure: KeyFailure) {
      if (failure.code != KeyFailureCode.InvalidChecksum && failure.code != KeyFailureCode.InvalidWordCount) throw failure
      source.showChecksumError()
      PhraseImport.Invalid
    } finally {
      packed.wipe()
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

  suspend fun provision(handle: String): ProvisionOutcome = flow.withLock { provisionLocked(handle) }

  private suspend fun provisionLocked(handle: String): ProvisionOutcome {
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
        core.provision(seed, entered, params, presenceA, presenceB, keys)
      }
    }
  }

  /** Creates the slot keys, lets [derive] build the sealed blobs, stores them and opens the session. */
  private suspend fun installKeys(
    password: ByteArray,
    backupFile: ByteArray?,
    restoredList: ByteArray? = null,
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
      val derived = withContext(Dispatchers.Default) { derive(params, presence?.get(0), presence?.get(1)) }
      // The restored names go into the store that is written with the keys, or the restore fails: they never wait in memory.
      val provisioned = if (restoredList == null) derived else withContext(Dispatchers.Default) { withRestoredList(derived, password, restoredList) }
      vault.writeProvisioned(provisioned, ByteArray(BioBlob.SIZE).also(random::nextBytes), backupFile)
      vault.writeFlags(Vault.Flags())
      counter.initialize()
      adopt(openSession(password))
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
    } catch (failure: WalletFailure) {
      cleanUpProvisioning()
      ProvisionOutcome.Failed("internal")
    } catch (failure: BookFailure) {
      cleanUpProvisioning()
      ProvisionOutcome.Failed("internal")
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
    // A change to the enrolled biometrics asks for the password until one is typed.
    return counter.passwordRequired() || runCatching { vault.flags().biometricsChanged }.getOrDefault(false)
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
    vault.writeFlags(flags.copy(biometricEnrolled = false, biometricsChanged = true, biometricsOffByChange = true))
  }

  /** Whether the enrolled biometrics changed since the password last opened the wallet. */
  fun biometricsChanged(): Boolean {
    dropChangedBiometrics()
    return runCatching { vault.flags().biometricsChanged }.getOrDefault(false)
  }

  /** Whether biometrics are off because they changed, until they are turned on again. */
  fun biometricsOffByChange(): Boolean {
    dropChangedBiometrics()
    return runCatching { vault.flags().biometricsOffByChange }.getOrDefault(false)
  }

  /** Free tries left before the first wait, told only when few remain. */
  fun triesLeft(): Int? = runCatching { AttemptSchedule.triesLeftBeforeWait(counter.failedAttempts) }.getOrNull()

  /** The phone's biometric sensor, named only so the app can label the button. */
  fun biometricKind(): String {
    val packages = context.packageManager
    return BiometricSensor.of(
      hasFingerprint = packages.hasSystemFeature(PackageManager.FEATURE_FINGERPRINT),
      hasFace = packages.hasSystemFeature(FEATURE_FACE),
    ).wire
  }

  /** The device-warning signal set the person has been told about, from the install-level record. */
  fun deviceFactsLoad(): Int? = installFacts.warningSeen()

  fun deviceFactsSave(signalSet: Int) = installFacts.saveWarningSeen(signalSet)

  // The password has opened the wallet, so the lock screen's note about changed biometrics is done.
  private fun clearChangedNotice() {
    val flags = runCatching { vault.flags() }.getOrNull() ?: return
    if (flags.biometricsChanged) vault.writeFlags(flags.copy(biometricsChanged = false))
  }

  private suspend fun openSession(password: ByteArray): CoreSession {
    val (slotA, slotB) = vault.slots()
    return withContext(Dispatchers.Default) { core.unlock(password, slotA, slotB, keys) }
  }

  /** [provisioned] with the real persona's store holding [restored] as its wallet list. The session lives only in here. */
  private fun withRestoredList(provisioned: Provisioned, password: ByteArray, restored: ByteArray): Provisioned =
    core.unlock(password, provisioned.slotA, provisioned.slotB, keys).use { open ->
      if (open.slot() != SlotLetter.A) throw KeyFailure(KeyFailureCode.Internal)
      val sealed = RestoredWallets.seal(
        sealedStore = provisioned.storeA,
        restored = restored,
        emptyBook = core.book.empty(),
        open = open::storeOpen,
        createList = { book, list -> open.walletListCreate(book, list).list },
        seal = open::storeSeal,
      )
      Provisioned(provisioned.slotA, provisioned.slotB, sealed, provisioned.storeB, provisioned.installSalt, provisioned.filter)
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
      adopt(withContext(Dispatchers.Default) { core.unlockWithKeys(keyA, keyB, slotA, slotB) })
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

  override fun score(password: ByteArray): Int = runCatching { core.passwordScore(password) }.getOrDefault(0)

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
      SecretPurpose.BackupFile -> if (session != null) stageBackup(secret) else SecretOutcome.Failed
      SecretPurpose.ConfirmSet -> confirmStaged(secret)
      // A replacement arrives through replacePassword, with both passwords at once.
      SecretPurpose.Replace -> SecretOutcome.Failed
      SecretPurpose.Erase -> eraseWithPassword(secret)
      SecretPurpose.Confirm -> confirmWithPassword(secret)
      // A signature is confirmed in the signing sheet, never from a screen JavaScript draws.
      SecretPurpose.SignFallback -> SecretOutcome.Failed
      // A key is typed only in the native window, never in a field a screen draws.
      SecretPurpose.ImportKey -> SecretOutcome.Failed
    }

  private suspend fun unlockWithPassword(password: ByteArray): SecretOutcome {
    if (session != null) return SecretOutcome.Failed
    return when (val result = withContext(Dispatchers.Default) { flows.unlockWithPassword(core, password, keys) }) {
      is WalletFlows.PasswordUnlock.Opened -> {
        adopt(result.session)
        mustSetPassword = result.mustSetPassword
        clearChangedNotice()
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

  /**
   * Keeps a backup password typed on the save page for the save that follows. Characters outside
   * 7-bit ASCII arrive as nothing and, like a password the core would refuse, read as weak.
   */
  private suspend fun stageBackup(secret: ByteArray): SecretOutcome {
    if (secret.isEmpty() || !withContext(Dispatchers.Default) { core.passphraseAcceptable(secret) }) return SecretOutcome.Weak
    stage.stageConfirmed(StageKind.Backup, secret.copyOf())
    return SecretOutcome.Done
  }

  /** Changes the open persona's password with the current one and the new one a field collected. */
  override suspend fun replacePassword(current: ByteArray, next: ByteArray): SecretOutcome =
    flow.withLock {
      withWiped(current) { old ->
        withWiped(next) { fresh ->
          val open = session ?: return@withWiped SecretOutcome.Failed
          try {
            val outcome = withContext(Dispatchers.Default) { flows.changePassword(core, open, old, fresh, keys) }
            if (outcome == SecretOutcome.Done) mustSetPassword = false
            outcome
          } catch (unavailable: SignerUnavailable) {
            SecretOutcome.Failed
          } catch (failure: KeyFailure) {
            SecretOutcome.Failed
          } catch (failure: GeneralSecurityException) {
            SecretOutcome.Failed
          }
        }
      }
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
      // Only a session an old PIN opened changes its secret without the current one; the core checks that too.
      val outcome = withContext(Dispatchers.Default) { flows.changePassword(core, open, null, it, keys) }
      if (outcome == SecretOutcome.Done) mustSetPassword = false
      outcome
    }
  }

  /** A counted check that [password] opens the slot that is open now, changing nothing. */
  private suspend fun confirmWithPassword(password: ByteArray): SecretOutcome {
    val slot = session?.slot() ?: return SecretOutcome.Failed
    return withContext(Dispatchers.Default) { flows.verifyPassword(core, slot, password, keys) }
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

  /** A page that staged a backup password is gone before the save used it. */
  override fun discardStaged() {
    if (stage.kind == StageKind.Backup) stage.clear()
  }

  /** Runs [hide] when the app leaves the foreground, until the returned handle is called. */
  override fun onHide(hide: () -> Unit): () -> Unit {
    hideHooks += hide
    return { hideHooks -= hide }
  }

  fun lock() {
    walletBook?.close()
    walletBook = null
    discardImport()
    session?.close()
    session = null
    mustSetPassword = false
    stage.clear()
    storeToken = null
    books?.cancel()
    books = null
    ticket?.close()
    ticket = null
    abortOpenScreens()
  }

  /** Ends every flow that waits on a native window; each one answers as if the person cancelled. */
  fun abortOpenScreens() {
    aborts.toList().forEach { it() }
  }

  // Biometrics -----------------------------------------------------------------------------

  suspend fun enrolBiometrics(): String = flow.withLock { enrolBiometricsLocked() }

  private suspend fun enrolBiometricsLocked(): String {
    val open = session ?: return "unavailable"
    val prompts = prompts() ?: return "unavailable"
    if (!prompts.biometricsEnrolled) return "unavailable"
    if (!askCurrentPassword(open.slot(), Copy.BIOMETRIC_ENROL_TITLE)) return "cancelled"
    // One enrolment per install: the other slot's half is replaced with random bytes, as on iOS. Keeping
    // it would let slot A, which the core tries first, open the real wallet by biometrics for both personas.
    keys.createBioKey()
    val kek = open.biometricKey()
    val plaintext = BioBlob.enrolment(open.slot(), kek, random::nextBytes)
    return try {
      val cipher = keys.bioCipher(Cipher.ENCRYPT_MODE, null) ?: throw HardwareFailure(app.vigil.signer.core.HardwareFailureCode.Unavailable)
      val sealedPrompt = onMain { prompts.biometricCipher(Copy.BIOMETRIC_ENROL_TITLE, "", Copy.CANCEL, cipher) }
      if (sealedPrompt !is PromptResult.Success) return "cancelled"
      val sealed = sealedPrompt.value.let { it.iv + it.doFinal(plaintext) }
      vault.writeBioBlob(BioBlob.compose(sealed, ByteArray(BioBlob.SIZE - BioBlob.SEALED_BYTES).also(random::nextBytes)))
      vault.writeFlags(vault.flags().copy(biometricEnrolled = true, biometricsChanged = false, biometricsOffByChange = false))
      "enrolled"
    } finally {
      kek.wipe()
      plaintext.wipe()
    }
  }

  /**
   * One ciphertext holds both slots' keys, so turning biometrics off drops the key and the file
   * for both personas, after the open persona's password; the other persona simply falls back to its
   * password. The flag is shared, so it says nothing about which persona was enrolled.
   */
  suspend fun disableBiometrics(): String = flow.withLock {
    val open = session ?: return@withLock "failed"
    if (!askCurrentPassword(open.slot(), Copy.BIOMETRIC_DISABLE_TITLE)) return@withLock "cancelled"
    keys.deleteBioKey()
    vault.writeBioBlob(ByteArray(BioBlob.SIZE).also(random::nextBytes))
    // Written off at once, so the missing key is not read later as a change in the enrolled biometrics.
    vault.writeFlags(vault.flags().copy(biometricEnrolled = false, biometricsOffByChange = false))
    "disabled"
  }

  // Password change and recovery phrase -------------------------------------------------------

  /** The current password, then a new one and its repeat, all in native windows. */
  suspend fun changePassword(): String = flow.withLock { changePasswordLocked() }

  private suspend fun changePasswordLocked(): String {
    val open = session ?: return "failed"
    val current = askCurrentPasswordKept(open.slot(), Copy.PASSWORD_CHANGE_TITLE) ?: return "cancelled"
    return withWiped(current) { changeFrom(open, it) }
  }

  private suspend fun changeFrom(open: CoreSession, current: ByteArray): String {
    var notice: String? = null
    while (true) {
      val next = askNewPassword(Copy.PASSWORD_CHANGE_TITLE, "", Copy.PASSWORD_NEW, Copy.PASSWORD_REPEAT, notice = notice) ?: return "cancelled"
      val outcome = withWiped(next) { withContext(Dispatchers.Default) { flows.changePassword(core, open, current, it, keys) } }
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
      } while (event == SeedEvent.CheckMyWords && !checked)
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

  // Runs under the same lock as the wallet-list writes: it reads the stored document and writes it back, so a
  // removal or import running beside it would otherwise be overwritten with the list from before.
  suspend fun sealStore(token: String, documentBase64: String) {
    val open = session ?: throw KeyFailure(KeyFailureCode.Locked)
    val current = storeToken
    if (current == null || !java.security.MessageDigest.isEqual(current.toByteArray(), token.toByteArray())) {
      throw KeyFailure(KeyFailureCode.Locked)
    }
    val incoming = Encoding.base64(documentBase64) ?: throw KeyFailure(KeyFailureCode.Internal)
    var pair: Pair<ByteArray, ByteArray>? = null
    try {
      // What the app sends never decides who this phone is paired with or which vaults it recognises.
      // The pair is opened once: the write reuses what the read just opened, under the same lock.
      StoreSeal.seal(flow, { vault.stores().also { pair = it }.let { open.storeOpen(if (open.slot() == SlotLetter.A) it.first else it.second) } }, incoming) { document ->
        vault.writeStore(open.slot(), open.storeSeal(document), pair)
      }
    } catch (unreadable: UnreadableDocument) {
      throw KeyFailure(KeyFailureCode.Internal)
    } finally {
      incoming.wipe()
      pair?.let { it.first.wipe(); it.second.wipe() }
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
      val previous = Encoding.base64(BookSection.inserts(document)) ?: throw KeyFailure(KeyFailureCode.Internal)
      val inserts = installAlerts.updateFilter(open, previous, own)
      try {
        val book = when (val stored = BookSection.read(document)) {
          is BookSection.Stored.Book -> stored.book
          BookSection.Stored.Nothing -> core.book.empty()
          // The inserts of a persona whose record has not converted stay where the record keeps them.
          else -> throw KeyFailure(KeyFailureCode.NotAvailable)
        }
        val updated = BookSection.write(document, book, Encoding.toBase64(inserts))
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

  // The pairing book and the vaults this phone recognises -------------------------------------

  private var books: BookFlow? = null

  /** The release request a guardian read last; only its ticket can be answered, once. */
  private var ticket: ReleaseTicket? = null

  /**
   * The open persona's book, read from its sealed document. A section from before the book that has not converted,
   * or one that cannot be read, is no book: every pairing step then fails instead of starting from an empty one.
   */
  private fun bookStore(open: CoreSession) = object : BookStore {
    override fun read(): ByteArray {
      val document = try {
        openOwnStore(open)
      } catch (failure: KeyFailure) {
        throw PairFailure(PairFailureCode.Internal)
      }
      return try {
        when (val stored = BookSection.read(document)) {
          is BookSection.Stored.Book -> stored.book
          BookSection.Stored.Nothing -> core.book.empty()
          is BookSection.Stored.Record, BookSection.Stored.Unreadable -> throw PairFailure(PairFailureCode.NotAvailable)
        }
      } finally {
        document.wipe()
      }
    }

    override fun write(book: ByteArray) {
      val document = openOwnStore(open)
      try {
        val stored = BookSection.read(document)
        if (stored is BookSection.Stored.Record || stored == BookSection.Stored.Unreadable) throw PairFailure(PairFailureCode.NotAvailable)
        val updated = BookSection.write(document, book, BookSection.inserts(document))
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

  private fun bookFlow(): BookFlow {
    val open = session ?: throw PairFailure(PairFailureCode.Locked)
    return books ?: BookFlow(core.book, open, bookStore(open)).also { books = it }
  }

  private fun releaseFlow(): ReleaseFlow {
    val open = session ?: throw PairFailure(PairFailureCode.Locked)
    return ReleaseFlow(core.book, open, bookStore(open))
  }

  /**
   * Runs once a persona opens. A slot from an older version gets its guardian entropy and a section from before the
   * book is converted, both in one sealed write. A record that does not convert stays as it is, and [bookHealth]
   * says so; it is never replaced by an empty book.
   */
  private fun migrate(open: CoreSession) {
    val migrated = open.migratedSlot()
    val document = openOwnStore(open)
    try {
      val converted = when (val stored = BookSection.read(document)) {
        is BookSection.Stored.Book, BookSection.Stored.Unreadable -> null
        BookSection.Stored.Nothing -> BookSection.write(document, core.book.empty(), "")
        is BookSection.Stored.Record -> {
          val accounts = open.ownerAccountAddresses()
          try {
            BookSection.write(document, core.book.fromRecordJson(stored.json, accounts), BookSection.inserts(document))
          } catch (unconverted: BookFailure) {
            null
          }
        }
      }
      // The list is made in the same sealed write as the book, once, at a persona's first open.
      val next = withNewWalletList(open, converted ?: document) ?: converted
      if (next !== converted) converted?.wipe()
      if (migrated == null && next == null) return
      val store = open.storeSeal(next ?: document)
      if (migrated == null) {
        vault.writeStore(open.slot(), store)
      } else {
        vault.writePersona(open.slot(), migrated, store)
      }
      next?.wipe()
    } finally {
      document.wipe()
    }
  }

  /** [document] with a fresh wallet list when it has a readable book and no list yet; null when nothing is to be added. */
  private fun withNewWalletList(open: CoreSession, document: ByteArray): ByteArray? {
    if (BookSection.wallets(document) != BookSection.StoredWallets.Absent) return null
    val book = (BookSection.read(document) as? BookSection.Stored.Book)?.book ?: return null
    val created = try {
      open.walletListCreate(book, null)
    } catch (failure: WalletFailure) {
      return null
    }
    return BookSection.write(document, book, BookSection.inserts(document), created.list)
  }

  /** Opens [open] as the session and brings its stored state up to date. */
  private fun adopt(open: CoreSession) {
    session = open
    try {
      migrate(open)
    } catch (failure: KeyFailure) {
      // An unlock is not undone by a migration that could not be written; it runs again at the next unlock.
    } catch (failure: GeneralSecurityException) {
      // As above.
    }
    walletBook = WalletBook(core.wallets, open, walletStorage(open), owners = ::ownerAccounts, onChanged = { onWalletsChanged(it) })
    try {
      wallets.open()
    } catch (failure: KeyFailure) {
      // The list is read again at the next unlock; until then the wallets call reports it unreadable.
    } catch (failure: WalletFailure) {
      // As above.
    } catch (failure: GeneralSecurityException) {
      // As above.
    }
  }

  /** 'ok', or 'conversion_failed' while a record from before the book has not converted. */
  fun bookHealth(): String {
    val open = session ?: throw KeyFailure(KeyFailureCode.Locked)
    val document = openOwnStore(open)
    return try {
      when (BookSection.read(document)) {
        is BookSection.Stored.Book, BookSection.Stored.Nothing -> "ok"
        else -> "conversion_failed"
      }
    } finally {
      document.wipe()
    }
  }

  /** What the book says this persona is paired with. Public data only. */
  fun pairings(): BookView = bookFlow().view()

  fun walletOfAccount(index: UInt): UInt? = walletBook?.walletOfAccount(index)

  /** `[0]` when wallet account 0 is kept as the guardian key of an older guardian install. */
  fun reservedAccounts(): List<Int> {
    val open = session ?: throw KeyFailure(KeyFailureCode.Locked)
    return if (open.reservesAccountZero()) listOf(0) else emptyList()
  }

  fun vaultLimits(): Pair<Int, Int> = core.book.maxOwnedVaults() to core.book.maxGuardedVaults()

  /** Every read of one chain's vault cycle: always the same number of slots, pads where the book has no vault. */
  fun slotPlan(chainId: ULong): SlotPlanData {
    val open = session ?: throw PairFailure(PairFailureCode.Locked)
    val book = bookStore(open).read()
    return try {
      core.book.slotPlan(book, chainId)
    } catch (failure: BookFailure) {
      throw failure.asPairFailure()
    }
  }

  /** The 64 guardian key addresses, whose nonces and balances the app reads before a guardian pairing. */
  fun guardianKeyAddresses(): List<String> {
    val open = session ?: throw KeyFailure(KeyFailureCode.Locked)
    return (0 until GUARDIAN_KEYS).map { open.guardianAddress(GuardianKeyRef.Tree(it)) }
  }

  fun pairBeginMain(wallet: UInt, label: String, ownerName: String, settings: PairingSettings) {
    val list = try {
      wallets.storedList()
    } catch (failure: WalletFailure) {
      throw PairFailure(PairFailureCode.NotAvailable)
    }
    bookFlow().beginMain(list, wallet, label, ownerName, settings)
  }

  /**
   * Guardian side. The guardian words are shown and checked first if they never were, because a guardian whose
   * words are lost cannot stop a withdrawal from a new phone. Returns false when the user left the words window.
   */
  suspend fun pairBeginGuardian(label: String, usedOnChain: List<Boolean>): Boolean {
    if (!guardianWordsChecked()) {
      val result = flow.withLock { guardianWordsLocked(showWords = true) }
      if (result != "checked") return false
    }
    bookFlow().beginGuardian(label, usedOnChain)
    return true
  }

  /** Owner: pairs the guardian that is to take over a vault, with the terms of the pairing that holds it. */
  fun pairBeginReplacement(vault: VaultKey, label: String) = bookFlow().beginReplacement(vault, label, walletLookup)

  fun pairFrames(): List<String> = bookFlow().frames()

  fun pairAccept(parts: List<String>) = bookFlow().accept(parts)

  /**
   * Shows the six digits in a native window and returns the new pairing's id once the user says they match. The
   * digits never reach JavaScript, and neither does a way to confirm: only a tap in the window can.
   */
  suspend fun pairCompare(): ByteArray? =
    bookFlow().compare { digits ->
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

  fun pairPlan(pairing: ByteArray, salt: ByteArray): List<String> = bookFlow().plan(pairing, salt)

  fun pairJoin(pairing: ByteArray, parts: List<String>): VaultPin = bookFlow().join(pairing, parts)

  fun pairJoinMoved(pairing: ByteArray, parts: List<String>, snapshot: List<ByteArray>): VaultPin =
    bookFlow().joinMoved(pairing, parts, snapshot)

  /** Owner: hands a vault whose guardian was just replaced to the new guardian. */
  fun pairMove(vault: VaultKey): List<String> = bookFlow().moveFrame(vault)

  /** Guardian: shows a vault this phone guards as a code the owner can scan again. */
  fun pairVaultCode(vault: VaultKey): List<String> = bookFlow().vaultCode(vault)

  fun pairCancel() {
    books?.cancel()
  }

  /** Owner: the frame that asks the guardian to co-sign [tx], carrying this phone's own signature. */
  fun pairRelease(chainId: ULong, tx: VaultRequest.Safe, ownerSignature: ByteArray): List<String> =
    releaseFlow().request(chainId, tx, ownerSignature)

  /** Owner: the guardian's signature over [tx], if the frame is for exactly that transaction. */
  fun pairReleaseAccept(chainId: ULong, tx: VaultRequest.Safe, parts: List<String>): ByteArray =
    releaseFlow().accept(chainId, tx, parts)

  /** Guardian: reads a request and keeps its ticket here; the app gets what the request asks for. */
  fun pairReleaseRead(parts: List<String>): ReleaseTicket {
    val read = releaseFlow().read(parts)
    ticket?.close()
    ticket = read
    return read
  }

  /**
   * Guardian: signs the release it read last, after the user confirms it in the signing sheet, and returns the frame
   * that carries the signature back. [replace] is set when the release replaces this guardian; the core rebuilds it.
   */
  suspend fun pairReleaseApprove(vault: VaultKey, replace: VaultRequest.ReplaceGuardian?): GuardianOutcome =
    flow.withLock {
      val open = session ?: return@withLock GuardianOutcome.Failed
      val read = ticket ?: return@withLock GuardianOutcome.Failed
      if (read.vault.chainId != vault.chainId || !read.vault.safe.equals(vault.safe, ignoreCase = true)) return@withLock GuardianOutcome.Failed
      val store = bookStore(open)
      val book = try {
        store.read()
      } catch (failure: PairFailure) {
        return@withLock GuardianOutcome.Failed
      }
      val rebuilt = try {
        replace?.let { PairingRules.replaceable(it, vault.chainId, core.book.view(book)) }
      } catch (refused: PairFailure) {
        return@withLock GuardianOutcome.Blocked(listOf(NOT_PAIRED))
      }
      val request = try {
        open.guardianRelease(book, read, vault.chainId, rebuilt)
      } catch (failure: GuardianFailure) {
        return@withLock GuardianOutcome.Failed
      }
      request.use {
        when (val signed = guardianSheet(open, book, it)) {
          is GuardianOutcome.Signed -> {
            // The pin the vault takes once the replacement runs is staged before the answer leaves this phone.
            if (rebuilt != null) {
              try {
                val after = open.replacement(vault.chainId, rebuilt).after
                bookFlow().stageReplacement(VaultPin(VaultRole.Guardian, vault.chainId, after.safe, after.delay, after.canceller, after.guardian, after.owner), rebuilt.safeNonce)
              } catch (refused: PairFailure) {
                return@withLock GuardianOutcome.Blocked(listOf(if (refused.code == PairFailureCode.AttemptsExhausted) REPLACEMENT_ATTEMPTS else NOT_PAIRED))
              } catch (refused: SignFailure) {
                return@withLock GuardianOutcome.Blocked(listOf(NOT_PAIRED))
              }
            }
            val parts = try {
              releaseFlow().answer(read, signed.signature)
            } catch (failure: PairFailure) {
              return@withLock GuardianOutcome.Failed
            } finally {
              signed.signature.wipe()
            }
            ticket = null
            read.close()
            GuardianOutcome.Answered(parts)
          }
          else -> signed
        }
      }
    }

  /** The two Delay reads a cancel is built from, for a vault this persona guards. */
  fun guardianCancelReads(vault: VaultKey): List<ChainCallData> {
    val open = session ?: throw PairFailure(PairFailureCode.Locked)
    val book = bookStore(open).read()
    return try {
      core.book.delayNonceReads(book, vault)
    } catch (failure: BookFailure) {
      throw failure.asPairFailure()
    }
  }

  /**
   * Guardian: stops every queued withdrawal of [vault] up to [newTxNonce]. The core checks the number against the
   * Delay's own counters in [reads] and builds the transaction from the pin; the app gives only the fees.
   */
  suspend fun guardianCancel(vault: VaultKey, newTxNonce: String, reads: DelayReadsData, fee: FeeFields): GuardianOutcome =
    guardianTransaction { open, book -> open.guardianCancel(book, vault, newTxNonce, reads, fee) }

  /** Guardian: the guardian address's balance, less the fee, to wallet account [toAccount] of this persona. */
  suspend fun guardianSweep(vault: VaultKey, toWallet: UInt, balance: String, fee: FeeFields): GuardianOutcome {
    // The core refuses a wallet that is not a signing derived one, including account 0 while it guards.
    val list = try {
      wallets.storedList()
    } catch (failure: WalletFailure) {
      return GuardianOutcome.Failed
    }
    return guardianTransaction { open, book -> open.guardianSweep(book, vault, list, toWallet, balance, fee) }
  }

  private suspend fun guardianTransaction(build: (CoreSession, ByteArray) -> GuardianRequest): GuardianOutcome =
    flow.withLock {
      val open = session ?: return@withLock GuardianOutcome.Failed
      val book = try {
        bookStore(open).read()
      } catch (failure: PairFailure) {
        return@withLock GuardianOutcome.Failed
      }
      val request = try {
        build(open, book)
      } catch (failure: GuardianFailure) {
        return@withLock when (failure.code) {
          GuardianFailureCode.NotPaired -> GuardianOutcome.Blocked(listOf(NOT_PAIRED))
          GuardianFailureCode.NonceOutOfRange -> GuardianOutcome.Stale
          GuardianFailureCode.BalanceTooLow -> GuardianOutcome.Blocked(listOf(BALANCE_TOO_LOW))
          else -> GuardianOutcome.Failed
        }
      }
      request.use { guardianSheet(open, book, it) }
    }

  /** The signing sheet for a guardian request, confirmed with the password as every vault change is. */
  private suspend fun guardianSheet(open: CoreSession, book: ByteArray, request: GuardianRequest): GuardianOutcome {
    val context = ContextData(RequesterData.Wallet, emptyList(), emptyList(), null, null)
    val prepared = try {
      withContext(Dispatchers.Default) { open.guardianPrepare(request, emptyList(), context) }
    } catch (failure: SignFailure) {
      return if (failure.code == SignFailureCode.Refused || failure.code == SignFailureCode.Blocked) {
        GuardianOutcome.Blocked(failure.reasons)
      } else {
        GuardianOutcome.Failed
      }
    }
    if (prepared.outcome == OutcomeKind.Blocked) return GuardianOutcome.Blocked(prepared.sheet.codes)
    val sheet = onMain { ConfirmationSheet(requireActivity(), prepared.sheet, prepared.outcome).also { it.show() } }
    val unregister = register { sheet.events.trySend(SheetEvent.Reject) }
    try {
      while (true) {
        when (sheet.events.receive()) {
          is SheetEvent.Pick -> continue
          SheetEvent.Reject -> return GuardianOutcome.Rejected
          SheetEvent.RequestPresence -> {
            val confirmation = passwordConfirmation(Copy.PASSWORD_GUARDED_TITLE, Copy.PASSWORD_GUARDED_BODY)
            if (confirmation == null) {
              onMain { sheet.presenceCancelled() }
              continue
            }
            onMain { sheet.presenceConfirmed() }
            val signed = try {
              withContext(Dispatchers.Default) {
                open.guardianSign(book, request, emptyList(), context, prepared.confirmDigest, confirmation, keys)
              }
            } catch (failure: SignFailure) {
              when (failure.code) {
                SignFailureCode.ConfirmationInvalid -> {
                  onMain { sheet.signingFailed(signFailureMessage(failure.code, confirmation)) }
                  continue
                }
                SignFailureCode.Refused, SignFailureCode.Blocked -> return GuardianOutcome.Blocked(failure.reasons)
                else -> {
                  onMain { sheet.signingFailed(signFailureMessage(failure.code, confirmation)) }
                  continue
                }
              }
            } finally {
              confirmation.password.wipe()
            }
            counter.passwordSucceeded()
            onMain { sheet.signed() }
            return GuardianOutcome.Signed(signed)
          }
        }
      }
    } finally {
      unregister()
      onMain { sheet.dismiss() }
    }
  }

  /** The app's reads show this vault as pinned and the core agrees: its provisional pin becomes permanent. */
  fun pairVerified(vault: VaultKey, snapshot: List<ByteArray>) = bookFlow().verified(vault, snapshot)

  /** The app's reads show one of the staged replacements of this vault and the core agrees: it is applied. */
  fun pairReplaced(vault: VaultKey, snapshot: List<ByteArray>) = bookFlow().replaced(vault, snapshot)

  /**
   * A vault found again from the seed is pinned, so the core applies its vault rules to it. The user vouches for the
   * other key in a native window the app cannot answer, unless a pairing in the book vouches for it already.
   */
  suspend fun pairRecover(vault: RecoveredVaultData, snapshot: List<ByteArray>): Boolean = flow.withLock {
    val other = if (vault.role == VaultRole.Owner) vault.config.guardian else vault.config.owner
    val words = if (vault.role == VaultRole.Owner) GuardianWords.Guardian else GuardianWords.Owner
    // The resealed slot waits for the one write that also stores the book and the list that goes with it.
    var resealed: ByteArray? = null
    bookFlow().recovered(
      vault, snapshot, other,
      keepSlot = { slot -> resealed = slot },
      confirm = { address -> askAboutAddress(address, words) },
      commit = { book -> commitRecovered(vault, book, resealed) },
    )
  }

  /** Stores a recovered vault's book with its wallet list in one write; a full list refuses the owner's recovery. */
  private fun commitRecovered(vault: RecoveredVaultData, book: ByteArray, resealed: ByteArray?) {
    val open = session ?: throw PairFailure(PairFailureCode.Locked)
    try {
      wallets.recovered(book, ownerIndex = if (vault.role == VaultRole.Owner) vault.account else null, slotBlob = resealed)
    } catch (failure: WalletFailure) {
      when (failure.code) {
        WalletFailureCode.Full -> throw PairFailure(PairFailureCode.WalletsFull)
        // Without a readable list there is none to keep in step, so the book is stored as before.
        WalletFailureCode.Unreadable -> {
          if (vault.role == VaultRole.Owner) throw PairFailure(PairFailureCode.NotAvailable)
          resealed?.let { this.vault.writeSlot(open.slot(), it) }
          bookStore(open).write(book)
        }
        else -> throw PairFailure(PairFailureCode.Internal)
      }
    }
  }

  /** Drops a vault after the dialog, and after the password while this phone still guards it. */
  suspend fun pairForget(vault: VaultKey): Boolean =
    flow.withLock {
      bookFlow().forgotten(
        vault,
        confirm = { stillGuarding ->
          askAboutAddress(vault.safe, if (stillGuarding) GuardianWords.Forget else GuardianWords.Remove)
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
  suspend fun pairAbandon() = flow.withLock {
    bookFlow().abandon { safe -> askAboutAddress(safe, GuardianWords.Abandon) }
  }

  // Wallets ------------------------------------------------------------------------------------

  private fun ownerAccounts(): Set<UInt> =
    runCatching { bookFlow().ownerAccounts() }.getOrDefault(emptySet())

  private val walletLookup = object : WalletLookup {
    override fun list(): ByteArray =
      try {
        wallets.storedList()
      } catch (failure: WalletFailure) {
        throw PairFailure(PairFailureCode.NotAvailable)
      }

    override fun walletOfAccount(index: UInt): UInt? = walletBook?.walletOfAccount(index)
  }

  private fun walletStorage(open: CoreSession) = object : WalletStorage {
    override fun read(): BookSection.StoredWallets {
      val document = openOwnStore(open)
      return try {
        BookSection.wallets(document)
      } finally {
        document.wipe()
      }
    }

    override fun book(): ByteArray =
      try {
        bookStore(open).read()
      } catch (failure: PairFailure) {
        throw WalletFailure(WalletFailureCode.Unreadable)
      }

    override fun write(list: ByteArray, book: ByteArray?, slotBlob: ByteArray?) {
      val document = openOwnStore(open)
      try {
        val current = when (val stored = BookSection.read(document)) {
          is BookSection.Stored.Book -> stored.book
          BookSection.Stored.Nothing -> core.book.empty()
          is BookSection.Stored.Record, BookSection.Stored.Unreadable -> throw WalletFailure(WalletFailureCode.Unreadable)
        }
        val updated = BookSection.write(document, book ?: current, BookSection.inserts(document), list)
        try {
          val sealed = open.storeSeal(updated)
          if (slotBlob == null) vault.writeStore(open.slot(), sealed) else vault.writePersona(open.slot(), slotBlob, sealed)
        } finally {
          updated.wipe()
        }
      } finally {
        document.wipe()
      }
    }
  }

  fun walletsView(): WalletsResult = walletBook?.result() ?: WalletsResult.Locked

  fun walletAddressesForRefresh(): List<String> = wallets.addressesForRefresh()

  fun walletDiscoveryAddresses(): List<String>? = wallets.discoveryAddresses()

  fun checkWalletName(name: String, renaming: UInt?): String = wallets.checkName(name, renaming)

  /** A wallet change runs under the flow lock, so two calls read the result of the one before. */
  private suspend fun <T> walletChange(block: () -> T): T =
    flow.withLock { withContext(Dispatchers.Default) { block() } }

  suspend fun addWallet(name: String): WalletRow = walletChange { wallets.add(name) }

  suspend fun addWatchWallet(address: String, name: String): WalletRow = walletChange { wallets.addWatch(address, name) }

  suspend fun renameWallet(id: UInt, name: String) = walletChange { wallets.rename(id, name) }

  suspend fun discoverWallets(addresses: List<String>, activity: List<Boolean>): List<WalletRow> =
    walletChange { wallets.discover(addresses, activity) }

  /**
   * Removes a wallet. An imported one asks for the password first, in a native window; cancelling there changes
   * nothing. Returns the wire status.
   */
  suspend fun removeWallet(id: UInt, pending: Boolean): String =
    flow.withLock {
      val open = session ?: return@withLock "locked"
      if (pending) return@withLock "pending"
      val overview = (walletsView() as? WalletsResult.Ok)?.overview ?: return@withLock walletStatus(walletsView())
      val row = overview.wallets.firstOrNull { it.entry.id == id } ?: return@withLock "unknown"
      var password: ByteArray? = null
      try {
        if (row.entry.kind is WalletKindData.Imported) {
          password = askCurrentPasswordKept(open.slot(), Copy.PASSWORD_REMOVE_WALLET_TITLE) ?: return@withLock "cancelled"
        }
        withContext(Dispatchers.Default) { wallets.remove(id, password, keys) }
        onWalletsChanged(emptyList())
        "removed"
      } catch (failure: WalletFailure) {
        when (failure.code) {
          WalletFailureCode.OwnsVault -> "owns_vault"
          WalletFailureCode.LastDerived -> "last_derived"
          WalletFailureCode.UnknownWallet -> "unknown"
          WalletFailureCode.Unreadable -> "unreadable"
          WalletFailureCode.Locked -> "locked"
          else -> "failed"
        }
      } finally {
        password?.wipe()
      }
    }

  private fun walletStatus(result: WalletsResult): String = if (result is WalletsResult.Unreadable) "unreadable" else "locked"

  // A key being imported waits here, in native memory only, between the key window and the name. -----

  private class ImportHold(val handle: String, val key: ByteArray, val address: String)

  // Whoever takes the hold out of this reference owns its key and wipes it. The expiry timer runs on the main
  // thread while a commit runs elsewhere, so the take has to be one atomic step: otherwise the timer could wipe a
  // key the commit is still using, or the commit could use one the timer already wiped.
  private val importHold = HeldSecret<ImportHold> { it.key.wipe() }
  private val importExpiry = Runnable { discardImport() }

  private fun discardImport() {
    importHold.discard()
    screenTimer.removeCallbacks(importExpiry)
  }

  sealed interface ImportBegin {
    class Ready(val handle: String, val address: String) : ImportBegin

    /** [status] is the wire status: `cancelled`, `invalid`, `key_held`, `watch_exists`, `full`, `locked` or `failed`. */
    class Refused(val status: String) : ImportBegin
  }

  /** Opens the key window, checks what was typed with the core and keeps the key for [importKeyCommit]. */
  suspend fun importKeyBegin(): ImportBegin =
    flow.withLock {
      discardImport()
      if (session == null) return@withLock ImportBegin.Refused("locked")
      try {
        if (wallets.full()) return@withLock ImportBegin.Refused("full")
        wallets.storedList()
      } catch (failure: WalletFailure) {
        return@withLock ImportBegin.Refused(if (failure.code == WalletFailureCode.Locked) "locked" else "failed")
      }
      // Adding a key is a sensitive act, so the password is asked before the key window opens.
      val slot = session?.slot() ?: return@withLock ImportBegin.Refused("locked")
      if (!askCurrentPassword(slot, Copy.PASSWORD_IMPORT_KEY_TITLE)) return@withLock ImportBegin.Refused("cancelled")
      try {
        askKey()
      } finally {
        onMain { ClipboardWipe.run(context) }
      }
    }

  private sealed interface KeyCheck {
    /** The key bytes belong to the caller, who wipes them. */
    class Valid(val key: ByteArray, val address: String) : KeyCheck

    class Refused(val status: String) : KeyCheck
  }

  private suspend fun checkKey(typed: ByteArray): KeyCheck {
    val key = ImportKeyText.parse(typed) ?: return KeyCheck.Refused("invalid")
    return try {
      KeyCheck.Valid(key, withContext(Dispatchers.Default) { wallets.previewImport(key) })
    } catch (failure: WalletFailure) {
      key.wipe()
      KeyCheck.Refused(
        when (failure.code) {
          WalletFailureCode.InvalidKey -> "invalid"
          WalletFailureCode.KeyHeld -> "key_held"
          WalletFailureCode.WatchExists -> "watch_exists"
          WalletFailureCode.Full -> "full"
          WalletFailureCode.Locked -> "locked"
          else -> "failed"
        },
      )
    }
  }

  /**
   * The key window. The wallet a key opens is worked out while it is typed and shown inside the same
   * window, and the Import press is only accepted for that same wallet, so what is imported is what was read.
   */
  private suspend fun askKey(): ImportBegin {
    val window = onMain { ImportKeyWindow(requireActivity(), this@SignerController).also { it.show() } }
    val unregister = register { window.events.trySend(ImportKeyEvent.Cancel) }
    var shown: String? = null
    try {
      while (true) {
        when (val event = window.events.receive()) {
          ImportKeyEvent.Cancel -> return ImportBegin.Refused("cancelled")
          is ImportKeyEvent.Typed -> {
            val check = withWiped(event.text) { checkKey(it) }
            when (check) {
              is KeyCheck.Valid -> {
                check.key.wipe()
                shown = check.address
                onMain { window.showWallet(event.generation, check.address) }
              }
              is KeyCheck.Refused -> when (check.status) {
                "invalid" -> Unit
                "key_held" -> onMain { window.showRefusal(event.generation, Copy.IMPORT_KEY_HELD) }
                else -> return ImportBegin.Refused(check.status)
              }
            }
          }
          is ImportKeyEvent.Submit -> {
            val check = withWiped(event.text) { checkKey(it) }
            when (check) {
              is KeyCheck.Refused -> return ImportBegin.Refused(check.status)
              is KeyCheck.Valid -> {
                if (check.address != shown) {
                  check.key.wipe()
                  onMain { window.reset() }
                  continue
                }
                val handle = Encoding.toHex(ByteArray(HANDLE_BYTES).also(random::nextBytes))
                importHold.put(ImportHold(handle, check.key, check.address))
                screenTimer.postDelayed(importExpiry, IMPORT_HOLD_MILLIS)
                return ImportBegin.Ready(handle, check.address)
              }
            }
          }
        }
      }
    } finally {
      unregister()
      // Whatever was typed and not yet read is wiped with the window.
      while (true) {
        when (val left = window.events.tryReceive().getOrNull() ?: break) {
          is ImportKeyEvent.Typed -> left.text.wipe()
          is ImportKeyEvent.Submit -> left.text.wipe()
          ImportKeyEvent.Cancel -> Unit
        }
      }
      onMain { window.dismiss() }
    }
  }

  /** Stores the held key as a wallet named [name]. A name the core refuses keeps the key for another try. */
  suspend fun importKeyCommit(handle: String, name: String): WalletRow? =
    flow.withLock {
      val peek = importHold.peek()
      if (peek == null || !java.security.MessageDigest.isEqual(peek.handle.toByteArray(), handle.toByteArray())) return@withLock null
      // Taking the hold stops the expiry timer from wiping the key while it is being stored.
      val held = importHold.take() ?: return@withLock null
      screenTimer.removeCallbacks(importExpiry)
      var kept = false
      try {
        withContext(Dispatchers.Default) { wallets.import(held.key, name) }
      } catch (failure: WalletFailure) {
        if (failure.code in NAME_FAILURES) {
          // A name the core refuses keeps the key so the user can try another name.
          importHold.put(held)
          screenTimer.postDelayed(importExpiry, IMPORT_HOLD_MILLIS)
          kept = true
        }
        throw failure
      } finally {
        // Every other way out, including a cancelled call, wipes the key it took.
        if (!kept) held.key.wipe()
      }
    }

  fun importKeyDiscard(handle: String) {
    val held = importHold.peek() ?: return
    if (java.security.MessageDigest.isEqual(held.handle.toByteArray(), handle.toByteArray())) discardImport()
  }

  // Guardian words ---------------------------------------------------------------------------

  fun guardianWordsChecked(): Boolean {
    val open = session ?: throw KeyFailure(KeyFailureCode.Locked)
    val document = openOwnStore(open)
    return try {
      BookSection.guardianWordsChecked(document)
    } finally {
      document.wipe()
    }
  }

  /**
   * The guardian words, after the password and the device's own check, in the same capture-blocked window as the
   * wallet words, with the three-word check offered. A passed check is kept in the sealed section.
   */
  suspend fun showGuardianWords(): String = flow.withLock { guardianWordsLocked(showWords = true) }

  /**
   * The same password and presence, then only the three-word check, without the words on screen. A passed check
   * is kept in the sealed section like one after showing.
   */
  suspend fun checkGuardianWords(): String = flow.withLock { guardianWordsLocked(showWords = false) }

  private suspend fun guardianWordsLocked(showWords: Boolean): String {
    val open = session ?: return "failed"
    var indices: IntArray? = null
    return try {
      var text: ByteArray? = null
      try {
        val accepted = askPassword(currentSpec(Copy.PASSWORD_GUARDIAN_WORDS_TITLE)) { entered ->
          try {
            counter.begin()
            text = withContext(Dispatchers.Default) { open.revealGuardianWords(entered, keys) }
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
        indices = SeedWords.fromText(text ?: return "failed", words) ?: return "failed"
      } finally {
        text?.wipe()
      }
      val phrase = indices ?: return "failed"
      if (!showWords) {
        return when (runSeedCheck(phrase)) {
          "passed" -> "checked".also { markGuardianWordsChecked(open) }
          "failed" -> "failed"
          else -> "cancelled"
        }
      }
      var checked = false
      var event: SeedEvent
      do {
        event = showReveal(phrase, finishLabel = Copy.DONE, offerCheck = true, autoHideMillis = AUTO_HIDE_MILLIS)
        if (event == SeedEvent.CheckMyWords && runSeedCheck(phrase) == "passed") checked = true
      } while (event == SeedEvent.CheckMyWords && !checked)
      if (checked) markGuardianWordsChecked(open)
      if (checked) "checked" else if (event == SeedEvent.Done) "done" else "cancelled"
    } catch (failure: KeyFailure) {
      "failed"
    } catch (locked: LockedOutException) {
      "failed"
    } finally {
      indices?.fill(0)
    }
  }

  private fun markGuardianWordsChecked(open: CoreSession) {
    val document = openOwnStore(open)
    try {
      val marked = BookSection.markGuardianWordsChecked(document, System.currentTimeMillis() / MILLIS_PER_SECOND)
      try {
        vault.writeStore(open.slot(), open.storeSeal(marked))
      } finally {
        marked.wipe()
      }
    } catch (unreadable: UnreadableDocument) {
      // A section from before the book keeps no check; the words are asked for again next time.
    } finally {
      document.wipe()
    }
  }

  /**
   * Replaces this persona's guardian words with ones the user types into the native word picker. Refused while the
   * book has a guardian pairing or pin keyed by the current words, one waiting for its vault or forgotten included,
   * because that key would change under it.
   */
  suspend fun restoreGuardianWords(): String = flow.withLock { restoreGuardianWordsLocked() }

  private suspend fun restoreGuardianWordsLocked(): String {
    val open = session ?: return "failed"
    val book = try {
      bookStore(open).read()
    } catch (failure: PairFailure) {
      return "failed"
    }
    val picker = onMain { WordPickerView(requireActivity(), words).also { it.show() } }
    val unregister = register { picker.events.trySend(PickerEvent.Cancel) }
    try {
      while (true) {
        when (val event = picker.events.receive()) {
          PickerEvent.Cancel -> return "cancelled"
          is PickerEvent.Submit -> {
            val seed = try {
              core.seedFromWordIndices(event.packed)
            } catch (failure: KeyFailure) {
              if (failure.code != KeyFailureCode.InvalidChecksum && failure.code != KeyFailureCode.InvalidWordCount) return "failed"
              onMain { picker.showChecksumError() }
              continue
            } finally {
              event.packed.wipe()
            }
            return seed.use {
              try {
                val slot = withContext(Dispatchers.Default) { open.restoreGuardianEntropy(it, book) }
                vault.writeSlot(open.slot(), slot)
                markGuardianWordsChecked(open)
                "restored"
              } catch (failure: KeyFailure) {
                if (failure.code == KeyFailureCode.GuardingActive) "guarding_active" else "failed"
              }
            }
          }
        }
      }
    } finally {
      unregister()
      onMain { picker.dismiss() }
    }
  }

  // Second password, backup file and restore --------------------------------------------------

  /**
   * Seals the other slot under a new second password, from either persona with the same work:
   * the open persona's password, the new password and its repeat (or the one a screen staged),
   * a hold, the user's presence, then the seal.
   */
  suspend fun setSecondPassword(): String = flow.withLock { setSecondPasswordLocked() }

  private suspend fun setSecondPasswordLocked(): String {
    val open = session ?: return "failed"
    // A password a screen staged is dropped if the person backs out, so it never waits in memory.
    val current = askCurrentPasswordKept(open.slot(), Copy.DURESS_SECOND_TITLE) ?: run {
      stage.clear()
      return "cancelled"
    }
    return withWiped(current) { sealSecond(open, it) }
  }

  private suspend fun sealSecond(open: CoreSession, current: ByteArray): String {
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
        if (!holdAndPresence(Copy.DURESS_HOLD_SET, Copy.DURESS_SET_ACTION)) return "cancelled"
        // The other slot gets its own presence key; its public half is sealed into the slot.
        val presence = if (keys.hasScreenLock) keys.createPresenceKey(other(open.slot())) else null
        withContext(Dispatchers.Default) { flows.sealOther(core, open, current, it, presence, keys) }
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
    val current = askCurrentPasswordKept(open.slot(), Copy.DURESS_SECOND_TITLE) ?: return "cancelled"
    return withWiped(current) {
      if (!holdAndPresence(Copy.DURESS_HOLD_REMOVE, Copy.DURESS_REMOVE_ACTION)) return@withWiped "cancelled"
      when (withContext(Dispatchers.Default) { flows.clearOther(open, current, keys) }) {
        SecretOutcome.Done -> "removed"
        else -> "failed"
      }
    }
  }

  private suspend fun holdAndPresence(holdLabel: String, actionLabel: String): Boolean {
    val window = onMain {
      HoldWindow(requireActivity(), Copy.DURESS_SECOND_TITLE, Copy.DURESS_SECOND_BODY, Copy.DURESS_SECOND_WARNING, holdLabel, actionLabel)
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
    // Refused before any passphrase is asked for when the stored list cannot be read.
    try {
      wallets.backupList()
    } catch (failure: WalletFailure) {
      return BackupSealOutcome.Failed("internal")
    }
    var passphrase: ByteArray? = null
    var notice: String? = null
    try {
      while (true) {
        // The save page stages the password; a window asks only when nothing was staged or a retry is needed.
        val chosen = stage.take(StageKind.Backup) ?: askNewPassphrase(notice) ?: return BackupSealOutcome.Cancelled
        passphrase = chosen
        val params = withContext(Dispatchers.Default) { core.calibrateKdf() }
        try {
          counter.ensureOpen()
          withContext(Dispatchers.Default) { flows.sealBackup(open, chosen, params, backupList(), keys) }
          markBackedUp()
          return BackupSealOutcome.Sealed
        } catch (failure: SignFailure) {
          return BackupSealOutcome.Failed("internal")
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

  /** The list is marked as backed up only when it is the stored one; a backup of the in-memory list marks nothing. */
  private fun markBackedUp() {
    try {
      wallets.markBackedUp()
    } catch (failure: WalletFailure) {
      // Nothing stored to mark; the backup itself is written.
    } catch (failure: GeneralSecurityException) {
      // The reminder stays until the next backup; the backup itself is written.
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

  suspend fun restoreBackup(): RestoreOutcome = flow.withLock { restoreBackupLocked() }

  private suspend fun restoreBackupLocked(): RestoreOutcome {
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
      return when (val outcome = installKeys(entered, backupFile = file, restoredList = restoring.walletList()) { params, presenceA, presenceB ->
        core.restore(restoring, entered, params, presenceA, presenceB, keys)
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
    // A persona whose book cannot be read signs with no vault known, so every vault rule refuses.
    val view: BookView? = runCatching { bookFlow().view() }.getOrNull()
    var input = request.copy(vaults = view?.activePins().orEmpty())
    // Which guardian goes into a new vault is decided here, from the pairing this phone stored,
    // and never by what the app sent.
    var guardian: VaultGuardian? = null
    (input.vault as? VaultRequest.Create)?.let { create ->
      guardian = try {
        bookFlow().creationGuardian(create, input.chainId)
      } catch (refused: PairFailure) {
        return SignOutcome.Blocked(listOf(NOT_PAIRED))
      }
    }
    // An owner names only the pairing that holds the new guardian; the vault and the guardian come from the book.
    (input.vault as? VaultRequest.ReplaceOwn)?.let { own ->
      val resolved = try {
        bookFlow().ownReplacement(own, input.chainId)
      } catch (refused: PairFailure) {
        return SignOutcome.Blocked(listOf(NOT_PAIRED))
      }
      input = input.copy(vault = resolved)
    }
    // A guardian replacement is rebuilt from the stored pairing and pin; the app names only the new guardian.
    (input.vault as? VaultRequest.ReplaceGuardian)?.let { replace ->
      val rebuilt = try {
        PairingRules.replaceable(replace, input.chainId, view ?: return SignOutcome.Blocked(listOf(NOT_PAIRED)))
      } catch (refused: PairFailure) {
        return SignOutcome.Blocked(listOf(NOT_PAIRED))
      }
      input = input.copy(vault = rebuilt)
    }
    // The question is asked inside the sheet and the core compares the answer, so what JavaScript
    // sent as an intent is never used for a request that has chips.
    input = input.copy(context = input.context.copy(intent = null))
    var prepared: Prepared = try {
      withContext(Dispatchers.Default) { open.prepare(input, signingList()) }.withGuardian(guardian)
    } catch (failure: SignFailure) {
      return if (failure.code == SignFailureCode.Refused || failure.code == SignFailureCode.Blocked) {
        SignOutcome.Blocked(failure.reasons)
      } else {
        SignOutcome.Failed
      }
    }
    val asked = if (prepared.outcome == OutcomeKind.Blocked) null else try {
      withContext(Dispatchers.Default) { open.intentOptions(input, prepared.sheet.from) }
    } catch (failure: SignFailure) {
      // Without the question the sheet cannot be cleared, so a failure here is a failure to sign.
      return SignOutcome.Failed
    }
    val gate = asked?.let { IntentGate(it.chips) }
    // Losing an earlier unchecked vault is the user's call, asked before the sheet and only for a request that can sign.
    var losing: List<VaultKey> = emptyList()
    if (input.vault is VaultRequest.Create && prepared.outcome != OutcomeKind.Blocked) {
      losing = try {
        bookFlow().agreeToReplace(plannedVault(open, input) ?: return SignOutcome.Failed) { askAboutAddress(it, GuardianWords.Replace) }
          ?: return SignOutcome.Rejected
      } catch (refused: PairFailure) {
        return SignOutcome.Blocked(listOf(NOT_PAIRED))
      }
    }
    val sheet = onMain { ConfirmationSheet(requireActivity(), prepared.sheet, prepared.outcome, asked).also { it.show() } }
    val unregister = register { sheet.events.trySend(SheetEvent.Reject) }
    try {
      while (true) {
        when (val event = sheet.events.receive()) {
          SheetEvent.Reject -> return SignOutcome.Rejected
          is SheetEvent.Pick -> {
            val chip = asked?.chips?.firstOrNull { it.id == event.chipId }
            if (gate == null || chip == null || !gate.pick(event.chipId)) continue
            onMain { sheet.comparing(chip.id) }
            val result = try {
              withContext(Dispatchers.Default) { open.compareChoice(input, signingList(), chip.id) }
            } catch (failure: SignFailure) {
              gate.compareFailed()
              onMain { sheet.comparisonFailed() }
              continue
            }
            gate.compared(result)
            onMain { sheet.answered(chip, result) }
            if (gate.signable) {
              prepared = result.prepared.withGuardian(guardian)
              // The core folds this pick into the digest it signs, so a different pick cannot reuse the confirmation.
              input = input.copy(context = input.context.copy(intent = result.intent))
            }
          }
          SheetEvent.RequestPresence -> {
            // A control that appears only after a cleared pick must not be reachable any other way.
            if (gate != null && !gate.signable) continue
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
            if (!pinCreatedVault(open, input, losing)) {
              (confirmation as? Confirmation.Password)?.password?.wipe()
              return SignOutcome.Blocked(listOf(NOT_PAIRED))
            }
            // The pin the vault takes after the replacement is staged here, and applied only once the chain shows it.
            stageReplacement(open, input)?.let { refused ->
              (confirmation as? Confirmation.Password)?.password?.wipe()
              return refused
            }
            // A copy for the repair, since the core wipes the one it signs with.
            val repairWith = if (confirmation is Confirmation.Password && prepared.outcome != OutcomeKind.Guarded && needsPresenceRepair(open)) {
              confirmation.password.copyOf()
            } else {
              null
            }
            try {
              val signed = try {
                withContext(Dispatchers.Default) { open.sign(input, signingList(), prepared.confirmDigest, confirmation, keys) }
              } catch (failure: SignFailure) {
                when (failure.code) {
                  SignFailureCode.ConfirmationInvalid -> {
                    // A wrong password and a changed sheet look alike to the caller; only a changed sheet needs a new check.
                    if (confirmation is Confirmation.Password && sameSheet(open, input, prepared.confirmDigest)) {
                      onMain { sheet.signingFailed(signFailureMessage(failure.code, confirmation)) }
                      continue
                    }
                    return SignOutcome.Stale
                  }
                  SignFailureCode.Refused, SignFailureCode.Blocked -> return SignOutcome.Blocked(failure.reasons)
                  else -> {
                    onMain { sheet.signingFailed(signFailureMessage(failure.code, confirmation)) }
                    continue
                  }
                }
              } finally {
                (confirmation as? Confirmation.Password)?.password?.wipe()
              }
              if (confirmation is Confirmation.Password) counter.passwordSucceeded()
              if (repairWith != null) withContext(Dispatchers.Default) { restorePresenceKey(open, repairWith) }
              onMain { sheet.signed() }
              // The replacement was built once for this attempt; the app must use that one, never build its own.
              val replacement = (input.vault as? VaultRequest.ReplaceGuardian)?.let { open.replacement(input.chainId, it) }
              return SignOutcome.Signed(signed, replacement)
            } finally {
              repairWith?.wipe()
            }
          }
        }
      }
    } finally {
      unregister()
      onMain { sheet.dismiss() }
    }
  }

  /** The vault a creation request makes, or null for any other request. */
  private fun plannedVault(open: CoreSession, input: SignInput): PlannedVault? =
    (input.vault as? VaultRequest.Create)?.let {
      open.planVault(input.chainId, it.owner, it.guardian, it.cooldownSecs, it.salt)
    }

  /**
   * A vault this phone is about to sign the creation of is one it must recognise, with the addresses
   * the core computes from the same request, until the chain check settles it. False when the list
   * of checked vaults is full; any other failure is thrown, never swallowed.
   */
  private fun pinCreatedVault(open: CoreSession, input: SignInput, agreed: List<VaultKey>): Boolean {
    val planned = plannedVault(open, input) ?: return true
    return try {
      bookFlow().pinOwn(planned, agreed)
      true
    } catch (refused: PairFailure) {
      false
    }
  }

  /** Null once the pin is staged; otherwise why this phone will not sign. */
  private fun stageReplacement(open: CoreSession, input: SignInput): SignOutcome.Blocked? {
    val replace = input.vault as? VaultRequest.ReplaceGuardian ?: return null
    val built = open.replacement(input.chainId, replace)
    val after = built.after
    return try {
      bookFlow().stageReplacement(
        VaultPin(VaultRole.Owner, input.chainId, after.safe, after.delay, after.canceller, after.guardian, after.owner),
        built.tx.nonce,
      )
      null
    } catch (refused: PairFailure) {
      val reason = if (refused.code == PairFailureCode.AttemptsExhausted) REPLACEMENT_ATTEMPTS else NOT_PAIRED
      SignOutcome.Blocked(listOf(reason))
    }
  }

  /** The words for a failed signature; in debug builds the code alone goes to the log, never any data. */
  private fun signFailureMessage(code: SignFailureCode, confirmation: Confirmation): String {
    if (BuildConfig.DEBUG) Log.w(LOG_TAG, "signing failed: ${code.name}")
    return SignFailureText.message(SignFailureText.problem(code, confirmation is Confirmation.Password))
  }

  private suspend fun sameSheet(open: CoreSession, input: SignInput, confirmDigest: ByteArray): Boolean =
    runCatching { withContext(Dispatchers.Default) { open.prepare(input, signingList()).confirmDigest.contentEquals(confirmDigest) } }.getOrDefault(false)

  /**
   * The user's presence for this one signature: the key that signs only after a prompt, or the
   * PIN where there is no such key. Null means nothing was confirmed.
   */
  private suspend fun confirm(open: CoreSession, confirmDigest: ByteArray, summary: String): Confirmation? {
    val prompts = prompts()
    val route = ConfirmRoute.of(
      presenceAvailable = prompts?.presenceAvailable == true,
      hasScreenLock = keys.hasScreenLock,
      hasPresenceKey = keys.hasPresenceKey(open.slot()),
    )
    if (route == ConfirmRoute.Prompt && prompts != null) {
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
      // A key that is listed but cannot be used is the same as a missing one. It is dropped so the repair after
      // the password signature sees a missing key and makes a working one.
      try {
        keys.deletePresenceKey(open.slot())
      } catch (failure: Exception) {
        if (BuildConfig.DEBUG) Log.w(LOG_TAG, "unusable presence key not removed: ${failure.javaClass.simpleName}")
      }
      return passwordConfirmation(body = Copy.PASSWORD_SIGN_CONFIRM_BODY)
    }
    return passwordConfirmation(
      body = when (route) {
        ConfirmRoute.PasswordRepair, ConfirmRoute.PasswordNoPrompt, ConfirmRoute.Prompt -> Copy.PASSWORD_SIGN_CONFIRM_BODY
        ConfirmRoute.PasswordNoScreenLock -> Copy.PASSWORD_SIGN_BODY
      },
    )
  }

  /**
   * After a signature the password confirmed on a phone that has a screen lock, the presence key
   * is made again so the next signature takes the prompt. Failing to do so is safe, since the
   * password still works: the new key is dropped so the two sides never disagree.
   */
  private fun restorePresenceKey(open: CoreSession, password: ByteArray) {
    if (!keys.hasScreenLock) return
    val slot = open.slot()
    val sealed = PresenceRepair.attempt(
      create = { keys.createPresenceKey(slot) },
      seal = { publicKey -> flows.replacePresence(open, password, publicKey, keys) },
      discard = { keys.deletePresenceKey(slot) },
    )
    if (!sealed && BuildConfig.DEBUG) Log.w(LOG_TAG, "presence key repair did not complete")
  }

  private fun needsPresenceRepair(open: CoreSession): Boolean =
    keys.hasScreenLock && !keys.hasPresenceKey(open.slot())

  private suspend fun passwordConfirmation(title: String = Copy.PASSWORD_SIGN_TITLE, body: String = Copy.PASSWORD_SIGN_BODY): Confirmation.Password? {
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

  /** "erased", "cancelled" when the user declined the check, or "refused" when this path may not erase. */
  suspend fun erase(auth: String): String = flow.withLock { eraseLocked(auth) }

  private suspend fun eraseLocked(auth: String): String {
    val slot = session?.slot()
    when (EraseGate.route(auth, sessionOpen = slot != null, hasScreenLock = keys.hasScreenLock)) {
      EraseRoute.Refused -> return "refused"
      EraseRoute.AskPassword -> if (slot == null || !askCurrentPassword(slot, Copy.PASSWORD_ERASE_TITLE)) return "cancelled"
      EraseRoute.AskDeviceCredential -> {
        val prompts = prompts() ?: return "cancelled"
        if (onMain { prompts.deviceCredential(Copy.ERASE_TITLE) } !is PromptResult.Success) return "cancelled"
      }
    }
    eraseEverything()
    return "erased"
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
   * As [askCurrentPassword], keeping a copy of the accepted password for a core call that checks it again, such as
   * a password change. The copy is the caller's to wipe; null when the user cancelled.
   */
  private suspend fun askCurrentPasswordKept(expected: SlotLetter, title: String): ByteArray? {
    var kept: ByteArray? = null
    val accepted = askPassword(currentSpec(title)) { entered ->
      val outcome = withContext(Dispatchers.Default) { flows.verifyPassword(core, expected, entered, keys) }
      if (outcome == SecretOutcome.Done) kept = entered.copyOf()
      outcome
    }
    if (!accepted) kept?.wipe()
    return if (accepted) kept else null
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
    val window = openSecret(SecretWindowSpec(title, body, label, SecretPurpose.Set, SubmitLabel.Continue, warning = warning, pair = true))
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
    const val LOG_TAG = "VigilSigner"
    const val HANDLE_BYTES = 16
    const val NOT_PAIRED = "safe_not_paired"
    const val REPLACEMENT_ATTEMPTS = "replacement_attempts"
    const val BALANCE_TOO_LOW = "balance_too_low"
    const val GUARDIAN_KEYS = 64
    const val IMPORT_HOLD_MILLIS = 5 * 60 * 1000L
    val NAME_FAILURES = setOf(
      WalletFailureCode.NameEmpty, WalletFailureCode.NameTooLong, WalletFailureCode.NameAddressLike, WalletFailureCode.NameTaken,
    )
    const val MILLIS_PER_SECOND = 1000L
    const val AUTO_HIDE_MILLIS = 60_000L

    // PackageManager.FEATURE_FACE needs API 29; the feature name is the same on every version.
    const val FEATURE_FACE = "android.hardware.biometrics.face"
    const val BACKUP_FILE_NAME = "vigil-backup.vigil"
    val CONFIRM_PREFIX = "VIGIL-CONFIRM-V1\n".toByteArray(Charsets.UTF_8)
  }
}
