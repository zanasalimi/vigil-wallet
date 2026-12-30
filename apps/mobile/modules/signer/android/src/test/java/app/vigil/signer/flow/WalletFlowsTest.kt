package app.vigil.signer.flow

import app.vigil.signer.core.ChoiceResult
import app.vigil.signer.core.IntentOptions
import app.vigil.signer.core.BackupWritten
import app.vigil.signer.core.CoreBackup
import app.vigil.signer.core.CoreSeed
import app.vigil.signer.core.FeedPage
import app.vigil.signer.core.KeyCore
import app.vigil.signer.core.UnlockFailure
import app.vigil.signer.core.UnlockFailureCode
import app.vigil.signer.core.WordCount
import app.vigil.signer.core.CoreSession
import app.vigil.signer.core.Confirmation
import app.vigil.signer.core.FilterEntry
import app.vigil.signer.core.FilterUpdate
import app.vigil.signer.core.GuardianReplacement
import app.vigil.signer.core.HardwareDevice
import app.vigil.signer.core.CorePairing
import app.vigil.signer.core.KdfParams
import app.vigil.signer.core.BookCore
import app.vigil.signer.core.ContextData
import app.vigil.signer.core.DelayReadsData
import app.vigil.signer.core.FeeFields
import app.vigil.signer.core.GuardianKeyRef
import app.vigil.signer.core.GuardianRequest
import app.vigil.signer.core.PairingRecord
import app.vigil.signer.core.RecoveredBook
import app.vigil.signer.core.RecoveredVaultData
import app.vigil.signer.core.ReleaseTicket
import app.vigil.signer.core.VaultKey
import app.vigil.signer.core.WalletChangeData
import app.vigil.signer.core.WalletChangeSetData
import app.vigil.signer.core.WalletCore
import app.vigil.signer.core.WalletImportedData
import app.vigil.signer.core.WalletReconciledData
import app.vigil.signer.core.WalletRemovedData
import app.vigil.signer.core.VerdictData
import app.vigil.signer.core.PairingSettings
import app.vigil.signer.core.PlannedVault
import app.vigil.signer.core.KeyFailure
import app.vigil.signer.core.KeyFailureCode
import app.vigil.signer.core.Prepared
import app.vigil.signer.core.Provisioned
import app.vigil.signer.core.SealedPersona
import app.vigil.signer.core.SignInput
import app.vigil.signer.core.SlotLetter
import app.vigil.signer.core.VaultPin
import app.vigil.signer.core.VaultRequest
import app.vigil.signer.hardware.BlobFiles
import app.vigil.signer.hardware.Vault
import app.vigil.signer.hardware.Wrapper
import app.vigil.signer.logic.AttemptCounter
import app.vigil.signer.logic.AttemptClock
import app.vigil.signer.logic.AttemptCore
import app.vigil.signer.logic.ModelAttemptCore
import app.vigil.signer.logic.AttemptStore
import app.vigil.signer.logic.BootClock
import app.vigil.signer.logic.SecretOutcome
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

private class MemoryFiles : BlobFiles {
  val files = linkedMapOf<String, ByteArray>()

  override fun read(name: String) = files[name]

  override fun writeAll(blobs: Map<String, ByteArray>) {
    files.putAll(blobs)
  }

  override fun delete(name: String) {
    files.remove(name)
  }

  override fun names() = files.keys.sorted()
}

private object PlainWrapper : Wrapper {
  override fun wrap(plain: ByteArray) = plain.copyOf()

  override fun unwrap(wrapped: ByteArray) = wrapped.copyOf()
}

private class MemoryAttempts(var state: ByteArray? = null) : AttemptStore {
  override fun read() = state

  override fun write(state: ByteArray) {
    this.state = state
  }
}

private class FixedClock(var now: Long = 0) : BootClock {
  override fun now() = AttemptClock(1_700_000_000, 1, now / 1000)
}

private object NoHardware : HardwareDevice {
  override fun derive(slot: SlotLetter, input: ByteArray) = ByteArray(32)
}

private val backupParams = KdfParams(131_072u, 4u, 1u.toUByte())

