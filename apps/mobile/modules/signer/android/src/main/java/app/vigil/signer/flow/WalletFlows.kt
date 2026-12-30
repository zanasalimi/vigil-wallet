package app.vigil.signer.flow

import app.vigil.signer.core.CoreSession
import app.vigil.signer.core.HardwareDevice
import app.vigil.signer.core.KdfParams
import app.vigil.signer.core.KeyFailure
import app.vigil.signer.core.KeyFailureCode
import app.vigil.signer.core.KeyCore
import app.vigil.signer.core.UnlockFailure
import app.vigil.signer.core.UnlockFailureCode
import app.vigil.signer.core.SlotLetter
import app.vigil.signer.hardware.Vault
import app.vigil.signer.logic.AttemptCounter
import app.vigil.signer.logic.AttemptGate
import app.vigil.signer.logic.EntryVerdict
import app.vigil.signer.logic.LockedOutException
import app.vigil.signer.logic.PasswordRules
import app.vigil.signer.logic.SecretOutcome
import app.vigil.signer.logic.entryVerdict

/**
 * The stored-state half of the wallet flows that the screens drive: what exists, what is
 * locked out, and what is written where when a password, a backup, a second password or a
 * restore completes. It holds no view and reads no text field, so a JVM test can run all of it.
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
   * file whose section key the slot no longer holds. A backup file leaves the phone, so its key
   * derivation is stronger than the one that guards a slot.
   */
  fun sealBackup(
    core: KeyCore,
    session: CoreSession,
    passphrase: ByteArray,
    wallets: ByteArray,
    hardware: HardwareDevice,
  ) {
    val slot = session.slot()
    val (storeA, storeB) = vault.stores()
    val written = session.backupSeal(
      passphrase,
      core.calibrateBackupKdf(),
      vault.backupFile(),
      if (slot == SlotLetter.A) storeA else storeB,
      wallets,
      hardware,
    )
    vault.writeSlotAndBackup(slot, written.slotBlob, written.file)
  }

  sealed interface PasswordUnlock {
    data class Opened(val session: CoreSession, val mustSetPassword: Boolean) : PasswordUnlock

    data class Refused(val outcome: SecretOutcome) : PasswordUnlock
  }

  /**
   * Opens whichever slot [password] belongs to. The attempt is counted before the key
   * derivation starts. Input that cannot be any password is turned away without costing an
   * attempt. A slot that opened with a secret the core would no longer accept as a new password,
   * such as an old PIN, has to set one now.
   */
  fun unlockWithPassword(core: KeyCore, password: ByteArray, hardware: HardwareDevice): PasswordUnlock {
    val result = open(core, password, hardware)
    if (result !is PasswordUnlock.Opened) return result
    counter.passwordSucceeded()
    // If the core cannot answer, the user is not forced through a step that could not finish.
    val mustSet = !runCatching { core.passwordSettable(password) }.getOrDefault(true)
    return PasswordUnlock.Opened(result.session, mustSet)
  }

  private fun open(core: KeyCore, password: ByteArray, hardware: HardwareDevice): PasswordUnlock {
    if (password.isEmpty() || password.size > PasswordRules.MAX_BYTES) return PasswordUnlock.Refused(SecretOutcome.Wrong(null))
    try {
      counter.begin()
    } catch (locked: LockedOutException) {
      return PasswordUnlock.Refused(SecretOutcome.LockedOut(locked.remainingMillis))
    }
    val (slotA, slotB) = vault.slots()
    return try {
      PasswordUnlock.Opened(core.unlock(password, slotA, slotB, hardware), mustSetPassword = false)
    } catch (failure: UnlockFailure) {
      PasswordUnlock.Refused(refusal(failure.code == UnlockFailureCode.WrongPassword))
    }
  }

  /**
   * A counted check that [password] opens the slot that is open now, by opening both slots
   * again. The other slot's password is wrong here, and says so in the same words.
   */
  fun verifyPassword(core: KeyCore, expected: SlotLetter, password: ByteArray, hardware: HardwareDevice): SecretOutcome =
    when (val result = open(core, password, hardware)) {
      is PasswordUnlock.Refused -> result.outcome
      is PasswordUnlock.Opened -> {
        val matches = result.session.slot() == expected
        result.session.close()
        if (matches) {
          counter.passwordSucceeded()
          SecretOutcome.Done
        } else {
          refusal(wrongPassword = true)
        }
      }
    }

  /**
   * Re-seals the open slot under [newPassword]. The check against the other slot is a counted
   * attempt, and a password that opens it is refused in the same words as a weak one.
   */
  fun changePassword(core: KeyCore, session: CoreSession, current: ByteArray?, newPassword: ByteArray, hardware: HardwareDevice): SecretOutcome {
    if (!settable(core, newPassword)) return SecretOutcome.Weak
    val slot = session.slot()
    val (slotA, slotB) = vault.slots()
    return counted {
      val blob = session.changePassword(current, newPassword, if (slot == SlotLetter.A) slotB else slotA, hardware)
      vault.writeSlot(slot, blob)
      counter.passwordSucceeded()
      SecretOutcome.Done
    }
  }

  /**
   * Seals a freshly made presence public key into the open slot after a counted password check. The
   * stored slot only changes once the core has sealed the new one.
   */
  fun replacePresence(session: CoreSession, password: ByteArray, presenceKey: ByteArray, hardware: HardwareDevice): SecretOutcome =
    counted {
      vault.writeSlot(session.slot(), session.replacePresenceKey(password, presenceKey, hardware))
      counter.passwordSucceeded()
      SecretOutcome.Done
    }

  /**
   * Seals the other slot under [newPassword] with an empty store. The same calls and writes
   * from either slot, so nothing here depends on which persona is open.
   */
  fun sealOther(
    core: KeyCore,
    session: CoreSession,
    current: ByteArray?,
    newPassword: ByteArray,
    presenceKey: ByteArray?,
    hardware: HardwareDevice,
  ): SecretOutcome {
    if (!settable(core, newPassword)) return SecretOutcome.Weak
    return counted {
      val sealed = session.sealOther(current, newPassword, presenceKey, hardware)
      vault.writePersona(other(session.slot()), sealed.slot, sealed.store)
      counter.passwordSucceeded()
      SecretOutcome.Done
    }
  }

  /** Seals the other slot under a key nobody keeps, so no password opens it. */
  fun clearOther(session: CoreSession, current: ByteArray, hardware: HardwareDevice): SecretOutcome =
    try {
      val sealed = session.clearOther(current, hardware)
      vault.writePersona(other(session.slot()), sealed.slot, sealed.store)
      SecretOutcome.Done
    } catch (failure: KeyFailure) {
      SecretOutcome.Failed
    }

  private fun settable(core: KeyCore, password: ByteArray): Boolean = runCatching { core.passwordSettable(password) }.getOrDefault(false)

  private inline fun counted(block: () -> SecretOutcome): SecretOutcome =
    try {
      counter.begin()
      block()
    } catch (locked: LockedOutException) {
      SecretOutcome.LockedOut(locked.remainingMillis)
    } catch (failure: KeyFailure) {
      when (failure.code) {
        KeyFailureCode.PasswordsEqual -> SecretOutcome.DifferentRequired
        KeyFailureCode.WeakPassword, KeyFailureCode.InvalidPassword -> SecretOutcome.Weak
        else -> SecretOutcome.Failed
      }
    }

  /** What the entry says after a failed attempt, from the counter as it stands now. */
  fun refusal(wrongPassword: Boolean): SecretOutcome =
    when (val verdict = entryVerdict(counter.gate(), wrongPassword, counter.failedAttempts)) {
      is EntryVerdict.LockedOut -> SecretOutcome.LockedOut(verdict.remainingMillis)
      is EntryVerdict.Wrong -> SecretOutcome.Wrong(verdict.triesLeft)
      EntryVerdict.Failed -> SecretOutcome.Failed
    }

  private fun other(slot: SlotLetter) = if (slot == SlotLetter.A) SlotLetter.B else SlotLetter.A
}
