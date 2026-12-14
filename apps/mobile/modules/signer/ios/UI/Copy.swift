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
  static let compareTitle = "Compare the codes"
  static let compareBody = "Look at the other phone. Both phones must show the same six digits."
  static let codesMatch = "The codes match"
  static let codesDiffer = "They're different"
  static let guardianTitle = "Is this your guardian phone?"
  static let guardianBody =
    "Your vault names this address as its guardian. Open the guardian phone and check that it shows the same address. Confirm only if it does."
  static let guardianConfirm = "It's my guardian phone"
  static let guardianDecline = "I don't know this address"
  static let ownerTitle = "Is this your main phone?"
  static let ownerBody =
    "Your vault names this address as its other key. Open the main phone and check that it shows the same address. Confirm only if it does."
  static let ownerConfirm = "It's my main phone"
  static let forgetTitle = "Forget this vault?"
  static let forgetBody =
    "This phone will stop watching it, but it is still one of the vault's two keys. To stop being a guardian, replace it from the main phone first."
  static let forgetConfirm = "Forget"
  static let forgetDecline = "Keep"
  static let removeTitle = "Remove this vault?"
  static let removeBody =
    "This phone is no longer one of the vault's keys. Removing it only erases what this phone saved about the vault. The vault and its funds are not affected. This can't be undone."
  static let removeConfirm = "Remove"
  static let forgetPinTitle = "Enter your PIN to forget this vault"

  /// Two groups of three read faster and are harder to mix up when two people compare them.
  static func groupedCode(_ digits: String) -> String {
    digits.count == 6 ? "\(digits.prefix(3)) \(digits.dropFirst(3))" : digits
  }

  static func spokenCode(_ digits: String) -> String {
    groupedCode(digits).map { $0 == " " ? "," : String($0) }.joined(separator: " ")
  }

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
  static func entered(_ count: Int, _ total: Int) -> String { "\(count) of \(total) digits entered" }
  static let signArmed = "Tap again to sign, within 5 seconds"
  static let signExpired = "Sign request expired. Tap Sign to start again."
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

  static let spender = "Spender"
  static let token = "Token"
  static let tokens = "tokens"
  static let validUntil = "Valid until"
  static let signBefore = "Valid to sign until"
  static let noExpiry = "No expiry"
  static let primaryType = "Type"
  static let domainName = "App name"
  static let domainVersion = "Version"
  static let delegate = "Delegate"
  static let anyNetwork = "Any network"
  static let callsTitle = "Steps inside this transaction"
  static let vault = "Vault"
  static let guardian = "Guardian"
  static let guardianAccount = "Guardian account"
  static let vaultCreateTitle = "Create a vault"
  static let vaultReplaceTitle = "Replace the guardian"
  static let vaultTransferTitle = "Skip the vault's waiting time"
  static let vaultQueueTitle = "Queue a withdrawal"
  static let vaultOtherTitle = "Vault transaction"
  static let guardedHold = "Hold to confirm"
  static let guardedPinTitle = "Enter your PIN to confirm"
  static let badgeGuarded = "Vault change"
  static let unknownToken = "Unknown token"
  static let unverifiedToken = "unverified token"
  static let typedCaption = "Signatures aren't simulated. This is exactly what the data says."
  static let signingWhat = "What you're signing"
  static let contractSignatureTitle = "Contract signature"
  static let contractSignatureBody = "A smart contract account will check this signature, not only your address."
  static let transferBody = "This signature is single use."
  static let youGive = "You give"
  static let youGet = "You get"
  static let othersGet = "Others get"
  static let offerValid = "Offer valid until"
  static let delegationTitle = "Delegates your account"
  static let delegationClears = "Removes the delegation"
  static let signingBlocked = "Signing is blocked"
  static let intentSaid = "You said"
  static let intentMatches = "Matches what you asked"
  static let intentMismatch = "Doesn't match"
  static let intentUnsure = "You weren't sure what this does"
  static let intentChanged = "You changed your answer"
  static let intentUnavailable = "Couldn't compare"
  static let checkPassed = "Passed"
  static let checkWarning = "Needs a look"
  static let checkFailed = "Failed"
  static let checkRunning = "Checking"
  static let scrollToReview = "Scroll to review"
  static let deviceWarning = "This phone looks modified, so Vigil cannot be sure what is on screen. Check every detail before you sign."
  static let overlayBody = "Close it, or turn off screen overlays for it in Settings, then try again."
  static let blockedBody = "Vigil won't sign this. Nothing was signed."
  static let checkingRecipient = "Checking who this goes to"
  static let unreadableTitle = "This signature can't be read"
  static let unreadableBody =
    "The data is malformed, so there's no way to know what you'd agree to. Vigil won't sign it."
  static let lessThanExpected = "You'll get less than expected"
  static func lessThanExpectedBody(_ leaves: String, _ arrives: String) -> String {
    "\(leaves) leaves and \(arrives) arrives. This token takes a fee on transfers."
  }
  static let blockedWord = "Blocked"
  static let checkWord = "Check"
  static func permitTitle(_ spender: String, _ symbol: String) -> String { "Let \(spender) spend your \(symbol)" }
  static func permitBody(_ amount: String, _ date: String) -> String {
    "Up to \(amount), until \(date). It doesn't move anything yet; the spender can do it later without asking again."
  }
  static func permit2Title(_ spender: String, _ amount: String) -> String {
    "Let \(spender) use \(amount) through Permit2"
  }
  static func permit2Body(_ date: String) -> String { "Access lasts until \(date)." }
  static func transferTitle(_ spender: String, _ amount: String) -> String {
    "Let \(spender) take up to \(amount) once"
  }
  static func unknownTokenBody(_ token: String) -> String { "\(token). Vigil can't show a readable amount." }
  static func restrictedBy(_ zone: String) -> String { "Restricted by \(zone)" }
  static func anyFromCollection(_ collection: String) -> String { "Any item from \(collection)" }
  static func delegationBody(_ delegate: String) -> String {
    "This would hand control of your account to \(delegate). Vigil blocks it."
  }
  static func moreChecks(_ count: Int) -> String { count == 1 ? "1 more check" : "\(count) more checks" }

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
    "empty_message": "This message is empty, so there is nothing to sign.",
    "unsupported_typed_data": "Vigil can't read this signature yet.",
    "domain_chain_mismatch": "Wrong network. The signature is for a different chain than the request said.",
    "unknown_chain": "Vigil doesn't support this network.",
    "unsupported_transaction_type": "Vigil can't read this kind of transaction.",
    "malformed_input": "This request is damaged and can't be read.",
    "domain_incomplete": "Missing details. The signature doesn't say which network or contract it's for, so it could be reused elsewhere. Vigil won't sign it.",
    "domain_unexpected_field": "This signature carries a field Vigil doesn't expect in its header. Vigil won't sign what it can't fully explain.",
    "safe_delegatecall": "This hands your Safe's full authority to another contract. Vigil blocks it.",
    "input_too_large": "This request is too large to read safely. Vigil won't sign it.",
    "invalid_uri": "This link isn't a valid request, so nothing was opened.",
    "scheme_not_allowed": "This link type isn't supported, so nothing was opened.",
    "request_expired": "This request has already expired. Ask the app for a new one.",
    "reserved_name": "This name is reserved. Choose another.",
    "spender_is_eoa": "The spender is a personal account, not a contract. Real apps use contracts, so Vigil blocks this.",
    "hidden_transfer": "Part of this sends your assets to a personal account you didn't pick. Vigil blocks it.",
    "order_no_payment": "You'd get nothing. This order gives away your assets and pays you nothing. Vigil blocks it.",
    "verifying_contract_lookalike": "Look-alike contract. This address imitates a known one but isn't it. Vigil blocks it.",
    "safe_admin_call": "This changes who controls your Safe. Vigil blocks it.",
    "delay_config_change": "This changes the safety delay on your vault. Vigil blocks it.",
    "fee_absurd": "The network fee is far higher than it should be. Vigil blocks it.",
    "gas_limit_absurd": "The gas limit is far higher than the network allows. Vigil blocks it.",
    "nested_too_deep": "This hides calls more than three levels deep, so Vigil can't show what they do. Vigil blocks it.",
    "non_canonical_calldata": "This request is written in an unusual way that only some older contracts accept, and it can do more than it looks like. Vigil blocks it.",
    "overlay_detected": "Another app is drawing over Vigil. Close it, or turn off screen overlays for it in Settings, then try again.",
    "implementation_changed": "This contract changed just now. Its code was swapped after Vigil checked it. Vigil blocks it. Nothing was signed.",
    "intent_mismatch": "This isn't what you said you wanted to do. Signing is blocked.",
    "phishing_domain": "This site is on a published scam list. Vigil blocks it.",
    "phishing_address": "Reported address. This address is on a published scam list. Vigil blocks it.",
    "hack_flag_red": "This contract has an active security warning. Vigil blocks it.",
    "too_many_parties": "Too many addresses. This involves more addresses than Vigil can check before you sign. Vigil blocks it.",
    "permit2_nonce_unverified": "This permit isn't the one Permit2 would accept now, or Vigil couldn't check it. Vigil blocks it.",
    "far_expiry": "This lasts longer than 30 days. Prefer a shorter one.",
    "no_slippage_protection": "This swap accepts any price, so you could get far less than you expect.",
    "recipient_not_sender": "The result goes to an address that isn't yours.",
    "offchain_order": "This signs an order that anyone can fill later without asking you again.",
    "contract_signature": "Contract signature. A smart contract account will check this signature, not only your address.",
    "intent_unsure": "You weren't sure what this does. Vigil shows what the check found. Sign only if you started this.",
    "qr_function_call": "This code asks for a contract call, not a simple payment. Check what it does.",
    "unknown_calldata": "Part of this can't be read. Vigil can't explain one of the steps.",
    "contract_creation": "This deploys a new contract from your account.",
    "unknown_verifying_contract": "Unfamiliar contract. Vigil doesn't recognise the contract that will use this signature.",
    "eip7702_delegation": "This lets another contract act for your account. Only continue if you started this.",
    "eip7702_any_chain": "This delegation works on every network, not only this one.",
    "unverified_contract": "Its code isn't published. No one can read what this contract does.",
    "spender_unknown": "Vigil has no record of who this spender is. Treat it as unknown.",
    "spender_young": "This spender was created only a few days ago.",
    "upgradeable_contract": "The owner can change this contract's code.",
    "env_opcode_on_value_path": "Behaves differently over time. The result changes with the block number or time, so the prediction may not hold. Sign only if you trust it.",
    "hack_flag_caution": "This contract has a recent security warning. Review it carefully.",
    "risk_incomplete": "Couldn't fully check this contract. A source Vigil uses didn't answer. Treat it as unknown.",
    "address_lookalike": "This address looks almost like one you know, but isn't the same. Check every character.",
    "clipboard_mismatch": "The address changed after you copied it. Pick the one you meant.",
    "control_characters": "This text contains hidden characters. Vigil shows them so nothing is concealed.",
    "url_in_text": "This message contains a link. Don't open links from a request you didn't start.",
    "idn_domain": "This site name uses look-alike letters from another alphabet.",
    "token_symbol_mismatch": "This token's name matches a well-known token, but it isn't that token.",
    "recipient_name_changed": "The name for this address changed since you last used it.",
    "recipient_is_contract": "The recipient is a contract, not a personal account. Check that it can receive funds.",
    "recipient_delegated": "The recipient has handed control of their account to a contract.",
    "replaces_pending": "This replaces a transaction that is still pending.",
    "dapp_domain_unconfirmed": "Vigil couldn't confirm which site is asking. Only continue if you started this.",
    "intent_changed": "You changed your answer. Is it what you meant?",
    "safe_refund_params": "This would pay out of the vault as a refund to someone else. Vigil refuses it.",
    "vault_request_external": "An app asked for a signature on your vault. Vault changes happen inside Vigil, so Vigil won't sign it.",
    "safe_not_paired": "This isn't a request this phone can sign for its paired vault. Vigil refuses it.",
    "replacement_attempts": "This guardian change was signed too many times without finishing. Wait for the network to settle, then start again.",
    "vault_wrong_chain": "This address has no vault on this network. Money sent here may be lost. Vigil blocks it.",
    "delay_bypass": "This skips the vault's waiting time. Only continue if you started it and both phones are yours.",
    "vault_state_unverified": "Vigil couldn't read the vault from the network, so it can't confirm what it holds.",
  ]
  static let genericCaution = "Vigil can't fully check this. Review it carefully."

  // The reasons of a guarded request are about a change the user started, so "Vigil blocks it" would be wrong.
  private static let guardedReasons: [String: String] = [
    "safe_admin_call": "This changes who controls your vault. Only confirm if you started it.",
    "delay_config_change": "This changes the safety delay on your vault. Only confirm if you started it.",
  ]

  static func guardedReason(_ code: String) -> String {
    guardedReasons[code] ?? reasonCopy[code] ?? genericCaution
  }
}