/** Only the calls these flows make are real; the rest fail loudly if a flow strays into them. */
private class FakeSession(
  private val letter: SlotLetter,
  private val onBackup: (file: ByteArray?, store: ByteArray, wallets: ByteArray) -> BackupWritten = { _, _, _ -> BackupWritten(ByteArray(0), ByteArray(0)) },
  private val onSealOther: (ByteArray) -> SealedPersona = { SealedPersona(ByteArray(0), ByteArray(0)) },
  private val onClearOther: () -> SealedPersona = { SealedPersona(ByteArray(0), ByteArray(0)) },
  private val onChange: (ByteArray, ByteArray) -> ByteArray = { _, _ -> ByteArray(0) },
  private val onReplacePresence: (ByteArray?) -> ByteArray = { ByteArray(0) },
) : CoreSession {
  override fun bookProvisional(book: ByteArray, pairing: ByteArray, pin: VaultPin): ByteArray = error("unused")

  override fun bookJoined(book: ByteArray, pairing: ByteArray, moved: List<String>, reads: List<ByteArray>): ByteArray = error("unused")

  var closed = false

  /** What the last backup was sealed with. */
  var sealedWith: KdfParams? = null

  /** The current password each call was given, as text, or null when none was. */
  val currents = mutableListOf<String?>()

  override fun slot() = letter

  override fun backupSeal(
    passphrase: ByteArray,
    params: KdfParams,
    file: ByteArray?,
    store: ByteArray,
    wallets: ByteArray,
    hardware: HardwareDevice,
  ): BackupWritten {
    sealedWith = params
    return onBackup(file, store, wallets)
  }

  override fun sealOther(current: ByteArray?, newPassword: ByteArray, presenceKey: ByteArray?, hardware: HardwareDevice): SealedPersona {
    currents += current?.let(::String)
    return onSealOther(newPassword)
  }

  override fun clearOther(current: ByteArray, hardware: HardwareDevice): SealedPersona {
    currents += String(current)
    return onClearOther()
  }

  override fun changePassword(current: ByteArray?, newPassword: ByteArray, otherSlot: ByteArray, hardware: HardwareDevice): ByteArray {
    currents += current?.let(::String)
    return onChange(newPassword, otherSlot)
  }

  override fun walletListFallback(): ByteArray = error("unused")

  override fun walletListCreate(book: ByteArray, restored: ByteArray?): WalletReconciledData = error("unused")
  override fun walletListReconcile(list: ByteArray, book: ByteArray): WalletReconciledData = error("unused")
  override fun walletListAddOwner(list: ByteArray, index: UInt): WalletChangeSetData = error("unused")
  override fun ownerAccountAddresses(): List<String> = error("unused")

  override fun firstWalletIndex(): UInt = error("unused")

  override fun walletAddresses(list: ByteArray): List<String> = error("unused")
  override fun walletAddDerived(list: ByteArray, name: String): WalletChangeData = error("unused")
  override fun walletAddWatch(list: ByteArray, address: String, name: String): WalletChangeData = error("unused")
  override fun walletImportPreview(list: ByteArray, privateKey: ByteArray): String = error("unused")
  override fun walletImport(list: ByteArray, privateKey: ByteArray, name: String): WalletImportedData = error("unused")
  override fun walletRemove(list: ByteArray, book: ByteArray, id: UInt, password: ByteArray?, hardware: HardwareDevice): WalletRemovedData =
    error("unused")
  override fun walletDiscoveryAddresses(list: ByteArray): List<String> = error("unused")
  override fun walletDiscover(list: ByteArray, book: ByteArray, activity: List<Boolean>): WalletChangeSetData = error("unused")

  override fun reservesAccountZero(): Boolean = error("unused")
  override fun reserveAccountZero(guardian: String): ByteArray? = error("unused")

  override fun migratedSlot(): ByteArray? = error("unused")

  override fun guardianAddress(key: GuardianKeyRef): String = error("unused")

  override fun updateFilter(installSalt: ByteArray, filter: ByteArray, previousInserts: ByteArray, own: List<FilterEntry>): FilterUpdate =
    error("unused")

  override fun decoyAddress(index: UInt): String = error("unused")

  override fun beginMain(wallets: ByteArray, wallet: UInt, label: String, ownerName: String, settings: PairingSettings): CorePairing = error("unused")

  override fun beginGuardian(label: String, book: ByteArray, usedOnChain: List<Boolean>): CorePairing = error("unused")

  override fun readPlan(record: PairingRecord, parts: List<String>): PlannedVault = error("unused")

  override fun signPlan(account: UInt, record: PairingRecord, salt: ByteArray): List<String> = error("unused")

  override fun signMove(account: UInt, record: PairingRecord, pin: VaultPin): List<String> = error("unused")
  override fun vaultCode(book: ByteArray, vault: VaultKey): List<String> = error("unused")

  override fun signRelease(account: UInt, record: PairingRecord, chainId: ULong, tx: VaultRequest.Safe, ownerSignature: ByteArray): List<String> =
    error("unused")

  override fun readRelease(book: ByteArray, parts: List<String>): ReleaseTicket = error("unused")

  override fun answerRelease(book: ByteArray, ticket: ReleaseTicket, signature: ByteArray): List<String> = error("unused")

  override fun readAnswer(record: PairingRecord, chainId: ULong, tx: VaultRequest.Safe, parts: List<String>): ByteArray = error("unused")

  override fun recovered(book: ByteArray, vault: RecoveredVaultData, reads: List<ByteArray>, vouched: Boolean): RecoveredBook = error("unused")

  override fun guardianCancel(book: ByteArray, vault: VaultKey, newTxNonce: String, reads: DelayReadsData, fee: FeeFields): GuardianRequest =
    error("unused")

  override fun guardianRelease(book: ByteArray, ticket: ReleaseTicket, chainId: ULong, replace: VaultRequest.ReplaceGuardian?): GuardianRequest =
    error("unused")

  override fun guardianSweep(book: ByteArray, vault: VaultKey, wallets: ByteArray, toWallet: UInt, balance: String, fee: FeeFields): GuardianRequest =
    error("unused")

  override fun guardianPrepare(request: GuardianRequest, verdicts: List<VerdictData>, context: ContextData): Prepared = error("unused")

  override fun guardianSign(
    book: ByteArray,
    request: GuardianRequest,
    verdicts: List<VerdictData>,
    context: ContextData,
    confirmDigest: ByteArray,
    confirmation: Confirmation,
    hardware: HardwareDevice,
  ): ByteArray = error("unused")

  override fun revealGuardianWords(password: ByteArray, hardware: HardwareDevice): ByteArray = error("unused")

  override fun checkGuardianWords(answers: List<Pair<Int, Int>>): Boolean = error("unused")

  override fun restoreGuardianEntropy(words: CoreSeed, book: ByteArray): ByteArray = error("unused")

  override fun replacement(chainId: ULong, replace: VaultRequest.ReplaceGuardian): GuardianReplacement = error("unused")

  override fun planVault(chainId: ULong, owner: String, guardian: String, cooldownSecs: UInt, salt: ByteArray): PlannedVault = error("unused")

  override fun prepare(input: SignInput, wallets: ByteArray): Prepared = error("unused")

  override fun intentOptions(input: SignInput, from: String): IntentOptions? = error("unused")

  override fun compareChoice(input: SignInput, wallets: ByteArray, chipId: String): ChoiceResult = error("unused")

  override fun sign(input: SignInput, wallets: ByteArray, confirmDigest: ByteArray, confirmation: Confirmation, hardware: HardwareDevice): ByteArray =
    error("unused")

  override fun storeOpen(sealed: ByteArray): ByteArray = error("unused")

  override fun storeSeal(document: ByteArray): ByteArray = error("unused")

  override fun biometricKey(): ByteArray = error("unused")

  override fun presenceKey(): ByteArray? = error("unused")

  override fun replacePresenceKey(password: ByteArray, presenceKey: ByteArray?, hardware: HardwareDevice): ByteArray {
    currents += String(password)
    return onReplacePresence(presenceKey)
  }

  override fun revealSeed(password: ByteArray, hardware: HardwareDevice): ByteArray = error("unused")

  override fun lock() = Unit

  override fun close() {
    closed = true
  }
}

