import Foundation

/// What submitting the password field does. Chosen by the screen, carried out natively.
enum SecretPurpose: String, CaseIterable {
  case unlock
  case set
  case confirmSet = "confirm_set"
  case change
  case second
  case signFallback = "sign_fallback"
  case erase
  /// Checks the open persona's password and changes nothing, for an action the app guards.
  case confirm
  /// The current password, then a new one twice: all three entries and the change in one field.
  case replace
  /// The password of a backup file, typed on the page that saves it. It is staged here and used by
  /// the save that follows; the page draws the meter from the score the field reports.
  case backupFile = "backup_file"
  /// A private key to import, typed or pasted into a native window.
  case importKey = "import_key"

  /// Only a key is long enough to need the clipboard; a password never goes through it.
  var allowsPaste: Bool { self == .importKey }

  /// The steps where a new password is chosen show the rule lines and the strength meter.
  var choosesPassword: Bool { self == .set || self == .change || self == .second || self == .replace }
}

/// The submit button's text, named by key; the words themselves come from native copy.
enum SubmitLabel: String, CaseIterable {
  case unlock, `continue`, next, done, erase, set, change, second
}

/// Which words a new password's first entry carries as its placeholder, by key.
enum Placeholder: String, CaseIterable {
  case new, second
}

/// How a submit ended. Only the outcome crosses to JavaScript, never a character or a length.
enum SecretOutcome: Equatable {
  case unlocked(mustSetPassword: Bool)
  /// `triesLeft` is drawn in the native view and not sent.
  case wrong(triesLeft: Int?)
  case lockedOut(remainingMillis: Int64)
  case weak, mismatch, differentRequired, done, cancelled, failed

  var event: [String: Any] {
    switch self {
    case let .unlocked(mustSet): return ["outcome": "unlocked", "mustSetPassword": mustSet]
    case .wrong: return ["outcome": "wrong"]
    case let .lockedOut(remaining): return ["outcome": "locked_out", "remainingMs": Double(remaining)]
    case .weak: return ["outcome": "weak"]
    case .mismatch: return ["outcome": "mismatch"]
    case .differentRequired: return ["outcome": "different_required"]
    case .done: return ["outcome": "done"]
    case .cancelled: return ["outcome": "cancelled"]
    case .failed: return ["outcome": "failed"]
    }
  }
}

/// Whether a submit is running, so the app can show a spinner; no text and no length.
func submittingEvent(_ submitting: Bool) -> [String: Any] { ["submitting": submitting] }

/// Whether the field is empty, and only for the steps whose Next button needs it.
func stateEvent(_ purpose: SecretPurpose, empty: Bool) -> [String: Any]? {
  [.set, .confirmSet, .second, .backupFile].contains(purpose) ? ["empty": empty] : nil
}

/// The backup password's strength, 0 to 4: all the page learns about what was typed.
func scoreEvent(_ score: Int) -> [String: Any] { ["empty": score == 0, "score": score] }
