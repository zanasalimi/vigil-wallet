package app.vigil.signer.ui

// Generated from apps/mobile/src/copy/native.json by apps/mobile/scripts/generate-native-copy.mjs.
// Do not edit by hand: change the source and run the script again.
// Text for the native screens. Text for anything a transaction does comes from the core's
// summary; only the stable wording lives here.

internal object Copy {
  const val LOCK_TITLE = "Welcome back"
  const val UNLOCK_TITLE = "Unlock Vigil"
  const val ERASE_TITLE = "Erase Vigil from this phone"

  const val BIOMETRIC_ENROL_TITLE = "Turn on biometric unlock"
  const val BIOMETRIC_DISABLE_TITLE = "Turn off biometric unlock"
  const val USE_DEVICE_PIN = "Use PIN"

  const val USE_PIN = "Use a 6-digit PIN"
  const val PASSCODE_CHARS = "Use letters, numbers and symbols from a standard keyboard."

  const val PASSWORD_LABEL = "Password"
  const val PASSWORD_CURRENT = "Current password"
  const val PASSWORD_NEW = "New password"
  const val PASSWORD_REPEAT = "Repeat password"
  const val PASSWORD_SHOW = "Show password"
  const val PASSWORD_HIDE = "Hide password"
  const val PASSWORD_SUBMIT_UNLOCK = "Unlock"
  const val PASSWORD_SUBMIT_CONTINUE = "Continue"
  const val PASSWORD_SUBMIT_NEXT = "Next"
  const val PASSWORD_SUBMIT_DONE = "Done"
  const val PASSWORD_SUBMIT_ERASE = "Erase Vigil"
  const val PASSWORD_SUBMIT_SET = "Set it"
  const val PASSWORD_SUBMIT_CHANGE = "Change password"
  const val PASSWORD_SUBMIT_SECOND = "Set second password"
  const val PASSWORD_VERIFYING = "Checking"
  const val PASSWORD_WRONG = "That password isn't right."
  const val PASSWORD_NOT_CURRENT = "That's not your current password"
  fun passwordTriesLeft(count: Int) = "${count} tries left before a short wait."
  const val PASSWORD_LOCKED_TITLE = "Too many tries"
  fun passwordLockedBody(countdown: String) = "Try again in ${countdown}."
  const val PASSWORD_DIFFERENT = "Choose a different password."
  const val PASSWORD_MISMATCH = "Those passwords don't match."
  const val PASSWORD_PAIR_MISMATCH = "Those don't match. Type it again."
  const val PASSWORD_TYPE_AGAIN = "Type it again"
  const val PASSWORD_FAILED = "Couldn't check that. Try again."
  const val PASSWORD_RULE_LENGTH = "At least 10 characters"
  const val PASSWORD_RULE_COMMON = "Not a common password"
  const val PASSWORD_RULE_DIFFERENT = "Different from your main password"
  const val PASSWORD_RULE_MET = "Done"
  const val PASSWORD_RULE_UNMET = "Not yet"
  const val PASSWORD_STRENGTH_IDLE = "How strong it is"
  const val PASSWORD_STRENGTH_TOO_SHORT = "Too easy to guess"
  const val PASSWORD_STRENGTH_WEAK = "Getting there"
  const val PASSWORD_STRENGTH_OKAY = "Strong"
  const val PASSWORD_STRENGTH_STRONG = "Very strong"
  fun passwordStrengthSpoken(level: String) = "Password strength: ${level}"
  const val PASSWORD_WEAK_HINT = "Add a few more words to make it stronger."
  const val PASSWORD_PASTE_OFF = "Paste is turned off for passwords. Type it in."
  const val PASSWORD_CHANGE_TITLE = "Change password"
  const val PASSWORD_ERASE_TITLE = "Enter your password to erase"

  const val SIGN_WRONG_PASSWORD = "That password isn't right. Nothing was signed. Try again."
  const val SIGN_NOT_CONFIRMED = "Couldn't confirm it was you. Nothing was signed. Try again."
  const val SIGN_LOCKED = "Your wallet locked itself. Nothing was signed. Unlock it and try again."