/** A core whose slots open with fixed passwords: "real one!!" opens A and "other one!!" opens B. */
private class FakeCore(private val settable: (String) -> Boolean = { it.length >= 10 }) : KeyCore {
  var unlocks = 0
  val opened = mutableListOf<FakeSession>()

  override fun unlock(password: ByteArray, slotA: ByteArray, slotB: ByteArray, hardware: HardwareDevice): CoreSession {
    unlocks += 1
    val letter = when (String(password)) {
      "real one!!", "123456" -> SlotLetter.A
      "other one!!" -> SlotLetter.B
      "broken!!!!" -> throw UnlockFailure(UnlockFailureCode.Hardware)
      else -> throw UnlockFailure(UnlockFailureCode.WrongPassword)
    }
    return FakeSession(letter).also { opened += it }
  }

  override fun passwordSettable(password: ByteArray) = settable(String(password))

  override fun passwordScore(password: ByteArray): Int = error("unused")

  override fun normalisePassword(text: String): ByteArray = text.toByteArray()

  override val book: BookCore get() = error("unused")

  override val wallets: WalletCore get() = error("unused")

  override val attempts: AttemptCore get() = error("unused")

  override fun bip39Words(): List<String> = error("unused")

  override fun generateSeed(wordCount: WordCount): CoreSeed = error("unused")

