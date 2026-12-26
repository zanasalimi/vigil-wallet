package app.vigil.signer.logic

/** What submitting the password field does. Chosen by the screen, carried out natively. */
enum class SecretPurpose(val wire: String) {
  Unlock("unlock"),
  Set("set"),
  ConfirmSet("confirm_set"),
  Change("change"),
  Second("second"),
  SignFallback("sign_fallback"),
  Erase("erase"),

  /** Checks the open persona's password and changes nothing, for an action the app guards. */
  Confirm("confirm"),

  /** The current password, then a new one twice: all three entries and the change in one field. */
  Replace("replace"),

  /**
   * The password of a backup file, typed on the page that saves it. It is staged here and used by
   * the save that follows; the page draws the meter from the score the field reports.
   */
  BackupFile("backup_file"),

  /** A private key to import, typed or pasted into a native window. */
  ImportKey("import_key"),
  ;

  /** Only a key is long enough to need the clipboard; a password never goes through it. */
  val allowsPaste: Boolean
    get() = this == ImportKey

  /** The steps where a new password is chosen show the rule lines and the strength meter. */
  val choosesPassword: Boolean
    get() = this == Set || this == Change || this == Second || this == Replace

  companion object {
    fun fromWire(wire: String): SecretPurpose? = entries.firstOrNull { it.wire == wire }
  }
}

/** The submit button's text, named by key; the words themselves come from native copy. */
enum class SubmitLabel(val wire: String) {
  Unlock("unlock"),
  Continue("continue"),
  Next("next"),
  Done("done"),
  Erase("erase"),
  Set("set"),
  Change("change"),
  Second("second"),
  ;

  companion object {
    fun fromWire(wire: String): SubmitLabel? = entries.firstOrNull { it.wire == wire }
  }
}

/** Which words a new password's first entry carries as its placeholder, by key. */
enum class Placeholder(val wire: String) {
  New("new"),
  Second("second"),
  ;

  companion object {
    fun fromWire(wire: String): Placeholder? = entries.firstOrNull { it.wire == wire }
  }
}

/** How a submit ended. Only the outcome crosses to JavaScript, never a character or a length. */
sealed interface SecretOutcome {
  data class Unlocked(val mustSetPassword: Boolean) : SecretOutcome

  /** [triesLeft] is drawn in the native view and not sent. */
  data class Wrong(val triesLeft: Int?) : SecretOutcome

  data class LockedOut(val remainingMillis: Long) : SecretOutcome

  data object Weak : SecretOutcome

  data object Mismatch : SecretOutcome

  data object DifferentRequired : SecretOutcome

  data object Done : SecretOutcome

  data object Cancelled : SecretOutcome

  data object Failed : SecretOutcome
}

fun SecretOutcome.toEvent(): Map<String, Any> =
  when (this) {
    is SecretOutcome.Unlocked -> mapOf("outcome" to "unlocked", "mustSetPassword" to mustSetPassword)
    is SecretOutcome.Wrong -> mapOf("outcome" to "wrong")
    is SecretOutcome.LockedOut -> mapOf("outcome" to "locked_out", "remainingMs" to remainingMillis)
    SecretOutcome.Weak -> mapOf("outcome" to "weak")
    SecretOutcome.Mismatch -> mapOf("outcome" to "mismatch")
    SecretOutcome.DifferentRequired -> mapOf("outcome" to "different_required")
    SecretOutcome.Done -> mapOf("outcome" to "done")
    SecretOutcome.Cancelled -> mapOf("outcome" to "cancelled")
    SecretOutcome.Failed -> mapOf("outcome" to "failed")
  }

/** Whether a submit is running, so the app can show a spinner; no text and no length. */
fun submittingEvent(submitting: Boolean): Map<String, Any> = mapOf("submitting" to submitting)

/** Whether the field is empty, and only for the steps whose Next button needs it. */
fun stateEvent(purpose: SecretPurpose, empty: Boolean): Map<String, Any>? =
  if (purpose == SecretPurpose.Set || purpose == SecretPurpose.ConfirmSet || purpose == SecretPurpose.Second || purpose == SecretPurpose.BackupFile) {
    mapOf("empty" to empty)
  } else {
    null
  }

/** The backup password's strength, 0 to 4: all the page learns about what was typed. */
fun scoreEvent(score: Int): Map<String, Any> = mapOf("empty" to (score == 0), "score" to score)