  const val PASSWORD_SIGN_TITLE = "Enter your password to sign"
  const val PASSWORD_CREATE_TITLE = "Create a password"
  const val PASSWORD_SIGN_BODY = "This phone has no screen lock, so your password confirms every signature."
  const val PASSWORD_SIGN_CONFIRM_BODY = "Your password confirms this signature."
  const val PASSWORD_GUARDED_TITLE = "Enter your password to confirm"
  const val PASSWORD_GUARDED_BODY = "Changing a vault needs your password, not only a tap."
  const val PASSWORD_FORGET_TITLE = "Enter your password to forget this vault"
  const val PASSWORD_REMOVE_WALLET_TITLE = "Enter your password to remove this wallet"

  const val IMPORT_KEY_TITLE = "Enter the private key"
  const val IMPORT_KEY_BODY = "64 characters, 0 to 9 and a to f, with or without 0x."
  const val IMPORT_KEY_LABEL = "Private key"
  const val IMPORT_KEY_CHIP = "Screenshots blocked"
  const val IMPORT_KEY_PASTE = "Paste"
  const val IMPORT_KEY_PASTE_NOTE = "The clipboard is cleared after pasting"
  const val IMPORT_KEY_SHOW = "Show key"
  const val IMPORT_KEY_HIDE = "Hide key"
  const val IMPORT_KEY_INVALID = "That isn't a valid private key. It should be 64 characters, 0 to 9 and a to f."
  const val IMPORT_KEY_BUSY = "Importing..."
  const val IMPORT_KEY_HELD = "That key is already in Vigil."

  const val PASSWORD_GUARDIAN_WORDS_TITLE = "Enter your password to see your guardian words"

  const val DURESS_SECOND_TITLE = "Second password"
  const val DURESS_SECOND_BODY = "A second password opens a different wallet on this phone."
  const val DURESS_SECOND_LABEL = "Second password"
  const val DURESS_SECOND_REPEAT = "Repeat second password"
  const val DURESS_SECOND_WARNING = "Setting or removing a second password erases the other wallet's data on this phone. You can get it back only with its own recovery phrase or backup file."
  const val DURESS_HOLD_SET = "Hold to set second password"
  const val DURESS_HOLD_REMOVE = "Hold to remove second password"
  const val DURESS_SET_ACTION = "Set second password"
  const val DURESS_REMOVE_ACTION = "Remove second password"
  const val DURESS_TAP_AGAIN = "Tap again to confirm, within 5 seconds"
  const val DURESS_MIGRATE_TITLE = "Vigil now uses a password"
  const val DURESS_MIGRATE_BODY = "Choose a password to open Vigil from now on. Your wallet and funds are unchanged."
  fun duressMigrateStep(step: Int, total: Int) = "Step ${step} of ${total}"
  const val DURESS_MIGRATE_SECOND = "If you use a second password, set it again now"
  const val DURESS_MIGRATE_SECOND_BODY = "Setting it clears the other wallet's local data on this phone (its contacts, connections and pairings). Its funds stay on the network, and you can restore that wallet from its recovery phrase or backup file."
  const val DURESS_MIGRATE_SET = "Set second password"
  const val DURESS_MIGRATE_PICK_BODY = "Pick one you'll remember. It has to be different from the password you just chose."
  const val DURESS_MIGRATE_SKIP = "I don't use one"
  const val DURESS_MIGRATE_FAILED = "Couldn't save your password. Your old PIN still works. Try again."
  const val DURESS_MIGRATE_SECOND_FAILED = "Couldn't set the second password. Try again, or choose I don't use one."
  const val DURESS_MIGRATE_SECURING = "Securing your wallet..."
  const val DURESS_MIGRATE_SECURING_STUCK = "Securing is taking longer than usual."

