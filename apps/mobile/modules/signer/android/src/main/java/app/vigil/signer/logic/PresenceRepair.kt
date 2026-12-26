package app.vigil.signer.logic

/**
 * Making the presence key again after a password signature. The signature already exists by the
 * time this runs, so nothing here may change how signing ends: any failure only leaves the next
 * signature on the password, which still works.
 */
object PresenceRepair {
  /** True when the new key is sealed into the slot; otherwise the key is dropped so both sides agree. */
  fun attempt(create: () -> ByteArray, seal: (ByteArray) -> SecretOutcome, discard: () -> Unit): Boolean {
    val sealed = try {
      seal(create()) == SecretOutcome.Done
    } catch (failure: Exception) {
      false
    }
    if (!sealed) {
      try {
        discard()
      } catch (failure: Exception) {
        // Nothing more can be done; a leftover alias is replaced by the next repair.
      }
    }
    return sealed
  }
}
