package app.vigil.signer.ui

/**
 * Text for the native screens, keyed to the copy ids of the product specs. Text for anything a
 * transaction does comes from the core's summary; only the stable wording lives here.
 */
internal object Copy {
  const val LOCK_TITLE = "Welcome back"
  const val LOCK_PIN = "Enter your PIN"
  const val LOCK_PASSCODE = "Enter your passcode"
  const val UNLOCKING = "Unlocking"
  const val WRONG_PIN = "Wrong PIN. Try again."
  const val WRONG_PIN_WARNING = "Wrong PIN. One more wrong try adds a 30-second wait."
  const val LOCKED_OUT_TITLE = "Too many tries"
  fun lockedOutBody(countdown: String) = "Try again in $countdown. Your wallet stays safe and is never erased."
  const val CREATE_PIN_TITLE = "Create a PIN"
  const val CREATE_PIN_BODY = "6 digits to unlock Vigil."
  const val CONFIRM_PIN_TITLE = "Enter it again"
  const val CONFIRM_PIN_BODY = "So we know it's the one you meant."
  const val CREATE_PASSCODE_TITLE = "Create a passcode"
  const val CREATE_PASSCODE_BODY = "8 or more characters. Harder to guess than a PIN."
  const val USE_PASSCODE = "Use a passcode instead"
  const val USE_PIN = "Use a 6-digit PIN"
  const val PIN_MISMATCH = "Those PINs don't match. Try again."
  const val WEAK_PIN = "This PIN is too easy to guess. Choose another."
  const val PASSCODE_SHORT = "Use at least 8 characters."
  const val PASSCODE_CHARS = "Use letters, numbers and symbols from a standard keyboard."
  const val DURESS_TITLE = "Create a second PIN"
  const val BACKUP_TITLE = "Choose a backup password"
  const val BACKUP_BODY = "12 or more characters. You need it to open this backup, and it can't be your PIN."
  const val BACKUP_CONFIRM_TITLE = "Enter it again"
  const val BACKUP_CONFIRM_BODY = "So we know it's the one you meant."
  const val BACKUP_WEAK = "Too easy to guess. Use 12 or more characters that aren't a common phrase."
  const val BACKUP_IN_USE = "This can't be used as a backup password. Choose another."
  const val BACKUP_MISMATCH = "Those passwords don't match. Try again."
  const val RESTORE_TITLE = "Enter your backup password"
  const val RESTORE_BODY = "The password you chose when you made this backup."
  const val RESTORE_WRONG = "That password didn't open the file. Check it, or pick the right file."
  const val CURRENT_PIN_TITLE = "Enter your current PIN"
  const val NEW_PIN_TITLE = "Create a new PIN"
  const val SIGN_PIN_TITLE = "Confirm with your PIN"
  const val SIGN_PIN_BODY = "This phone has no screen lock, so your PIN confirms every signature."
  const val ERASE_PIN_TITLE = "Enter your PIN to erase"
  const val PIN_FAILED = "Couldn't check that. Try again."
  const val ENTERED_FORMAT = "%d of %d digits entered"
  const val DELETE = "Delete"
  const val SUBMIT = "Continue"
  const val CANCEL = "Cancel"
  const val BIOMETRIC_KEY_FINGERPRINT = "Use fingerprint"
  const val UNLOCK_TITLE = "Unlock Vigil"
  const val BIOMETRIC_ENROL_TITLE = "Turn on biometric unlock"
  const val BIOMETRIC_CHANGED_TITLE = "Fingerprints changed on this phone"
  const val BIOMETRIC_CHANGED_BODY = "For your safety, unlock with your PIN."
  const val BIOMETRIC_LOCKED = "Fingerprint is locked after too many tries. Use your PIN."
  const val USE_DEVICE_PIN = "Use PIN"
  const val ERASE_TITLE = "Erase Vigil from this phone"

  const val REVEAL_TITLE = "Your recovery phrase"
  const val REVEAL_BODY = "Write them down in order. Anyone who has them can take everything."
  const val HOLD_TO_REVEAL = "Hold to reveal"
  const val HIDDEN_STATUS = "Hidden · screenshots blocked"
  const val REVEALED_STATUS = "Visible while you hold"
  const val WROTE_DOWN = "I wrote them down"
  const val DONE = "Done"
  const val CHECK_MY_WORDS = "Check my words"
  const val SCREEN_READER_TITLE = "Your screen reader will read the words aloud."
  const val SCREEN_READER_BODY = "Make sure nobody can hear."
  const val REVEAL = "Reveal"
  const val CHECK_TITLE = "Quick check"
  fun checkBody(positions: String) = "Tap $positions. This proves your paper copy is right."
  fun wrongWord(position: Int) = "That's not word #$position. Check your paper and try again."
  const val PICKER_TITLE = "Enter your recovery phrase"
  const val PICKER_BODY = "Pick each word from the list. Your keyboard never sees it."
  const val WORDS_12 = "12 words"
  const val WORDS_24 = "24 words"
  const val IMPORT = "Import"
  const val PASTE = "Paste"
  const val PASTED = "Words pasted. We cleared your clipboard."
  const val BAD_CHECKSUM = "These words aren't a valid recovery phrase. Check each word and its order."
  const val PASTE_NOT_PHRASE = "The clipboard doesn't contain a recovery phrase."
  const val UNSUPPORTED_LENGTH = "Vigil supports 12- and 24-word phrases. Phrases of other lengths can't be imported."
  const val CLEAR_WORDS_TITLE = "Clear these words?"
  const val CLEAR_WORDS_BODY = "The words you picked won't be saved."
  const val CLEAR = "Clear"
  const val KEEP_EDITING = "Keep editing"
  fun wordSlot(position: Int) = "Word $position"
  const val EMPTY_SLOT = "empty"

