package app.vigil.signer.flow

import app.vigil.signer.core.BackupWritten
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
  private val onDecoy: () -> SealedPersona = { SealedPersona(ByteArray(0), ByteArray(0)) },
) : CoreSession {
  override fun slot() = letter

  override fun backupSeal(
    passphrase: ByteArray,
    params: KdfParams,
    file: ByteArray?,
    store: ByteArray,
    hardware: HardwareDevice,
  ) = onBackup(file, store)

  override fun sealDecoy(duressPin: ByteArray, presenceKeyB: ByteArray?, hardware: HardwareDevice) = onDecoy()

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

  override fun replacedPin(chainId: ULong, replace: VaultRequest.ReplaceGuardian): VaultPin = error("unused")

  override fun replacement(chainId: ULong, replace: VaultRequest.ReplaceGuardian): GuardianReplacement = error("unused")
  override fun planVault(chainId: ULong, owner: String, guardian: String, cooldownSecs: UInt, salt: ByteArray): PlannedVault = error("unused")

  override fun prepare(input: SignInput): Prepared = error("unused")

  override fun sign(input: SignInput, confirmDigest: ByteArray, confirmation: Confirmation, hardware: HardwareDevice): ByteArray =
    error("unused")

  override fun storeOpen(sealed: ByteArray): ByteArray = error("unused")

  override fun storeSeal(document: ByteArray): ByteArray = error("unused")

  override fun changePin(newPin: ByteArray, otherSlot: ByteArray, hardware: HardwareDevice): ByteArray = error("unused")

  override fun biometricKey(): ByteArray = error("unused")

  override fun presenceKey(): ByteArray? = error("unused")

  override fun replacePresenceKey(pin: ByteArray, presenceKey: ByteArray?, hardware: HardwareDevice): ByteArray = error("unused")

  override fun revealSeed(pin: ByteArray, hardware: HardwareDevice): ByteArray = error("unused")

  override fun lock() = Unit

  override fun close() = Unit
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
    attempts.record = AttemptRecord(6, 0, "boot-1")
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

  @Test
  fun `the second PIN replaces slot B and its store only`() {
    provision()
    val session = FakeSession(SlotLetter.A, onDecoy = { SealedPersona(ByteArray(8) { 5 }, ByteArray(8) { 6 }) })
    flows.sealDecoy(session, ByteArray(6), null, NoHardware)
    assertArrayEquals(ByteArray(8) { 1 }, vault.slots().first)
    assertArrayEquals(ByteArray(8) { 5 }, vault.slots().second)
    assertArrayEquals(ByteArray(8) { 3 }, vault.stores().first)
    assertArrayEquals(ByteArray(8) { 6 }, vault.stores().second)
  }

  @Test
  fun `the second PIN cannot be set from slot B and writes nothing`() {
    provision()
    val before = files.files.mapValues { it.value.copyOf() }
    val session = FakeSession(SlotLetter.B)
    val failure = assertThrows(KeyFailure::class.java) { flows.sealDecoy(session, ByteArray(6), null, NoHardware) }
    assertEquals(KeyFailureCode.NotAvailable, failure.code)
    before.forEach { (name, bytes) -> assertArrayEquals(bytes, files.files.getValue(name)) }
  }

  @Test
  fun `a refused second PIN writes nothing`() {
    provision()
    val before = files.files.mapValues { it.value.copyOf() }
    val session = FakeSession(SlotLetter.A, onDecoy = { throw KeyFailure(KeyFailureCode.PinsEqual) })
    assertThrows(KeyFailure::class.java) { flows.sealDecoy(session, ByteArray(6), null, NoHardware) }
    before.forEach { (name, bytes) -> assertArrayEquals(bytes, files.files.getValue(name)) }
  }
}
