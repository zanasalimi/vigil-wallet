package app.vigil.signer.flow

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
import app.vigil.signer.core.InstallMode
import app.vigil.signer.core.KdfParams
import app.vigil.signer.core.PairedPeer
import app.vigil.signer.core.PairedRole
import app.vigil.signer.core.PairingSettings
import app.vigil.signer.core.PlannedVault
import app.vigil.signer.core.KeyFailure
import app.vigil.signer.core.KeyFailureCode
import app.vigil.signer.core.Prepared
import app.vigil.signer.core.ReleasedRequest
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
import app.vigil.signer.logic.AttemptRecord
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

private class MemoryAttempts(var record: AttemptRecord? = null) : AttemptStore {
  override fun read() = record

  override fun write(record: AttemptRecord) {
    this.record = record
  }
}

private class FixedClock(var now: Long = 0) : BootClock {
  override fun elapsedMillis() = now

  override fun bootId() = "boot-1"
}

private object NoHardware : HardwareDevice {
  override fun derive(slot: SlotLetter, input: ByteArray) = ByteArray(32)
}

private val params = KdfParams(1024u, 1u, 1u.toUByte())

/** Only the calls these flows make are real; the rest fail loudly if a flow strays into them. */
private class FakeSession(
  private val letter: SlotLetter,
  private val onBackup: (file: ByteArray?, store: ByteArray) -> BackupWritten = { _, _ -> BackupWritten(ByteArray(0), ByteArray(0)) },
  private val onSealOther: (ByteArray) -> SealedPersona = { SealedPersona(ByteArray(0), ByteArray(0)) },
  private val onClearOther: () -> SealedPersona = { SealedPersona(ByteArray(0), ByteArray(0)) },
  private val onChange: (ByteArray, ByteArray) -> ByteArray = { _, _ -> ByteArray(0) },
) : CoreSession {
  var closed = false
  override fun slot() = letter

  override fun backupSeal(
    passphrase: ByteArray,
    params: KdfParams,
    file: ByteArray?,
    store: ByteArray,
    hardware: HardwareDevice,
  ) = onBackup(file, store)

  override fun sealOther(newPassword: ByteArray, presenceKey: ByteArray?, hardware: HardwareDevice) = onSealOther(newPassword)

  override fun clearOther(hardware: HardwareDevice) = onClearOther()

  override fun address(index: UInt): String = error("unused")

  override fun installMode(): InstallMode = error("unused")

  override fun updateFilter(installSalt: ByteArray, filter: ByteArray, previousInserts: ByteArray, own: List<FilterEntry>): FilterUpdate =
    error("unused")

  override fun decoyAddress(index: UInt): String = error("unused")

  override fun beginPairing(role: PairedRole, account: UInt, label: String, settings: PairingSettings?): CorePairing = error("unused")

  override fun readPlan(peer: PairedPeer, parts: List<String>): PlannedVault = error("unused")

  override fun signPlan(peer: PairedPeer, salt: ByteArray): List<String> = error("unused")
  override fun signMove(peer: PairedPeer, pin: VaultPin): List<String> = error("unused")

  override fun signRelease(peer: PairedPeer, chainId: ULong, tx: VaultRequest.Safe, ownerSignature: ByteArray): List<String> = error("unused")

  override fun readRelease(peer: PairedPeer, parts: List<String>, vaults: List<VaultPin>): ReleasedRequest = error("unused")

  override fun answerRelease(peer: PairedPeer, chainId: ULong, tx: VaultRequest.Safe, signature: ByteArray): List<String> = error("unused")

  override fun readAnswer(peer: PairedPeer, chainId: ULong, tx: VaultRequest.Safe, parts: List<String>): ByteArray = error("unused")

  override fun replacement(chainId: ULong, replace: VaultRequest.ReplaceGuardian): GuardianReplacement = error("unused")
  override fun planVault(chainId: ULong, owner: String, guardian: String, cooldownSecs: UInt, salt: ByteArray): PlannedVault = error("unused")

  override fun prepare(input: SignInput): Prepared = error("unused")

  override fun sign(input: SignInput, confirmDigest: ByteArray, confirmation: Confirmation, hardware: HardwareDevice): ByteArray =
    error("unused")

  override fun storeOpen(sealed: ByteArray): ByteArray = error("unused")

  override fun storeSeal(document: ByteArray): ByteArray = error("unused")

  override fun changePassword(newPassword: ByteArray, otherSlot: ByteArray, hardware: HardwareDevice): ByteArray =
    onChange(newPassword, otherSlot)

  override fun biometricKey(): ByteArray = error("unused")

  override fun presenceKey(): ByteArray? = error("unused")

  override fun replacePresenceKey(password: ByteArray, presenceKey: ByteArray?, hardware: HardwareDevice): ByteArray = error("unused")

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

  override fun normalisePassword(text: String): ByteArray = text.toByteArray()

  override fun bip39Words(): List<String> = error("unused")

  override fun generateSeed(wordCount: WordCount): CoreSeed = error("unused")

  override fun seedFromWordIndices(packed: ByteArray): CoreSeed = error("unused")

  override fun calibrateKdf(): KdfParams = error("unused")

  override fun provision(
    seed: CoreSeed,
    mode: InstallMode,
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
    mode: InstallMode,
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
  private val flows = WalletFlows(vault, AttemptCounter(attempts, clock))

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
    attempts.record = AttemptRecord(0, 0, "boot-1")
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
    attempts.record = AttemptRecord(10, 0, "boot-1")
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
    attempts.record = null
    assertTrue(flows.lockoutRemainingMs() > 0)
  }

  @Test
  fun `the first backup passes no file and stores the file with the slot`() {
    provision()
    var received: Pair<ByteArray?, ByteArray>? = null
    val session = FakeSession(SlotLetter.A, onBackup = { file, store ->
      received = file to store
      BackupWritten(ByteArray(5) { 9 }, ByteArray(8) { 7 })
    })
    flows.sealBackup(session, ByteArray(14), params, NoHardware)
    assertNull(received?.first)
    assertArrayEquals(ByteArray(8) { 3 }, received?.second)
    assertArrayEquals(ByteArray(5) { 9 }, vault.backupFile())
    assertArrayEquals(ByteArray(8) { 7 }, vault.slots().first)
    assertArrayEquals(ByteArray(8) { 2 }, vault.slots().second)
  }

  @Test
  fun `a later backup passes the existing file and the slot's own store`() {
    provision()
    vault.writeSlotAndBackup(SlotLetter.A, ByteArray(8) { 1 }, ByteArray(5) { 9 })
    var received: Pair<ByteArray?, ByteArray>? = null
    val session = FakeSession(SlotLetter.B, onBackup = { file, store ->
      received = file to store
      BackupWritten(ByteArray(6) { 8 }, ByteArray(8) { 6 })
    })
    flows.sealBackup(session, ByteArray(14), params, NoHardware)
    assertArrayEquals(ByteArray(5) { 9 }, received?.first)
    assertArrayEquals(ByteArray(8) { 4 }, received?.second)
    assertArrayEquals(ByteArray(6) { 8 }, vault.backupFile())
    assertArrayEquals(ByteArray(8) { 1 }, vault.slots().first)
    assertArrayEquals(ByteArray(8) { 6 }, vault.slots().second)
  }

  @Test
  fun `a refused backup leaves the stored slot and file as they were`() {
    provision()
    val session = FakeSession(SlotLetter.A, onBackup = { _, _ -> throw KeyFailure(KeyFailureCode.PassphraseInUse) })
    val failure = assertThrows(KeyFailure::class.java) { flows.sealBackup(session, ByteArray(14), params, NoHardware) }
    assertEquals(KeyFailureCode.PassphraseInUse, failure.code)
    assertNull(vault.backupFile())
    assertArrayEquals(ByteArray(8) { 1 }, vault.slots().first)
  }

  private fun bytes(text: String) = text.toByteArray()

  @Test
  fun `a second password from slot A replaces slot B and its store only`() {
    provision()
    val session = FakeSession(SlotLetter.A, onSealOther = { SealedPersona(ByteArray(8) { 5 }, ByteArray(8) { 6 }) })
    assertEquals(SecretOutcome.Done, flows.sealOther(FakeCore(), session, bytes("second one!"), null, NoHardware))
    assertArrayEquals(ByteArray(8) { 1 }, vault.slots().first)
    assertArrayEquals(ByteArray(8) { 5 }, vault.slots().second)
    assertArrayEquals(ByteArray(8) { 3 }, vault.stores().first)
    assertArrayEquals(ByteArray(8) { 6 }, vault.stores().second)
  }

  @Test
  fun `a second password from slot B does the same work on slot A`() {
    provision()
    val session = FakeSession(SlotLetter.B, onSealOther = { SealedPersona(ByteArray(8) { 5 }, ByteArray(8) { 6 }) })
    assertEquals(SecretOutcome.Done, flows.sealOther(FakeCore(), session, bytes("second one!"), null, NoHardware))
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
    assertEquals(SecretOutcome.DifferentRequired, flows.sealOther(FakeCore(), session, bytes("real one!!!"), null, NoHardware))
    before.forEach { (name, bytes) -> assertArrayEquals(bytes, files.files.getValue(name)) }
  }

  @Test
  fun `a second password the core will not set is weak and never reaches the session`() {
    provision()
    var called = false
    val session = FakeSession(SlotLetter.A, onSealOther = { called = true; SealedPersona(ByteArray(0), ByteArray(0)) })
    assertEquals(SecretOutcome.Weak, flows.sealOther(FakeCore { false }, session, bytes("password1234"), null, NoHardware))
    assertFalse(called)
  }

  @Test
  fun `removing the second password reseals the other slot`() {
    provision()
    val session = FakeSession(SlotLetter.B, onClearOther = { SealedPersona(ByteArray(8) { 7 }, ByteArray(8) { 8 }) })
    assertEquals(SecretOutcome.Done, flows.clearOther(session, NoHardware))
    assertArrayEquals(ByteArray(8) { 7 }, vault.slots().first)
    assertArrayEquals(ByteArray(8) { 8 }, vault.stores().first)
    assertArrayEquals(ByteArray(8) { 2 }, vault.slots().second)
  }

  @Test
  fun `a password change reseals this slot against the other one`() {
    provision()
    var other: ByteArray? = null
    val session = FakeSession(SlotLetter.A, onChange = { _, slot -> other = slot; ByteArray(8) { 9 } })
    assertEquals(SecretOutcome.Done, flows.changePassword(FakeCore(), session, bytes("new password"), NoHardware))
    assertArrayEquals(ByteArray(8) { 2 }, other)
    assertArrayEquals(ByteArray(8) { 9 }, vault.slots().first)
    assertEquals(0, attempts.record?.attempts)
  }

  @Test
  fun `a new password that opens the other slot asks for a different one`() {
    provision()
    val session = FakeSession(SlotLetter.A, onChange = { _, _ -> throw KeyFailure(KeyFailureCode.PasswordsEqual) })
    assertEquals(SecretOutcome.DifferentRequired, flows.changePassword(FakeCore(), session, bytes("other one!!"), NoHardware))
    assertArrayEquals(ByteArray(8) { 1 }, vault.slots().first)
  }

  @Test
  fun `a weak new password is refused before the session sees it`() {
    provision()
    val session = FakeSession(SlotLetter.A, onChange = { _, _ -> error("must not run") })
    assertEquals(SecretOutcome.Weak, flows.changePassword(FakeCore(), session, bytes("short"), NoHardware))
  }

  @Test
  fun `a password unlock opens the slot it belongs to and resets the counter`() {
    provision()
    attempts.record = AttemptRecord(3, 0, "boot-1")
    val result = flows.unlockWithPassword(FakeCore(), bytes("other one!!"), NoHardware)
    val opened = result as WalletFlows.PasswordUnlock.Opened
    assertEquals(SlotLetter.B, opened.session.slot())
    assertFalse(opened.mustSetPassword)
    assertEquals(0, attempts.record?.attempts)
    assertFalse(AttemptCounter(attempts, clock).passwordRequired())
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
        seenAttempts = attempts.record?.attempts ?: -1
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
    assertEquals(0, attempts.record?.attempts)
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
