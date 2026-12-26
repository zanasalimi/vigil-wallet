import Foundation

// Generated from apps/mobile/src/copy/native.json by apps/mobile/scripts/generate-native-copy.mjs.
// Do not edit by hand: change the source and run the script again.
// Text for the native screens. Text for anything a transaction does comes from the core's
// summary; only the stable wording lives here.

enum Copy {
  static let lockTitle = "Welcome back"
  static let unlockReason = "Unlock Vigil"
  static let erasePrompt = "Erase Vigil from this phone"
  static let opening = "Opening"

  static let biometricDisableTitle = "Turn off biometric unlock"
  static let biometricReason = "Turn on biometric unlock for Vigil"

  static let usePin = "Use a 6-digit PIN"
  static let passcodeChars = "Use letters, numbers and symbols from a standard keyboard."
  static func entered(_ count: Int, _ total: Int) -> String {
    "\(count) of \(total) digits entered"
  }

  static let passwordLabel = "Password"
  static let passwordCurrent = "Current password"
  static let passwordNew = "New password"
  static let passwordRepeat = "Repeat password"
  static let passwordShow = "Show password"
  static let passwordHide = "Hide password"
  static let passwordSubmitUnlock = "Unlock"
  static let passwordSubmitContinue = "Continue"
  static let passwordSubmitNext = "Next"
  static let passwordSubmitDone = "Done"
  static let passwordSubmitErase = "Erase Vigil"
  static let passwordSubmitSet = "Set it"
  static let passwordSubmitChange = "Change password"
  static let passwordSubmitSecond = "Set second password"
  static let passwordVerifying = "Checking"
  static let passwordWrong = "That password isn't right."
  static let passwordNotCurrent = "That's not your current password"
  static func passwordTriesLeft(_ count: Int) -> String {
    "\(count) tries left before a short wait."
  }
  static let passwordLockedTitle = "Too many tries"
  static func passwordLockedBody(_ countdown: String) -> String {
    "Try again in \(countdown)."
  }
  static let passwordDifferent = "Choose a different password."
  static let passwordMismatch = "Those passwords don't match."
  static let passwordPairMismatch = "Those don't match. Type it again."
  static let passwordTypeAgain = "Type it again"
  static let passwordFailed = "Couldn't check that. Try again."
  static let passwordRuleLength = "At least 10 characters"
  static let passwordRuleCommon = "Not a common password"
  static let passwordRuleDifferent = "Different from your main password"
  static let passwordRuleMet = "Done"
  static let passwordRuleUnmet = "Not yet"
  static let passwordStrengthIdle = "How strong it is"
  static let passwordStrengthTooShort = "Too easy to guess"
  static let passwordStrengthWeak = "Getting there"
  static let passwordStrengthOkay = "Strong"
  static let passwordStrengthStrong = "Very strong"
  static func passwordStrengthSpoken(_ level: String) -> String {
    "Password strength: \(level)"
  }
  static let passwordWeakHint = "Add a few more words to make it stronger."
  static let passwordPasteOff = "Paste is turned off for passwords. Type it in."
  static let passwordChangeTitle = "Change password"
  static let passwordEraseTitle = "Enter your password to erase"

  static let signWrongPassword = "That password isn't right. Nothing was signed. Try again."
  static let signNotConfirmed = "Couldn't confirm it was you. Nothing was signed. Try again."
  static let signLocked = "Your wallet locked itself. Nothing was signed. Unlock it and try again."

  static let passwordSignTitle = "Enter your password to sign"
  static let passwordCreateTitle = "Create a password"
  static let passwordSignBody = "This phone has no screen lock, so your password confirms every signature."
  static let passwordSignConfirmBody = "Your password confirms this signature."
  static let passwordGuardedTitle = "Enter your password to confirm"
  static let passwordGuardedBody = "Changing a vault needs your password, not only a tap."
  static let passwordForgetTitle = "Enter your password to forget this vault"
  static let passwordRemoveWalletTitle = "Enter your password to remove this wallet"