  const val BACKUP_TITLE = "Choose a backup password"
  const val BACKUP_BODY = "12 or more characters. You need it to open this backup, and it can't be your password."
  const val BACKUP_CONFIRM_TITLE = "Enter it again"
  const val BACKUP_CONFIRM_BODY = "So we know it's the one you meant."
  const val BACKUP_WEAK = "Too easy to guess. Use 12 or more characters that aren't a common phrase."
  const val BACKUP_IN_USE = "This can't be used as a backup password. Choose another."
  const val BACKUP_MISMATCH = "Those passwords don't match. Try again."
  const val RESTORE_TITLE = "Enter your backup password"
  const val RESTORE_BODY = "The password you chose when you made this backup."
  const val RESTORE_WRONG = "That password didn't open the file. Check it, or pick the right file."

  const val DELETE = "Delete"
  const val SUBMIT = "Continue"
  const val CANCEL = "Cancel"
  const val DONE = "Done"

  fun revealTitle(count: Int) = "Your ${count} words"
  const val REVEAL_BODY = "Write them down in order. Anyone who has them can take everything."
  const val HOLD_TO_REVEAL = "Hold to reveal"
  const val HIDDEN_STATUS = "Hidden · screenshots blocked"
  const val REVEALED_STATUS = "Visible while you hold"
  const val WROTE_DOWN = "I wrote them down"
  const val SCREEN_READER_TITLE = "Your screen reader will read the words aloud."
  const val SCREEN_READER_BODY = "Make sure nobody can hear."
  const val REVEAL = "Reveal"
  const val CHECK_TITLE = "Quick check"
  fun checkBody(positions: String) = "Tap word ${positions}. This proves the paper copy is right."
  fun wrongWord(position: Int) = "That's not word #${position}. Check your paper and try again."
  const val PICKER_TITLE = "Enter your recovery phrase"
  const val PICKER_BODY = "Pick each word from the list. Your keyboard never sees it."

  const val PHRASE_EMPTY = "Your 12 or 24 words, in order"
  fun phraseCount(filled: Int, size: Int) = "${filled} / ${size} words"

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
  fun wordSlot(position: Int) = "Word ${position}"
  fun wordNamed(position: Int, word: String) = "Word ${position}, ${word}"
  fun wordUnknown(position: Int, word: String) = "Word ${position}, ${word}, not in the list"
  const val PHRASE_BAD_WORD = "That word isn't in the list. Check the spelling."
  const val EMPTY_SLOT = "empty"
  const val WORDS_KEYBOARD_THIRD_PARTY = "Your keyboard app can see what you type here. Switch to your phone's own keyboard to enter your password."
  const val PHRASE_KEYBOARD_THIRD_PARTY = "Your keyboard app can see what you type here. Switch to your phone's own keyboard to enter your words."
  const val WORDS_KEYBOARD_CHANGE = "Change keyboard"

  const val COMPARE_TITLE = "Check the code"
  const val COMPARE_BODY = "The other phone should show the same 6 digits. If anything is different, tap No."
  const val CODES_MATCH = "They match"
  const val CODES_DIFFER = "No"
  const val COMPARE_PEER_CHECKING = "The other phone is checking"
  const val GUARDIAN_TITLE = "Is this your guardian phone?"
  const val GUARDIAN_BODY = "Your vault names this address as its guardian. Open the guardian phone and check that it shows the same address. Confirm only if it does."
  const val GUARDIAN_CONFIRM = "It's my guardian phone"
  const val GUARDIAN_DECLINE = "I don't know this address"
  const val OWNER_TITLE = "Is this your main phone?"
  const val OWNER_BODY = "Your vault names this address as its other key. Open the main phone and check that it shows the same address. Confirm only if it does."
  const val OWNER_CONFIRM = "It's my main phone"

  const val PASSWORD_IMPORT_KEY_TITLE = "Enter your password to add a key"
  const val IMPORT_CONFIRM_TITLE = "This is the wallet it would add"
  const val IMPORT_CONFIRM = "Import"

