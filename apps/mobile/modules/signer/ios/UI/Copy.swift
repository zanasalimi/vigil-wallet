import Foundation

/// User-facing text for the native screens, keyed by the copy ids of the product specs. Text for
/// anything a transaction does comes from the core's summary, not from here.
enum Copy {
  // Lock and PIN
  static let lockTitle = "Welcome back"
  static let lockPinSubtitle = "Enter your PIN"
  static let lockPasscodeSubtitle = "Enter your passcode"
  static let unlocking = "Unlocking"
  static let wrongPin = "Wrong PIN. Try again."
  static let wrongPinWarning = "Wrong PIN. One more wrong try adds a 30-second wait."
  static let lockedOutTitle = "Too many tries"
  static func lockedOutBody(_ countdown: String) -> String {
    "Try again in \(countdown). Your wallet stays safe and is never erased."
  }
  static let createPinTitle = "Create a PIN"
  static let createPinSubtitle = "6 digits to unlock Vigil."
  static let confirmPinTitle = "Enter it again"
  static let confirmPinSubtitle = "So we know it's the one you meant."
  static let createPasscodeTitle = "Create a passcode"
  static let createPasscodeSubtitle = "8 or more characters. Harder to guess than a PIN."
  static let usePasscode = "Use a passcode instead"
  static let usePin = "Use a 6-digit PIN"
  static let pinMismatch = "Those PINs don't match. Try again."
  static let weakPin = "This PIN is too easy to guess. Choose another."
  static let passcodeShort = "Use at least 8 characters."
  static let passcodeChars = "Use letters, numbers and symbols from a standard keyboard."
  static let currentPinTitle = "Enter your current PIN"
  static let duressTitle = "Create a second PIN"
  static let backupTitle = "Choose a backup password"
  static let backupBody = "12 or more characters. You need it to open this backup, and it can't be your PIN."
  static let backupConfirmTitle = "Enter it again"
  static let backupWeak = "Too easy to guess. Use 12 or more characters that aren't a common phrase."
  static let backupInUse = "This can't be used as a backup password. Choose another."
  static let backupMismatch = "Those passwords don't match. Try again."
  static let restoreTitle = "Enter your backup password"
  static let restoreBody = "The password you chose when you made this backup."
  static let restoreWrong = "That password didn't open the file. Check it, or pick the right file."
  static let opening = "Opening"
  static let newPinTitle = "Create a new PIN"
  static let unlockReason = "Unlock Vigil"
  static let biometricReason = "Turn on biometric unlock for Vigil"
  static let unlockFailed = "Couldn't unlock Vigil. Restart the app and try again."
  static let biometricChangedTitle = "Biometrics changed on this phone"
  static let biometricChangedBody = "For your safety, unlock with your PIN."
  static let erasePrompt = "Erase Vigil from this phone"

  // Seed
  static let revealTitle = "Your recovery phrase"
  static let revealBody = "Write them down in order. Anyone who has them can take everything."
  static let holdToReveal = "Hold to reveal"
  static let hiddenStatus = "Hidden · screenshots blocked"
  static let wroteDown = "I wrote them down"
  static let done = "Done"
  static let screenshotTitle = "Screenshot taken"
  static let screenshotBody =
    "Screenshots can end up in your photo cloud. If you took one of your words, delete it from Photos and Recently Deleted."
  static let gotIt = "Got it"
  static let recordingHidden = "Hidden while your screen is being recorded."
  static let screenReaderTitle = "Your screen reader will read the words aloud."
  static let screenReaderBody = "Make sure nobody can hear."
  static let reveal = "Reveal"
  static let cancel = "Cancel"
  static let checkTitle = "Quick check"
  static func checkBody(_ positions: String) -> String {
    "Tap \(positions). This proves your paper copy is right."
  }
  static func wrongWord(_ position: Int) -> String {
    "That's not word #\(position). Check your paper and try again."
  }
  static let pickerTitle = "Enter your recovery phrase"
  static let pickerBody = "Pick each word from the list. Your keyboard never sees it."
  static let importAction = "Import"
  static let paste = "Paste"
  static let pasted = "Words pasted. We cleared your clipboard."
  static let badChecksum = "These words aren't a valid recovery phrase. Check each word and its order."
  static let pasteNotPhrase = "The clipboard doesn't contain a recovery phrase."
  static let unsupportedLength = "Vigil supports 12- and 24-word phrases. Phrases of other lengths can't be imported."

  // Sheet
  static let badgeSafe = "Looks safe"
  static let badgeCaution = "Check this"
  static let badgeBlocked = "Blocked"
  static let sign = "Sign"
  static let holdToSign = "Hold to sign"
  static let confirmSign = "Confirm sign"
  static let signing = "Signing"
  static let reject = "Reject"
  static let close = "Close"
  static let signAnyway = "Sign anyway"
  static let acknowledgeFailure = "I understand it will probably fail and still cost a fee."
  static let predictedHeader = "Predicted by Vigil's server"
  static let unlimited = "Unlimited"
  static let presenceTitle = "Confirm to sign"
  static let presenceHelp = "Signing needs your fingerprint, face or phone passcode. Try again, or reject."
  static let signFailed = "Something went wrong preparing this signature. Nothing was signed. Try again."
  static let wallet = "You"
  static let details = "Details"
  static let nothingLeaves = "Nothing leaves your wallet"
  static let youSign = "Sign this message"
  static let unreadable = "Amount can't be shown"

  static func presenceReason(_ line: String) -> String { "Sign: \(line)" }

  static func lineFor(code: String?) -> String? {
    guard let code else { return nil }
    return reasonCopy[code]
  }

  /// One plain sentence per reason code. Unknown codes fall back to a generic caution, so a
  /// code added to the core later is never shown as nothing.
  static let reasonCopy: [String: String] = [
    "eth_sign_unsupported": "Vigil never signs eth_sign. This kind of signature can approve anything without showing what.",
    "binary_message": "This message can't be read. It's raw data, not text, so Vigil won't sign it.",
    "hash_shaped_message": "This message can't be read. It's raw data, not text, so Vigil won't sign it.",
    "typed_data_disabled": "Vigil can't read this signature yet. Typed-data signatures are supported in a later version.",
    "chain_id_mismatch": "Wrong network. This transaction is for a different chain than the request said.",
    "pre_eip155": "Old transaction format. It can be replayed on other networks.",
    "eip7702_not_allowed": "Account delegation isn't allowed. This would hand control of your account to another contract.",
    "simulation_reverted": "This transaction will probably fail. If you sign, you'll still pay the network fee.",
    "verdict_unavailable": "Vigil's server didn't answer, so we can't show what this will do. Hold to sign only if you trust where it came from.",
    "simulation_failed": "The check of this transaction failed, so we can't show what it will do.",
    "contract_call": "This asks a contract to do something. Vigil shows the predicted result but can't confirm the contract's intent yet.",
    "personal_message": "Signatures can log you in, and some sites use them to take action for you. Only sign if you started this.",
    "delta_mismatch": "The check shows a different amount leaving than you are sending.",
    "unlimited_approval": "This lets a contract spend an unlimited amount of this token.",
    "approval_for_all": "This lets a contract move all of your tokens in a collection.",
    "unknown_token_outflow": "This sends a token Vigil doesn't recognise.",
    "sources_disagree": "Vigil's network sources disagree about the latest state.",
  ]
  static let genericCaution = "Vigil can't fully check this. Review it carefully."
}