  static let importKeyTitle = "Enter the private key"
  static let importKeyBody = "64 characters, 0 to 9 and a to f, with or without 0x."
  static let importKeyLabel = "Private key"
  static let importKeyChip = "Screenshots blocked"
  static let importKeyPaste = "Paste"
  static let importKeyPasteNote = "The clipboard is cleared after pasting"
  static let importKeyShow = "Show key"
  static let importKeyHide = "Hide key"
  static let importKeyInvalid = "That isn't a valid private key. It should be 64 characters, 0 to 9 and a to f."
  static let importKeyBusy = "Importing..."
  static let importKeyHeld = "That key is already in Vigil."

  static let passwordGuardianWordsTitle = "Enter your password to see your guardian words"

  static let duressSecondTitle = "Second password"
  static let duressSecondBody = "A second password opens a different wallet on this phone."
  static let duressSecondLabel = "Second password"
  static let duressSecondRepeat = "Repeat second password"
  static let duressSecondWarning = "Setting or removing a second password erases the other wallet's data on this phone. You can get it back only with its own recovery phrase or backup file."
  static let duressHoldSet = "Hold to set second password"
  static let duressHoldRemove = "Hold to remove second password"
  static let duressSetAction = "Set second password"
  static let duressRemoveAction = "Remove second password"
  static let duressTapAgain = "Tap again to confirm, within 5 seconds"
  static let duressMigrateTitle = "Vigil now uses a password"
  static let duressMigrateBody = "Choose a password to open Vigil from now on. Your wallet and funds are unchanged."
  static func duressMigrateStep(_ step: Int, _ total: Int) -> String {
    "Step \(step) of \(total)"
  }
  static let duressMigrateSecond = "If you use a second password, set it again now"
  static let duressMigrateSecondBody = "Setting it clears the other wallet's local data on this phone (its contacts, connections and pairings). Its funds stay on the network, and you can restore that wallet from its recovery phrase or backup file."
  static let duressMigrateSet = "Set second password"
  static let duressMigratePickBody = "Pick one you'll remember. It has to be different from the password you just chose."
  static let duressMigrateSkip = "I don't use one"
  static let duressMigrateFailed = "Couldn't save your password. Your old PIN still works. Try again."
  static let duressMigrateSecondFailed = "Couldn't set the second password. Try again, or choose I don't use one."
  static let duressMigrateSecuring = "Securing your wallet..."
  static let duressMigrateSecuringStuck = "Securing is taking longer than usual."

  static let backupTitle = "Choose a backup password"
  static let backupBody = "12 or more characters. You need it to open this backup, and it can't be your password."
  static let backupConfirmTitle = "Enter it again"
  static let backupConfirmBody = "So we know it's the one you meant."
  static let backupWeak = "Too easy to guess. Use 12 or more characters that aren't a common phrase."
  static let backupInUse = "This can't be used as a backup password. Choose another."
  static let backupMismatch = "Those passwords don't match. Try again."
  static let restoreTitle = "Enter your backup password"
  static let restoreBody = "The password you chose when you made this backup."
  static let restoreWrong = "That password didn't open the file. Check it, or pick the right file."

  static let delete = "Delete"
  static let submit = "Continue"
  static let cancel = "Cancel"
  static let done = "Done"

  static func revealTitle(_ count: Int) -> String {
    "Your \(count) words"
  }
  static let revealBody = "Write them down in order. Anyone who has them can take everything."
  static let holdToReveal = "Hold to reveal"
  static let hiddenStatus = "Hidden · screenshots blocked"
  static let revealedStatus = "Visible while you hold"
  static let wroteDown = "I wrote them down"
  static let screenReaderTitle = "Your screen reader will read the words aloud."
  static let screenReaderBody = "Make sure nobody can hear."
  static let reveal = "Reveal"
  static let checkTitle = "Quick check"
  static func checkBody(_ positions: String) -> String {
    "Tap word \(positions). This proves the paper copy is right."
  }
  static func wrongWord(_ position: Int) -> String {
    "That's not word #\(position). Check your paper and try again."
  }
  static let pickerTitle = "Enter your recovery phrase"
  static let pickerBody = "Pick each word from the list. Your keyboard never sees it."