  const val FORGET_TITLE = "Forget this vault?"
  const val FORGET_BODY = "This phone will stop watching it, but it is still one of the vault's two keys. To stop being a guardian, replace it from the main phone first."
  const val FORGET_CONFIRM = "Forget"
  const val FORGET_DECLINE = "Keep"
  const val REMOVE_TITLE = "Remove this vault?"
  const val REMOVE_BODY = "This phone is no longer one of the vault's keys. Removing it only erases what this phone saved about the vault. The vault and its funds are not affected. This can't be undone."
  const val REMOVE_CONFIRM = "Remove"
  const val ABANDON_TITLE = "Remove this unfinished vault?"
  const val ABANDON_BODY = "Vigil couldn't confirm this vault was created. If it was, removing it means this phone stops showing and watching it. The funds stay in the vault, and you can add it back by scanning its code on your guardian phone. If you keep it, Vigil checks it again later."
  const val REPLACE_BODY = "Vigil couldn't confirm this vault was created. If it was, removing it means this phone stops showing and watching it. The funds stay in the vault, and you can add it back by scanning its code on your guardian phone. If you keep it, Vigil stops setting up the new vault and checks this one again later."

  const val SIGN = "Sign"
  const val HOLD_TO_SIGN = "Hold to sign"
  const val HOLD_ANYWAY = "Hold to sign anyway"
  const val KEEP_HOLDING = "Keep holding"
  const val STATUS_CHECKING = "Checking…"
  const val STATUS_SAFE = "All clear. Hold to sign."
  const val STATUS_CAUTION = "Couldn't be sure. Your call."
  const val STATUS_GUARDED = "This changes your vault. Hold, then enter your PIN."
  const val STATUS_BLOCKED = "Blocked. Nothing was signed."
  const val TITLE_TRANSACTION = "Transaction request"
  const val TITLE_SIGNATURE = "Signature request"
  const val TITLE_VAULT = "Vault request"
  const val TITLE_REVIEW = "Review"
  const val DOMAIN_VERIFIED = "Verified domain"
  const val YOU_SEND = "You send"
  fun feePaidTo(network: String) = "Paid to ${network}, not to Vigil"
  fun lessThan(amount: String) = "Less than ${amount}"
  fun sendTo(who: String) = "to ${who}"
  fun fromLine(who: String) = "From ${who}"
  const val FEE_AT_MOST = "at most"
  const val SHOW_FULL_MESSAGE = "Show full message"
  const val GAS_LIMIT = "Gas limit"
  fun nonceRead(nonce: String) = "${nonce} · read from the chain"
  const val CHECK_SIMULATED = "Simulated"
  const val SIM_SAME = "Same as shown"
  const val SIM_FAILED = "Couldn't run it, can't be sure"
  const val SIM_REVERTED = "It would fail"
  const val CHECK_FINDINGS = "Risk checks"
  const val FINDINGS_NONE = "Nothing found"
  fun findingsSome(count: Int) = "${count} to look at"
  const val CONFIRM_SIGN = "Confirm sign"
  const val SIGN_ARMED = "Tap again to sign, within 5 seconds"
  const val SIGN_EXPIRED = "Sign request expired. Tap Sign to start again."
  const val REVIEW_TRANSACTION = "Review transaction"
  const val SIGNING = "Signing"
  const val REJECT = "Reject"
  const val CLOSE = "Close"
  const val SIGN_ANYWAY = "Sign anyway"
  const val ACKNOWLEDGE_FAILURE = "I understand it will probably fail and still cost a fee."
  const val UNLIMITED = "Unlimited"
  const val PRESENCE_TITLE = "Confirm to sign"
  const val PRESENCE_HELP = "Signing needs your fingerprint, face or phone passcode. Try again, or reject."
  const val SIGN_FAILED = "Something went wrong preparing this signature. Nothing was signed. Try again."
  const val YOU = "You"
  const val DETAILS = "Details"
  const val NOTHING_LEAVES = "Nothing leaves your wallet"
  fun operatorCanMove(who: String) = "${who} can move"
  const val ALL_ITEMS = "All items"
  const val LEAVES_NOW = "Leaves your wallet now"
  const val NOTHING = "Nothing"
  const val OPERATOR = "Operator"
  const val COLLECTION = "Collection"
  const val UNREADABLE_AMOUNT = "Amount can't be shown"
  const val APPROVES = "Gives permission to spend"
  const val NETWORK = "Network"
  const val FROM = "From"
  const val TO = "To"
  const val CONTRACT = "Contract"
  fun verifiedName(who: String) = "${who} · verified"
  const val NOT_VERIFIED = "Not verified"
  const val AMOUNT = "Amount"
  const val NONCE = "Nonce"
  const val NETWORK_FEE = "Network fee"
  const val L1_FEE = "Layer 1 fee, estimate"
  const val RAW_DATA = "Raw data"
  const val MESSAGE = "Message"
  const val CONTRACT_CREATION = "New contract"
  const val SPENDER = "Spender"
  const val TOKEN = "Token"
  const val TOKENS = "tokens"
  const val VALID_UNTIL = "Valid until"
  const val SIGN_BEFORE = "Valid to sign until"
  const val NO_EXPIRY = "No expiry"
  const val PRIMARY_TYPE = "Type"
  const val DOMAIN_NAME = "App name"
  const val DOMAIN_VERSION = "Version"
  const val DELEGATE = "Delegate"
  const val ANY_NETWORK = "Any network"
  const val CALLS_TITLE = "Steps inside this transaction"
  const val VAULT = "Vault"
  const val GUARDIAN = "Guardian"
  const val GUARDIAN_ACCOUNT = "Guardian account"
  const val VAULT_CREATE_TITLE = "Create a vault"
  const val VAULT_REPLACE_TITLE = "Replace the guardian"
  const val VAULT_TRANSFER_TITLE = "Skip the vault's waiting time"
  const val VAULT_QUEUE_TITLE = "Queue a withdrawal"
  const val VAULT_OTHER_TITLE = "Vault transaction"
  const val GUARDED_HOLD = "Hold to confirm"
  const val UNKNOWN_TOKEN = "Unknown token"
  const val UNVERIFIED_TOKEN = "unverified token"
  const val TYPED_CAPTION = "Signatures aren't simulated. This is exactly what the data says."
  const val SIGNING_WHAT = "What you're signing"
  const val CONTRACT_SIGNATURE_TITLE = "Contract signature"
  const val CONTRACT_SIGNATURE_BODY = "A smart contract account will check this signature, not only your address."
  const val TRANSFER_BODY = "This signature is single use."
  const val YOU_GIVE = "You give"
  const val YOU_GET = "You get"
  const val OTHERS_GET = "Others get"
  const val OFFER_VALID = "Offer valid until"
  const val DELEGATION_TITLE = "Delegates your account"
  const val DELEGATION_CLEARS = "Removes the delegation"
  const val SIGNING_BLOCKED = "Signing is blocked"
  const val INTENT_MATCHES = "Matches what you asked"
  const val INTENT_MISMATCH = "Doesn't match"
  const val INTENT_UNSURE = "You weren't sure what this does"
  const val INTENT_CHANGED = "You changed your answer"
  const val INTENT_UNAVAILABLE = "Couldn't compare"
  const val INTENT_ASK = "What were you trying to do?"
  const val STATUS_INTENT_ASK = "I'll check it once you answer"
  fun intentSaid(label: String) = "You said: ${label}"
  fun intentWrong(does: String) = "That isn’t what this request does. ${does} Pick again, or reject it."
  fun intentUnsureNote(does: String) = "If you didn’t start this, reject it. ${does}"
  const val STATUS_INTENT_CHECKED = "Checked. Hold to sign."
  const val STATUS_INTENT_DESCRIBED = "Not compared with what it does. Hold to sign."
  const val STATUS_INTENT_AGAIN = "Answer again to continue"
  const val STATUS_INTENT_UNSURE = "Only sign if you started this"
  const val CHECK_DOES = "What it does"
  const val CHECK_DOES_UNSURE = "You weren’t sure what it does"
  const val SHOW_LESS = "Show fewer checks"
  const val CHECK_PASSED = "Passed"
  const val CHECK_WARNING = "Needs a look"
  const val CHECK_FAILED = "Failed"
  const val CHECK_RUNNING = "Checking"
  const val SCROLL_TO_REVIEW = "Scroll to review"
  const val BLOCKED_BODY = "Vigil won't sign this. Nothing was signed."
  const val CHECKING_RECIPIENT = "Checking who this goes to"
  const val UNREADABLE_TITLE = "This signature can't be read"
  const val UNREADABLE_BODY = "The data is malformed, so there's no way to know what you'd agree to. Vigil won't sign it."
  const val LESS_THAN_EXPECTED = "You'll get less than expected"
  fun lessThanExpectedBody(leaves: String, arrives: String) = "${leaves} leaves and ${arrives} arrives. This token takes a fee on transfers."
  const val BLOCKED_WORD = "Blocked"
  const val CHECK_WORD = "Check"
  fun permitTitle(spender: String, symbol: String) = "Let ${spender} spend your ${symbol}"
  fun permitBody(amount: String, date: String) = "Up to ${amount}, until ${date}. It doesn't move anything yet; the spender can do it later without asking again."
  fun permit2Title(spender: String, amount: String) = "Let ${spender} use ${amount} through Permit2"
  fun permit2Body(date: String) = "Access lasts until ${date}."
  fun transferTitle(spender: String, amount: String) = "Let ${spender} take up to ${amount} once"
  fun unknownTokenBody(token: String) = "${token}. Vigil can't show a readable amount."
  fun restrictedBy(zone: String) = "Restricted by ${zone}"
  fun anyFromCollection(collection: String) = "Any item from ${collection}"
  fun delegationBody(delegate: String) = "This would hand control of your account to ${delegate}. Vigil blocks it."
  const val GENERIC_CAUTION = "Vigil can't fully check this. Review it carefully."
  const val GENERIC_BLOCKED = "Vigil won't sign this."
  const val MORE_CHECKS_ONE = "1 more check"
  fun moreChecksOther(count: Int) = "${count} more checks"