  override fun seedFromWordIndices(packed: ByteArray): CoreSeed = error("unused")

  override fun calibrateKdf(): KdfParams = error("unused")

  override fun calibrateBackupKdf(): KdfParams = backupParams

  override fun provision(
    seed: CoreSeed,
    password: ByteArray,
    params: KdfParams,
    presenceKeyA: ByteArray?,
    presenceKeyB: ByteArray?,
    hardware: HardwareDevice,
  ): Provisioned = error("unused")

  override fun unlockWithKeys(keyA: ByteArray, keyB: ByteArray, slotA: ByteArray, slotB: ByteArray): CoreSession = error("unused")

  override fun passphraseAcceptable(passphrase: ByteArray): Boolean = error("unused")

  override fun openBackup(file: ByteArray, passphrase: ByteArray): CoreBackup = error("unused")

  override fun restore(
    backup: CoreBackup,
    password: ByteArray,
    params: KdfParams,
    presenceKeyA: ByteArray?,
    presenceKeyB: ByteArray?,
    hardware: HardwareDevice,
  ): Provisioned = error("unused")

  override fun wakeMatches(page: FeedPage, installSalt: ByteArray, filter: ByteArray): Boolean = error("unused")
}

class WalletFlowsTest {
  private val files = MemoryFiles()
  private val vault = Vault(files, PlainWrapper)
  private val attempts = MemoryAttempts()
  private val clock = FixedClock()
  private val attemptCore = ModelAttemptCore()
  private val flows = WalletFlows(vault, AttemptCounter(attempts, attemptCore, clock))

  private fun setFailures(count: Int) {
    val counter = AttemptCounter(attempts, attemptCore, clock)
    counter.initialize()
    repeat(count) { counter.begin() }
  }

  private fun provision() {
    vault.writeProvisioned(
      Provisioned(
        slotA = ByteArray(8) { 1 },
        slotB = ByteArray(8) { 2 },
        storeA = ByteArray(8) { 3 },
        storeB = ByteArray(8) { 4 },
        installSalt = ByteArray(32),
        filter = ByteArray(8),
      ),
      ByteArray(8),
    )
    AttemptCounter(attempts, attemptCore, clock).initialize()
  }

  @Test
  fun `a device with no wallet reports none and no lock-out`() {
    assertFalse(flows.walletExists())
    assertEquals(0L, flows.lockoutRemainingMs())
  }

  @Test
  fun `a provisioned wallet exists`() {
    provision()
    assertTrue(flows.walletExists())
  }

  @Test
  fun `a wallet with free attempts has no lock-out`() {
    provision()
    assertEquals(0L, flows.lockoutRemainingMs())
  }

  @Test
  fun `the lock-out counts down against the boot clock`() {
    provision()
    setFailures(10)
    val full = flows.lockoutRemainingMs()
    assertTrue(full > 0)
    clock.now = 10_000
    assertEquals(full - 10_000, flows.lockoutRemainingMs())
    clock.now = full + 1
    assertEquals(0L, flows.lockoutRemainingMs())
  }

  @Test
  fun `a deleted counter record on a live wallet reads as the longest lock-out`() {
    provision()
    attempts.state = null
    assertTrue(flows.lockoutRemainingMs() > 0)
  }

  @Test
  fun `the first backup passes no file and stores the file with the slot`() {
    provision()
    var received: Pair<ByteArray?, ByteArray>? = null
    val session = FakeSession(SlotLetter.A, onBackup = { file, store, _ ->
      received = file to store
      BackupWritten(ByteArray(5) { 9 }, ByteArray(8) { 7 })
    })
    flows.sealBackup(FakeCore(), session, ByteArray(14), LIST, NoHardware)
    assertNull(received?.first)
    assertArrayEquals(ByteArray(8) { 3 }, received?.second)
    assertArrayEquals(ByteArray(5) { 9 }, vault.backupFile())
    assertArrayEquals(ByteArray(8) { 7 }, vault.slots().first)
    assertArrayEquals(ByteArray(8) { 2 }, vault.slots().second)
  }