  static let phraseEmpty = "Your 12 or 24 words, in order"
  static func phraseCount(_ filled: Int, _ size: Int) -> String {
    "\(filled) / \(size) words"
  }

  static let words12 = "12 words"
  static let words24 = "24 words"
  static let importAction = "Import"
  static let paste = "Paste"
  static let pasted = "Words pasted. We cleared your clipboard."
  static let badChecksum = "These words aren't a valid recovery phrase. Check each word and its order."
  static let pasteNotPhrase = "The clipboard doesn't contain a recovery phrase."
  static let unsupportedLength = "Vigil supports 12- and 24-word phrases. Phrases of other lengths can't be imported."
  static let clearWordsTitle = "Clear these words?"
  static let clearWordsBody = "The words you picked won't be saved."
  static let clear = "Clear"
  static let keepEditing = "Keep editing"
  static func wordSlot(_ position: Int) -> String {
    "Word \(position)"
  }
  static func wordNamed(_ position: Int, _ word: String) -> String {
    "Word \(position), \(word)"
  }
  static func wordUnknown(_ position: Int, _ word: String) -> String {
    "Word \(position), \(word), not in the list"
  }
  static let phraseBadWord = "That word isn't in the list. Check the spelling."
  static let emptySlot = "empty"
  static let screenshotTitle = "Screenshot taken"
  static let screenshotBody = "Screenshots can end up in your photo cloud. If you took one of your words, delete it from Photos and Recently Deleted."

  static let captureUnprotected = "Vigil can't block screenshots on this iPhone, so it won't show this screen. Update Vigil, then try again."

  static let gotIt = "Got it"
  static let recordingHidden = "Hidden while your screen is being recorded."
  static let wordsKeyboardThirdParty = "Your keyboard app can see what you type here. Switch to your phone's own keyboard to enter your password."
  static let wordsKeyboardChange = "Change keyboard"

  static let compareTitle = "Check the code"
  static let compareBody = "The other phone should show the same 6 digits. If anything is different, tap No."
  static let codesMatch = "They match"
  static let codesDiffer = "No"
  static let comparePeerChecking = "The other phone is checking"
  static let guardianTitle = "Is this your guardian phone?"
  static let guardianBody = "Your vault names this address as its guardian. Open the guardian phone and check that it shows the same address. Confirm only if it does."
  static let guardianConfirm = "It's my guardian phone"
  static let guardianDecline = "I don't know this address"
  static let ownerTitle = "Is this your main phone?"
  static let ownerBody = "Your vault names this address as its other key. Open the main phone and check that it shows the same address. Confirm only if it does."
  static let ownerConfirm = "It's my main phone"

  static let passwordImportKeyTitle = "Enter your password to add a key"
  static let importConfirmTitle = "This is the wallet it would add"
  static let importConfirm = "Import"

  static let forgetTitle = "Forget this vault?"
  static let forgetBody = "This phone will stop watching it, but it is still one of the vault's two keys. To stop being a guardian, replace it from the main phone first."
  static let forgetConfirm = "Forget"
  static let forgetDecline = "Keep"
  static let removeTitle = "Remove this vault?"
  static let removeBody = "This phone is no longer one of the vault's keys. Removing it only erases what this phone saved about the vault. The vault and its funds are not affected. This can't be undone."
  static let removeConfirm = "Remove"
  static let abandonTitle = "Remove this unfinished vault?"
  static let abandonBody = "Vigil couldn't confirm this vault was created. If it was, removing it means this phone stops showing and watching it. The funds stay in the vault, and you can add it back by scanning its code on your guardian phone. If you keep it, Vigil checks it again later."
  static let replaceBody = "Vigil couldn't confirm this vault was created. If it was, removing it means this phone stops showing and watching it. The funds stay in the vault, and you can add it back by scanning its code on your guardian phone. If you keep it, Vigil stops setting up the new vault and checks this one again later."

