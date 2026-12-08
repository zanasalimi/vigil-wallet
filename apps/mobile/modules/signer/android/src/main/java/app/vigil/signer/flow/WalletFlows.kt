package app.vigil.signer.flow

import app.vigil.signer.core.CoreSession
import app.vigil.signer.core.HardwareDevice
import app.vigil.signer.core.KdfParams
import app.vigil.signer.core.KeyFailure
import app.vigil.signer.core.KeyFailureCode
import app.vigil.signer.core.SlotLetter
import app.vigil.signer.hardware.Vault
import app.vigil.signer.logic.AttemptCounter
import app.vigil.signer.logic.AttemptGate

/**
 * The stored-state half of the wallet flows that the screens drive: what exists, what is
 * locked out, and what is written where when a backup, a second PIN or a restore completes.
 * It holds no view and asks for no PIN, so a JVM test can run all of it.
 */
class WalletFlows(private val vault: Vault, private val counter: AttemptCounter) {
  fun walletExists(): Boolean = runCatching { vault.isProvisioned() }.getOrDefault(false)

  /**
   * A device with no wallet has no counter record, which the counter reads as the longest
   * lock-out, so "no wallet" is answered first.
   */
  fun lockoutRemainingMs(): Long {
    if (!walletExists()) return 0
    return (counter.gate() as? AttemptGate.LockedOut)?.remainingMillis ?: 0
  }

  /**
   * Seals this persona's section of the backup. The existing file goes in whenever there is
   * one, because the core refuses to begin a second file for a slot that already wrote to the
   * first. The slot and the file are stored in one step: one without the other would leave a
   * file whose section key the slot no longer holds.
   */
  fun sealBackup(
    session: CoreSession,
    passphrase: ByteArray,
    params: KdfParams,
    hardware: HardwareDevice,
  ) {
    val slot = session.slot()
    val (storeA, storeB) = vault.stores()
    val written = session.backupSeal(
      passphrase,
      params,
      vault.backupFile(),
      if (slot == SlotLetter.A) storeA else storeB,
      hardware,
    )
    vault.writeSlotAndBackup(slot, written.slotBlob, written.file)
  }

  /**
   * Seals the second persona under [duressPin] and stores it where slot B was. Only slot A can
   * do this; from slot B the core answers like any other failure.
   */
  fun sealDecoy(
    session: CoreSession,
    duressPin: ByteArray,
    presenceKeyB: ByteArray?,
    hardware: HardwareDevice,
  ) {
    if (session.slot() != SlotLetter.A) throw KeyFailure(KeyFailureCode.NotAvailable)
    val sealed = session.sealDecoy(duressPin, presenceKeyB, hardware)
    vault.writePersona(SlotLetter.B, sealed.slot, sealed.store)
  }
}