  @Test
  fun `a backup is sealed with the parameters made for backup files, not the ones for a slot`() {
    provision()
    val session = FakeSession(SlotLetter.A, onBackup = { _, _, _ -> BackupWritten(ByteArray(5) { 9 }, ByteArray(8) { 7 }) })
    flows.sealBackup(FakeCore(), session, ByteArray(14), LIST, NoHardware)
    assertEquals(backupParams, session.sealedWith)
  }

  @Test
  fun `the backup carries the stored wallet list`() {
    provision()
    var received: ByteArray? = null
    val session = FakeSession(SlotLetter.A, onBackup = { _, _, wallets ->
      received = wallets
      BackupWritten(ByteArray(5) { 9 }, ByteArray(8) { 7 })
    })
    flows.sealBackup(FakeCore(), session, ByteArray(14), LIST, NoHardware)
    assertArrayEquals(LIST, received)
  }

  @Test
  fun `a later backup passes the existing file and the slot's own store`() {
    provision()
    vault.writeSlotAndBackup(SlotLetter.A, ByteArray(8) { 1 }, ByteArray(5) { 9 })
    var received: Pair<ByteArray?, ByteArray>? = null
    val session = FakeSession(SlotLetter.B, onBackup = { file, store, _ ->
      received = file to store
      BackupWritten(ByteArray(6) { 8 }, ByteArray(8) { 6 })
    })
    flows.sealBackup(FakeCore(), session, ByteArray(14), LIST, NoHardware)
    assertArrayEquals(ByteArray(5) { 9 }, received?.first)
    assertArrayEquals(ByteArray(8) { 4 }, received?.second)
    assertArrayEquals(ByteArray(6) { 8 }, vault.backupFile())
    assertArrayEquals(ByteArray(8) { 1 }, vault.slots().first)
    assertArrayEquals(ByteArray(8) { 6 }, vault.slots().second)
  }

  @Test
  fun `a refused backup leaves the stored slot and file as they were`() {
    provision()
    val session = FakeSession(SlotLetter.A, onBackup = { _, _, _ -> throw KeyFailure(KeyFailureCode.PassphraseInUse) })
    val failure = assertThrows(KeyFailure::class.java) { flows.sealBackup(FakeCore(), session, ByteArray(14), LIST, NoHardware) }
    assertEquals(KeyFailureCode.PassphraseInUse, failure.code)
    assertNull(vault.backupFile())
    assertArrayEquals(ByteArray(8) { 1 }, vault.slots().first)
  }

  private fun bytes(text: String) = text.toByteArray()

  @Test
  fun `a second password from slot A replaces slot B and its store only`() {
    provision()
    val session = FakeSession(SlotLetter.A, onSealOther = { SealedPersona(ByteArray(8) { 5 }, ByteArray(8) { 6 }) })
    assertEquals(SecretOutcome.Done, flows.sealOther(FakeCore(), session, bytes("real one!!"), bytes("second one!"), null, NoHardware))
    assertArrayEquals(ByteArray(8) { 1 }, vault.slots().first)
    assertArrayEquals(ByteArray(8) { 5 }, vault.slots().second)
    assertArrayEquals(ByteArray(8) { 3 }, vault.stores().first)
    assertArrayEquals(ByteArray(8) { 6 }, vault.stores().second)
  }

  @Test
  fun `a second password from slot B does the same work on slot A`() {
    provision()
    val session = FakeSession(SlotLetter.B, onSealOther = { SealedPersona(ByteArray(8) { 5 }, ByteArray(8) { 6 }) })
    assertEquals(SecretOutcome.Done, flows.sealOther(FakeCore(), session, bytes("real one!!"), bytes("second one!"), null, NoHardware))
    assertArrayEquals(ByteArray(8) { 5 }, vault.slots().first)
    assertArrayEquals(ByteArray(8) { 2 }, vault.slots().second)
    assertArrayEquals(ByteArray(8) { 6 }, vault.stores().first)
    assertArrayEquals(ByteArray(8) { 4 }, vault.stores().second)
  }