  static let sign = "Sign"
  static let holdToSign = "Hold to sign"
  static let holdAnyway = "Hold to sign anyway"
  static let keepHolding = "Keep holding"
  static let statusChecking = "Checking…"
  static let statusSafe = "All clear. Hold to sign."
  static let statusCaution = "Couldn't be sure. Your call."
  static let statusGuarded = "This changes your vault. Hold, then enter your PIN."
  static let statusBlocked = "Blocked. Nothing was signed."
  static let titleTransaction = "Transaction request"
  static let titleSignature = "Signature request"
  static let titleVault = "Vault request"
  static let titleReview = "Review"
  static let domainVerified = "Verified domain"
  static let youSend = "You send"
  static func feePaidTo(_ network: String) -> String {
    "Paid to \(network), not to Vigil"
  }
  static func lessThan(_ amount: String) -> String {
    "Less than \(amount)"
  }
  static func sendTo(_ who: String) -> String {
    "to \(who)"
  }
  static func fromLine(_ who: String) -> String {
    "From \(who)"
  }
  static let feeAtMost = "at most"
  static let showFullMessage = "Show full message"
  static let gasLimit = "Gas limit"
  static func nonceRead(_ nonce: String) -> String {
    "\(nonce) · read from the chain"
  }
  static let checkSimulated = "Simulated"
  static let simSame = "Same as shown"
  static let simFailed = "Couldn't run it, can't be sure"
  static let simReverted = "It would fail"
  static let checkFindings = "Risk checks"
  static let findingsNone = "Nothing found"
  static func findingsSome(_ count: Int) -> String {
    "\(count) to look at"
  }
  static let confirmSign = "Confirm sign"
  static let signArmed = "Tap again to sign, within 5 seconds"
  static let signExpired = "Sign request expired. Tap Sign to start again."
  static let reviewTransaction = "Review transaction"
  static let signing = "Signing"
  static let reject = "Reject"
  static let close = "Close"
  static let signAnyway = "Sign anyway"
  static let acknowledgeFailure = "I understand it will probably fail and still cost a fee."
  static let unlimited = "Unlimited"
  static let presenceTitle = "Confirm to sign"
  static let presenceHelp = "Signing needs your fingerprint, face or phone passcode. Try again, or reject."
  static let signFailed = "Something went wrong preparing this signature. Nothing was signed. Try again."
  static let wallet = "You"
  static let details = "Details"
  static let nothingLeaves = "Nothing leaves your wallet"
  static func operatorCanMove(_ who: String) -> String {
    "\(who) can move"
  }
  static let allItems = "All items"
  static let leavesNow = "Leaves your wallet now"
  static let nothing = "Nothing"
  static let operatorTitle = "Operator"
  static let collection = "Collection"
  static let unreadable = "Amount can't be shown"
  static let approves = "Gives permission to spend"
  static let network = "Network"
  static let from = "From"
  static let to = "To"
  static let contract = "Contract"
  static func verifiedName(_ who: String) -> String {
    "\(who) · verified"
  }
  static let notVerified = "Not verified"
  static let amount = "Amount"
  static let nonce = "Nonce"
  static let networkFee = "Network fee"
  static let l1Fee = "Layer 1 fee, estimate"
  static let rawData = "Raw data"
  static let message = "Message"
  static let contractCreation = "New contract"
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
  static let intentMatches = "Matches what you asked"
  static let intentMismatch = "Doesn't match"
  static let intentUnsure = "You weren't sure what this does"
  static let intentChanged = "You changed your answer"
  static let intentUnavailable = "Couldn't compare"
  static let intentAsk = "What were you trying to do?"
  static let statusIntentAsk = "I'll check it once you answer"
  static func intentSaid(_ label: String) -> String {
    "You said: \(label)"
  }
  static func intentWrong(_ does: String) -> String {
    "That isn’t what this request does. \(does) Pick again, or reject it."
  }
  static func intentUnsureNote(_ does: String) -> String {
    "If you didn’t start this, reject it. \(does)"
  }
  static let statusIntentChecked = "Checked. Hold to sign."
  static let statusIntentDescribed = "Not compared with what it does. Hold to sign."
  static let statusIntentAgain = "Answer again to continue"
  static let statusIntentUnsure = "Only sign if you started this"
  static let checkDoes = "What it does"
  static let checkDoesUnsure = "You weren’t sure what it does"
  static let showLess = "Show fewer checks"
  static let checkPassed = "Passed"
  static let checkWarning = "Needs a look"
  static let checkFailed = "Failed"
  static let checkRunning = "Checking"
  static let scrollToReview = "Scroll to review"
  static let blockedBody = "Vigil won't sign this. Nothing was signed."
  static let checkingRecipient = "Checking who this goes to"
  static let unreadableTitle = "This signature can't be read"
  static let unreadableBody = "The data is malformed, so there's no way to know what you'd agree to. Vigil won't sign it."
  static let lessThanExpected = "You'll get less than expected"
  static func lessThanExpectedBody(_ leaves: String, _ arrives: String) -> String {
    "\(leaves) leaves and \(arrives) arrives. This token takes a fee on transfers."
  }
  static let blockedWord = "Blocked"
  static let checkWord = "Check"
  static func permitTitle(_ spender: String, _ symbol: String) -> String {
    "Let \(spender) spend your \(symbol)"
  }
  static func permitBody(_ amount: String, _ date: String) -> String {
    "Up to \(amount), until \(date). It doesn't move anything yet; the spender can do it later without asking again."
  }
  static func permit2Title(_ spender: String, _ amount: String) -> String {
    "Let \(spender) use \(amount) through Permit2"
  }
  static func permit2Body(_ date: String) -> String {
    "Access lasts until \(date)."
  }
  static func transferTitle(_ spender: String, _ amount: String) -> String {
    "Let \(spender) take up to \(amount) once"
  }
  static func unknownTokenBody(_ token: String) -> String {
    "\(token). Vigil can't show a readable amount."
  }
  static func restrictedBy(_ zone: String) -> String {
    "Restricted by \(zone)"
  }
  static func anyFromCollection(_ collection: String) -> String {
    "Any item from \(collection)"
  }
  static func delegationBody(_ delegate: String) -> String {
    "This would hand control of your account to \(delegate). Vigil blocks it."
  }
  static let genericCaution = "Vigil can't fully check this. Review it carefully."
  static let genericBlocked = "Vigil won't sign this."
  static let youSign = "Sign this message"
  static func presenceReason(_ line: String) -> String {
    "Sign: \(line)"
  }
  static let moreChecksOne = "1 more check"
  static func moreChecksOther(_ count: Int) -> String {
    "\(count) more checks"
  }

