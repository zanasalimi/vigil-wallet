import Foundation

// The parts of the copy that are logic rather than text. The text itself is generated into Copy.

extension Copy {
  /// Two groups of three read faster and are harder to mix up when two people compare them.
  static func groupedCode(_ digits: String) -> String {
    digits.count == 6 ? "\(digits.prefix(3)) \(digits.dropFirst(3))" : digits
  }

  static func spokenCode(_ digits: String) -> String {
    groupedCode(digits).map { $0 == " " ? "," : String($0) }.joined(separator: " ")
  }

  static func moreChecks(_ count: Int) -> String {
    count == 1 ? moreChecksOne : moreChecksOther(count)
  }

  /// One plain sentence per reason code. Unknown codes fall back to a generic caution, so a
  /// code added to the core later is never shown as nothing.
  static func lineFor(code: String?) -> String? {
    guard let code else { return nil }
    return reasonCopy[code]
  }

  // The reasons of a guarded request are about a change the user started, so "Vigil blocks it" would be wrong.
  static func guardedReason(_ code: String) -> String {
    guardedReasons[code] ?? reasonCopy[code] ?? genericCaution
  }
}