  const val BADGE_SAFE = "Looks safe"
  const val BADGE_CAUTION = "Check this"
  const val BADGE_BLOCKED = "Blocked"
  const val SIGN = "Sign"
  const val HOLD_TO_SIGN = "Hold to sign"
  const val CONFIRM_SIGN = "Confirm sign"
  const val SIGNING = "Signing"
  const val REJECT = "Reject"
  const val CLOSE = "Close"
  const val SIGN_ANYWAY = "Sign anyway"
  const val ACKNOWLEDGE_FAILURE = "I understand it will probably fail and still cost a fee."
  const val PREDICTED = "Predicted by Vigil's server"
  const val UNLIMITED = "Unlimited"
  const val PRESENCE_TITLE = "Confirm to sign"
  const val PRESENCE_HELP = "Signing needs your fingerprint, face or phone passcode. Try again, or reject."
  const val SIGN_FAILED = "Something went wrong preparing this signature. Nothing was signed. Try again."
  const val YOU = "You"
  const val DETAILS = "Details"
  const val NOTHING_LEAVES = "Nothing leaves your wallet"
  const val UNREADABLE_AMOUNT = "Amount can't be shown"
  const val LEAVES = "Leaves your wallet"
  const val ARRIVES = "Arrives"
  const val APPROVES = "Gives permission to spend"
  const val NETWORK = "Network"
  const val FROM = "From"
  const val TO = "To"
  const val CONTRACT = "Contract"
  const val AMOUNT = "Amount"
  const val NONCE = "Nonce"
  const val NETWORK_FEE = "Network fee"
  const val L1_FEE = "Layer 1 fee, estimate"
  const val RAW_DATA = "Raw data"
  const val MESSAGE = "Message"
  const val CONTRACT_CREATION = "New contract"

  /** One plain sentence per reason code. Unknown codes fall back, so a new code is never shown as nothing. */
  val reasons: Map<String, String> = mapOf(
    "eth_sign_unsupported" to "Vigil never signs eth_sign. This kind of signature can approve anything without showing what.",
    "binary_message" to "This message can't be read. It's raw data, not text, so Vigil won't sign it.",
    "hash_shaped_message" to "This message can't be read. It's raw data, not text, so Vigil won't sign it.",
    "empty_message" to "This message is empty, so there is nothing to sign.",
    "typed_data_disabled" to "Vigil can't read this signature yet. Typed-data signatures are supported in a later version.",
    "unsupported_typed_data" to "Vigil can't read this signature yet.",
    "chain_id_mismatch" to "Wrong network. This transaction is for a different chain than the request said.",
    "domain_chain_mismatch" to "Wrong network. The signature is for a different chain than the request said.",
    "unknown_chain" to "Vigil doesn't support this network.",
    "pre_eip155" to "Old transaction format. It can be replayed on other networks.",
    "eip7702_not_allowed" to "Account delegation isn't allowed. This would hand control of your account to another contract.",
    "unsupported_transaction_type" to "Vigil can't read this kind of transaction.",
    "malformed_input" to "This request is damaged and can't be read.",
    "simulation_reverted" to "This transaction will probably fail. If you sign, you'll still pay the network fee.",
    "verdict_unavailable" to "Vigil's server didn't answer, so we can't show what this will do. Hold to sign only if you trust where it came from.",
    "simulation_failed" to "The check of this transaction failed, so we can't show what it will do.",
    "contract_call" to "This asks a contract to do something. Vigil shows the predicted result but can't confirm the contract's intent yet.",
    "personal_message" to "Signatures can log you in, and some sites use them to take action for you. Only sign if you started this.",
    "delta_mismatch" to "The check shows a different amount leaving than you are sending.",
    "unlimited_approval" to "This lets a contract spend an unlimited amount of this token.",
    "approval_for_all" to "This lets a contract move all of your tokens in a collection.",
    "unknown_token_outflow" to "This sends a token Vigil doesn't recognise.",
    "sources_disagree" to "Vigil's network sources disagree about the latest state.",
  )
  const val GENERIC_CAUTION = "Vigil can't fully check this. Review it carefully."
  const val GENERIC_BLOCKED = "Vigil won't sign this."

  fun reason(code: String): String? = reasons[code]
}