  const val DEVICE_WARNING = "This phone looks modified, so Vigil cannot be sure what is on screen. Check every detail before you sign."
  const val OVERLAY_TITLE = "Another app is drawing over Vigil"
  const val OVERLAY_BODY = "Close it, or turn off screen overlays for it in Settings, then try again."

  val reasons: Map<String, String> = mapOf(
    "eth_sign_unsupported" to "Vigil never signs eth_sign. This kind of signature can approve anything without showing what. Ask the app for a normal transaction or message.",
    "binary_message" to "This message can't be read. It's raw data, not text, so Vigil won't sign it.",
    "hash_shaped_message" to "This message can't be read. It's raw data, not text, so Vigil won't sign it.",
    "empty_message" to "This message is empty, so there is nothing to sign.",
    "unsupported_typed_data" to "Vigil can't read this signature yet.",
    "typed_data_disabled" to "Vigil can't read this signature yet. Typed-data signatures are supported in a later version.",
    "domain_chain_mismatch" to "Wrong network. The signature is for a different chain than the request said.",
    "domain_incomplete" to "Missing details. The signature doesn't say which network or contract it's for, so it could be reused elsewhere. Vigil won't sign it.",
    "domain_unexpected_field" to "This signature carries a field Vigil doesn't expect in its header. Vigil won't sign what it can't fully explain.",
    "chain_id_mismatch" to "Wrong network. This transaction is for a different chain than the request said.",
    "unknown_chain" to "Vigil doesn't know this network, so it can't check the request.",
    "pre_eip155" to "Old transaction format. It can be replayed on other networks.",
    "eip7702_not_allowed" to "Account delegation isn't allowed. This would hand control of your account to another contract.",
    "unsupported_transaction_type" to "Vigil can't read this kind of transaction.",
    "safe_delegatecall" to "This hands your Safe's full authority to another contract. Vigil blocks it.",
    "malformed_input" to "This request is damaged and can't be read.",
    "input_too_large" to "This request is too large to read safely. Vigil won't sign it.",
    "invalid_uri" to "This link isn't a valid request, so nothing was opened.",
    "scheme_not_allowed" to "This link type isn't supported, so nothing was opened.",
    "request_expired" to "This request has already expired. Ask the app for a new one.",
    "reserved_name" to "This name is reserved. Choose another.",
    "safe_refund_params" to "This would pay out of the vault as a refund to someone else. Vigil refuses it.",
    "vault_request_external" to "An app asked for a signature on your vault. Vault changes happen inside Vigil, so Vigil won't sign it.",
    "safe_not_paired" to "This isn't a request this phone can sign for its paired vault. Vigil refuses it.",
    "replacement_attempts" to "This guardian change was signed too many times without finishing. Wait for the network to settle, then start again.",
    "account_reserved" to "This account is kept for guarding a vault, so it signs nothing else. Vigil refuses it.",
    "wallet_not_listed" to "This wallet is not in your list on this phone, so Vigil refuses to sign with it.",
    "watch_only" to "This wallet is watch-only, so it has no key here to sign with. Vigil refuses it.",
    "not_vault_owner" to "Only the vault's owner account can sign for this vault. Vigil refuses it.",
    "spender_is_eoa" to "The spender is a personal account, not a contract. Real apps use contracts, so Vigil blocks this.",
    "hidden_transfer" to "Part of this sends your assets to a personal account you didn't pick. Vigil blocks it.",
    "order_no_payment" to "You'd get nothing. This order gives away your assets and pays you nothing. Vigil blocks it.",
    "overlay_detected" to "Another app is drawing over Vigil. Close it, or turn off screen overlays for it in Settings, then try again.",
    "implementation_changed" to "This contract changed just now. Its code was swapped after Vigil checked it. Vigil blocks it. Nothing was signed.",
    "verifying_contract_lookalike" to "Look-alike contract. This address imitates a known one but isn't it. Vigil blocks it.",
    "safe_admin_call" to "This changes who controls your Safe. Vigil blocks it.",
    "delay_config_change" to "This changes the safety delay on your vault. Vigil blocks it.",
    "fee_absurd" to "The network fee is far higher than it should be. Vigil blocks it.",
    "gas_limit_absurd" to "The gas limit is far higher than the network allows. Vigil blocks it.",
    "vault_wrong_chain" to "This address has no vault on this network. Money sent here may be lost. Vigil blocks it.",
    "nested_too_deep" to "This hides calls more than three levels deep, so Vigil can't show what they do. Vigil blocks it.",
    "non_canonical_calldata" to "This request is written in an unusual way that only some older contracts accept, and it can do more than it looks like. Vigil blocks it.",
    "intent_mismatch" to "This isn't what you said you wanted to do. Signing is blocked.",
    "phishing_domain" to "This site is on a published scam list. Vigil blocks it.",
    "phishing_address" to "Reported address. This address is on a published scam list. Vigil blocks it.",
    "hack_flag_red" to "This contract has an active security warning. Vigil blocks it.",
    "too_many_parties" to "Too many addresses. This involves more addresses than Vigil can check before you sign. Vigil blocks it.",
    "permit2_nonce_unverified" to "This permit isn't the one Permit2 would accept now, or Vigil couldn't check it. Vigil blocks it.",
    "unlimited_approval" to "This lets a contract spend an unlimited amount of this token.",
    "far_expiry" to "This lasts longer than 30 days. Prefer a shorter one.",
    "approval_for_all" to "This lets a contract move all of your tokens in a collection.",
    "no_slippage_protection" to "This swap accepts any price, so you could get far less than you expect.",
    "recipient_not_sender" to "The result goes to an address that isn't yours.",
    "offchain_order" to "This signs an order that anyone can fill later without asking you again.",
    "contract_signature" to "Contract signature. A smart contract account will check this signature, not only your address.",
    "intent_unsure" to "You weren't sure what this does. Vigil shows what the check found. Sign only if you started this.",
    "intent_changed" to "You changed your answer. Is it what you meant?",
    "risk_incomplete" to "Couldn't fully check this contract. A source Vigil uses didn't answer. Treat it as unknown.",
    "unverified_contract" to "Its code isn't published. No one can read what this contract does.",
    "qr_function_call" to "This code asks for a contract call, not a simple payment. Check what it does.",
    "unknown_calldata" to "Part of this can't be read. Vigil can't explain one of the steps.",
    "contract_creation" to "This deploys a new contract from your account.",
    "unknown_verifying_contract" to "Unfamiliar contract. Vigil doesn't recognise the contract that will use this signature.",
    "eip7702_delegation" to "This lets another contract act for your account. Only continue if you started this.",
    "eip7702_any_chain" to "This delegation works on every network, not only this one.",
    "unknown_token_outflow" to "This sends a token Vigil doesn't recognise.",
    "spender_unknown" to "Vigil has no record of who this spender is. Treat it as unknown.",
    "spender_young" to "This spender was created only a few days ago.",
    "upgradeable_contract" to "The owner can change this contract's code.",
    "env_opcode_on_value_path" to "Behaves differently over time. The result changes with the block number or time, so the prediction may not hold. Sign only if you trust it.",
    "hack_flag_caution" to "This contract has a recent security warning. Review it carefully.",
    "address_lookalike" to "This address looks almost like one you know, but isn't the same. Check every character.",
    "clipboard_mismatch" to "The address changed after you copied it. Pick the one you meant.",
    "control_characters" to "This text contains hidden characters. Vigil shows them so nothing is concealed.",
    "url_in_text" to "This message contains a link. Don't open links from a request you didn't start.",
    "idn_domain" to "This site name uses look-alike letters from another alphabet.",
    "token_symbol_mismatch" to "This token's name matches a well-known token, but it isn't that token.",
    "recipient_name_changed" to "The name for this address changed since you last used it.",
    "recipient_is_contract" to "The recipient is a contract, not a personal account. Check that it can receive funds.",
    "recipient_delegated" to "The recipient has handed control of their account to a contract.",
    "sources_disagree" to "Vigil's network sources disagree about the latest state.",
    "replaces_pending" to "This replaces a transaction that is still pending.",
    "dapp_domain_unconfirmed" to "Vigil couldn't confirm which site is asking. Only continue if you started this.",
    "contract_call" to "This asks a contract to do something. Vigil shows the predicted result but can't confirm the contract's intent yet.",
    "personal_message" to "Signatures can log you in, and some sites use them to take action for you. Only sign if you started this.",
    "delta_mismatch" to "The check shows a different amount leaving than you are sending.",
    "verdict_unavailable" to "Vigil's server didn't answer, so we can't show what this will do. Hold to sign only if you trust where it came from.",
    "simulation_failed" to "The check of this transaction failed, so we can't show what it will do.",
    "simulation_reverted" to "This transaction will probably fail. If you sign, you'll still pay the network fee.",
    "delay_bypass" to "This skips the vault's waiting time. Only continue if you started it and both phones are yours.",
    "vault_state_unverified" to "Vigil couldn't read the vault from the network, so it can't confirm what it holds.",
    "guardian_topup_over_cap" to "This is more than a guardian account needs. Funds sent there can't be moved back except as fees.",
  )

  val guardedReasons: Map<String, String> = mapOf(
    "safe_admin_call" to "This changes who controls your vault. Only confirm if you started it.",
    "delay_config_change" to "This changes the safety delay on your vault. Only confirm if you started it.",
  )
}