  @Test
  fun `a second password equal to this one asks for a different one and writes nothing`() {
    provision()
    val before = files.files.mapValues { it.value.copyOf() }
    val session = FakeSession(SlotLetter.A, onSealOther = { throw KeyFailure(KeyFailureCode.PasswordsEqual) })
    assertEquals(SecretOutcome.DifferentRequired, flows.sealOther(FakeCore(), session, bytes("real one!!"), bytes("real one!!!"), null, NoHardware))
    before.forEach { (name, bytes) -> assertArrayEquals(bytes, files.files.getValue(name)) }
  }

  @Test
  fun `a second password the core will not set is weak and never reaches the session`() {
    provision()
    var called = false
    val session = FakeSession(SlotLetter.A, onSealOther = { called = true; SealedPersona(ByteArray(0), ByteArray(0)) })
    assertEquals(SecretOutcome.Weak, flows.sealOther(FakeCore { false }, session, bytes("real one!!"), bytes("password1234"), null, NoHardware))
    assertFalse(called)
  }

  @Test
  fun `removing the second password reseals the other slot`() {
    provision()
    val session = FakeSession(SlotLetter.B, onClearOther = { SealedPersona(ByteArray(8) { 7 }, ByteArray(8) { 8 }) })
    assertEquals(SecretOutcome.Done, flows.clearOther(session, bytes("real one!!"), NoHardware))
    assertEquals(listOf<String?>("real one!!"), session.currents)
    assertArrayEquals(ByteArray(8) { 7 }, vault.slots().first)
    assertArrayEquals(ByteArray(8) { 8 }, vault.stores().first)
    assertArrayEquals(ByteArray(8) { 2 }, vault.slots().second)
  }

  @Test
  fun `a password change reseals this slot against the other one`() {
    provision()
    var other: ByteArray? = null
    val session = FakeSession(SlotLetter.A, onChange = { _, slot -> other = slot; ByteArray(8) { 9 } })
    assertEquals(SecretOutcome.Done, flows.changePassword(FakeCore(), session, bytes("real one!!"), bytes("new password"), NoHardware))
    assertArrayEquals(ByteArray(8) { 2 }, other)
    assertArrayEquals(ByteArray(8) { 9 }, vault.slots().first)
    assertEquals(0L, attempts.state?.let(attemptCore::failures))
    assertEquals(listOf<String?>("real one!!"), session.currents)
  }

  @Test
  fun `a new presence key is sealed into this slot and the attempt counter is reset`() {
    provision()
    var sealed: ByteArray? = null
    val session = FakeSession(SlotLetter.A, onReplacePresence = { sealed = it; ByteArray(8) { 5 } })
    val key = ByteArray(65) { 4 }
    assertEquals(SecretOutcome.Done, flows.replacePresence(session, bytes("real one!!"), key, NoHardware))
    assertArrayEquals(key, sealed)
    assertArrayEquals(ByteArray(8) { 5 }, vault.slots().first)
    assertArrayEquals(ByteArray(8) { 2 }, vault.slots().second)
    assertEquals(0L, attempts.state?.let(attemptCore::failures))
  }

  @Test
  fun `a presence key the core refuses leaves the stored slot untouched`() {
    provision()
    val session = FakeSession(SlotLetter.A, onReplacePresence = { throw KeyFailure(KeyFailureCode.Internal) })
    assertEquals(SecretOutcome.Failed, flows.replacePresence(session, bytes("real one!!"), ByteArray(65), NoHardware))
    assertArrayEquals(ByteArray(8) { 1 }, vault.slots().first)
  }

  @Test
  fun `a session a legacy PIN opened changes its password with no current one`() {
    provision()
    val session = FakeSession(SlotLetter.A, onChange = { _, _ -> ByteArray(8) { 9 } })
    assertEquals(SecretOutcome.Done, flows.changePassword(FakeCore(), session, null, bytes("new password"), NoHardware))
    assertEquals(listOf<String?>(null), session.currents)
  }

  @Test
  fun `a new password that opens the other slot asks for a different one`() {
    provision()
    val session = FakeSession(SlotLetter.A, onChange = { _, _ -> throw KeyFailure(KeyFailureCode.PasswordsEqual) })
    assertEquals(SecretOutcome.DifferentRequired, flows.changePassword(FakeCore(), session, bytes("real one!!"), bytes("other one!!"), NoHardware))
    assertArrayEquals(ByteArray(8) { 1 }, vault.slots().first)
  }