  static let deviceWarning = "This phone looks modified, so Vigil cannot be sure what is on screen. Check every detail before you sign."
  static let overlayTitle = "Another app is drawing over Vigil"
  static let overlayBody = "Close it, or turn off screen overlays for it in Settings, then try again."

  static let reasonCopy: [String: String] = [
    "eth_sign_unsupported": "Vigil never signs eth_sign. This kind of signature can approve anything without showing what. Ask the app for a normal transaction or message.",
    "binary_message": "This message can't be read. It's raw data, not text, so Vigil won't sign it.",
    "hash_shaped_message": "This message can't be read. It's raw data, not text, so Vigil won't sign it.",
    "empty_message": "This message is empty, so there is nothing to sign.",
    "unsupported_typed_data": "Vigil can't read this signature yet.",
    "typed_data_disabled": "Vigil can't read this signature yet. Typed-data signatures are supported in a later version.",
    "domain_chain_mismatch": "Wrong network. The signature is for a different chain than the request said.",
    "domain_incomplete": "Missing details. The signature doesn't say which network or contract it's for, so it could be reused elsewhere. Vigil won't sign it.",
    "domain_unexpected_field": "This signature carries a field Vigil doesn't expect in its header. Vigil won't sign what it can't fully explain.",
    "chain_id_mismatch": "Wrong network. This transaction is for a different chain than the request said.",
    "unknown_chain": "Vigil doesn't know this network, so it can't check the request.",
    "pre_eip155": "Old transaction format. It can be replayed on other networks.",
    "eip7702_not_allowed": "Account delegation isn't allowed. This would hand control of your account to another contract.",
    "unsupported_transaction_type": "Vigil can't read this kind of transaction.",
    "safe_delegatecall": "This hands your Safe's full authority to another contract. Vigil blocks it.",
    "malformed_input": "This request is damaged and can't be read.",
    "input_too_large": "This request is too large to read safely. Vigil won't sign it.",
    "invalid_uri": "This link isn't a valid request, so nothing was opened.",
    "scheme_not_allowed": "This link type isn't supported, so nothing was opened.",
    "request_expired": "This request has already expired. Ask the app for a new one.",
    "reserved_name": "This name is reserved. Choose another.",
    "safe_refund_params": "This would pay out of the vault as a refund to someone else. Vigil refuses it.",
    "vault_request_external": "An app asked for a signature on your vault. Vault changes happen inside Vigil, so Vigil won't sign it.",
    "safe_not_paired": "This isn't a request this phone can sign for its paired vault. Vigil refuses it.",
    "replacement_attempts": "This guardian change was signed too many times without finishing. Wait for the network to settle, then start again.",
    "account_reserved": "This account is kept for guarding a vault, so it signs nothing else. Vigil refuses it.",
    "wallet_not_listed": "This wallet is not in your list on this phone, so Vigil refuses to sign with it.",
    "watch_only": "This wallet is watch-only, so it has no key here to sign with. Vigil refuses it.",
    "not_vault_owner": "Only the vault's owner account can sign for this vault. Vigil refuses it.",
    "spender_is_eoa": "The spender is a personal account, not a contract. Real apps use contracts, so Vigil blocks this.",
    "hidden_transfer": "Part of this sends your assets to a personal account you didn't pick. Vigil blocks it.",
    "order_no_payment": "You'd get nothing. This order gives away your assets and pays you nothing. Vigil blocks it.",
    "overlay_detected": "Another app is drawing over Vigil. Close it, or turn off screen overlays for it in Settings, then try again.",
    "implementation_changed": "This contract changed just now. Its code was swapped after Vigil checked it. Vigil blocks it. Nothing was signed.",
    "verifying_contract_lookalike": "Look-alike contract. This address imitates a known one but isn't it. Vigil blocks it.",
    "safe_admin_call": "This changes who controls your Safe. Vigil blocks it.",
    "delay_config_change": "This changes the safety delay on your vault. Vigil blocks it.",
    "fee_absurd": "The network fee is far higher than it should be. Vigil blocks it.",
    "gas_limit_absurd": "The gas limit is far higher than the network allows. Vigil blocks it.",
    "vault_wrong_chain": "This address has no vault on this network. Money sent here may be lost. Vigil blocks it.",
    "nested_too_deep": "This hides calls more than three levels deep, so Vigil can't show what they do. Vigil blocks it.",
    "non_canonical_calldata": "This request is written in an unusual way that only some older contracts accept, and it can do more than it looks like. Vigil blocks it.",
    "intent_mismatch": "This isn't what you said you wanted to do. Signing is blocked.",
    "phishing_domain": "This site is on a published scam list. Vigil blocks it.",
    "phishing_address": "Reported address. This address is on a published scam list. Vigil blocks it.",
    "hack_flag_red": "This contract has an active security warning. Vigil blocks it.",
    "too_many_parties": "Too many addresses. This involves more addresses than Vigil can check before you sign. Vigil blocks it.",
    "permit2_nonce_unverified": "This permit isn't the one Permit2 would accept now, or Vigil couldn't check it. Vigil blocks it.",
    "unlimited_approval": "This lets a contract spend an unlimited amount of this token.",
    "far_expiry": "This lasts longer than 30 days. Prefer a shorter one.",
    "approval_for_all": "This lets a contract move all of your tokens in a collection.",
    "no_slippage_protection": "This swap accepts any price, so you could get far less than you expect.",
    "recipient_not_sender": "The result goes to an address that isn't yours.",
    "offchain_order": "This signs an order that anyone can fill later without asking you again.",
    "contract_signature": "Contract signature. A smart contract account will check this signature, not only your address.",
    "intent_unsure": "You weren't sure what this does. Vigil shows what the check found. Sign only if you started this.",
    "intent_changed": "You changed your answer. Is it what you meant?",
    "risk_incomplete": "Couldn't fully check this contract. A source Vigil uses didn't answer. Treat it as unknown.",
    "unverified_contract": "Its code isn't published. No one can read what this contract does.",
    "qr_function_call": "This code asks for a contract call, not a simple payment. Check what it does.",
    "unknown_calldata": "Part of this can't be read. Vigil can't explain one of the steps.",
    "contract_creation": "This deploys a new contract from your account.",
    "unknown_verifying_contract": "Unfamiliar contract. Vigil doesn't recognise the contract that will use this signature.",
    "eip7702_delegation": "This lets another contract act for your account. Only continue if you started this.",
    "eip7702_any_chain": "This delegation works on every network, not only this one.",
    "unknown_token_outflow": "This sends a token Vigil doesn't recognise.",
    "spender_unknown": "Vigil has no record of who this spender is. Treat it as unknown.",
    "spender_young": "This spender was created only a few days ago.",
    "upgradeable_contract": "The owner can change this contract's code.",
    "env_opcode_on_value_path": "Behaves differently over time. The result changes with the block number or time, so the prediction may not hold. Sign only if you trust it.",
    "hack_flag_caution": "This contract has a recent security warning. Review it carefully.",
    "address_lookalike": "This address looks almost like one you know, but isn't the same. Check every character.",
    "clipboard_mismatch": "The address changed after you copied it. Pick the one you meant.",
    "control_characters": "This text contains hidden characters. Vigil shows them so nothing is concealed.",
    "url_in_text": "This message contains a link. Don't open links from a request you didn't start.",
    "idn_domain": "This site name uses look-alike letters from another alphabet.",
    "token_symbol_mismatch": "This token's name matches a well-known token, but it isn't that token.",
    "recipient_name_changed": "The name for this address changed since you last used it.",
    "recipient_is_contract": "The recipient is a contract, not a personal account. Check that it can receive funds.",
    "recipient_delegated": "The recipient has handed control of their account to a contract.",
    "sources_disagree": "Vigil's network sources disagree about the latest state.",
    "replaces_pending": "This replaces a transaction that is still pending.",
    "dapp_domain_unconfirmed": "Vigil couldn't confirm which site is asking. Only continue if you started this.",
    "contract_call": "This asks a contract to do something. Vigil shows the predicted result but can't confirm the contract's intent yet.",
    "personal_message": "Signatures can log you in, and some sites use them to take action for you. Only sign if you started this.",
    "delta_mismatch": "The check shows a different amount leaving than you are sending.",
    "verdict_unavailable": "Vigil's server didn't answer, so we can't show what this will do. Hold to sign only if you trust where it came from.",
    "simulation_failed": "The check of this transaction failed, so we can't show what it will do.",
    "simulation_reverted": "This transaction will probably fail. If you sign, you'll still pay the network fee.",
    "delay_bypass": "This skips the vault's waiting time. Only continue if you started it and both phones are yours.",
    "vault_state_unverified": "Vigil couldn't read the vault from the network, so it can't confirm what it holds.",
    "guardian_topup_over_cap": "This is more than a guardian account needs. Funds sent there can't be moved back except as fees.",
  ]

  static let guardedReasons: [String: String] = [
    "safe_admin_call": "This changes who controls your vault. Only confirm if you started it.",
    "delay_config_change": "This changes the safety delay on your vault. Only confirm if you started it.",
  ]
}