  @Test
  fun `a weak new password is refused before the session sees it`() {
    provision()
    val session = FakeSession(SlotLetter.A, onChange = { _, _ -> error("must not run") })
    assertEquals(SecretOutcome.Weak, flows.changePassword(FakeCore(), session, bytes("real one!!"), bytes("short"), NoHardware))
  }

  @Test
  fun `a password unlock opens the slot it belongs to and resets the counter`() {
    provision()
    setFailures(3)
    val result = flows.unlockWithPassword(FakeCore(), bytes("other one!!"), NoHardware)
    val opened = result as WalletFlows.PasswordUnlock.Opened
    assertEquals(SlotLetter.B, opened.session.slot())
    assertFalse(opened.mustSetPassword)
    assertEquals(0L, attempts.state?.let(attemptCore::failures))
    assertFalse(AttemptCounter(attempts, attemptCore, clock).passwordRequired())
  }

  @Test
  fun `an old PIN still opens its slot and asks for a password to be set`() {
    provision()
    val opened = flows.unlockWithPassword(FakeCore(), bytes("123456"), NoHardware) as WalletFlows.PasswordUnlock.Opened
    assertEquals(SlotLetter.A, opened.session.slot())
    assertTrue(opened.mustSetPassword)
  }

  @Test
  fun `a wrong password is counted before the core runs`() {
    provision()
    var seenAttempts = -1
    val core = object : KeyCore by FakeCore() {
      override fun unlock(password: ByteArray, slotA: ByteArray, slotB: ByteArray, hardware: HardwareDevice): CoreSession {
        seenAttempts = this@WalletFlowsTest.attempts.state?.let(attemptCore::failures)?.toInt() ?: -1
        throw UnlockFailure(UnlockFailureCode.WrongPassword)
      }
    }
    assertEquals(WalletFlows.PasswordUnlock.Refused(SecretOutcome.Wrong(null)), flows.unlockWithPassword(core, bytes("nope nope!"), NoHardware))
    assertEquals(1, seenAttempts)
  }

  @Test
  fun `the tenth wrong password locks the entry and the next one is not tried`() {
    provision()
    val core = FakeCore()
    repeat(9) { flows.unlockWithPassword(core, bytes("nope nope!"), NoHardware) }
    val tenth = flows.unlockWithPassword(core, bytes("nope nope!"), NoHardware)
    assertEquals(WalletFlows.PasswordUnlock.Refused(SecretOutcome.LockedOut(30_000)), tenth)
    val tries = core.unlocks
    assertEquals(
      WalletFlows.PasswordUnlock.Refused(SecretOutcome.LockedOut(30_000)),
      flows.unlockWithPassword(core, bytes("real one!!"), NoHardware),
    )
    assertEquals(tries, core.unlocks)
  }

  @Test
  fun `the ninth wrong password says one try is left`() {
    provision()
    val core = FakeCore()
    repeat(8) { flows.unlockWithPassword(core, bytes("nope nope!"), NoHardware) }
    assertEquals(WalletFlows.PasswordUnlock.Refused(SecretOutcome.Wrong(1)), flows.unlockWithPassword(core, bytes("nope nope!"), NoHardware))
  }

  @Test
  fun `empty or oversized input costs no attempt`() {
    provision()
    val core = FakeCore()
    assertEquals(WalletFlows.PasswordUnlock.Refused(SecretOutcome.Wrong(null)), flows.unlockWithPassword(core, ByteArray(0), NoHardware))
    assertEquals(WalletFlows.PasswordUnlock.Refused(SecretOutcome.Wrong(null)), flows.unlockWithPassword(core, ByteArray(257) { 97 }, NoHardware))
    assertEquals(0, core.unlocks)
    assertEquals(0L, attempts.state?.let(attemptCore::failures))
  }

  @Test
  fun `a hardware failure is not a wrong password`() {
    provision()
    assertEquals(WalletFlows.PasswordUnlock.Refused(SecretOutcome.Failed), flows.unlockWithPassword(FakeCore(), bytes("broken!!!!"), NoHardware))
  }

  @Test
  fun `checking the current password accepts only the open slot's own`() {
    provision()
    val core = FakeCore()
    assertEquals(SecretOutcome.Done, flows.verifyPassword(core, SlotLetter.A, bytes("real one!!"), NoHardware))
    assertEquals(SecretOutcome.Wrong(null), flows.verifyPassword(core, SlotLetter.A, bytes("other one!!"), NoHardware))
    assertTrue(core.opened.all { it.closed })
  }
}

private val LIST = ByteArray(1040) { 4 }
