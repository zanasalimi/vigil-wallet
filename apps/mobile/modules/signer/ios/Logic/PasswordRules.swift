import Foundation

enum PasswordStrength: Equatable { case tooShort, weak, okay, strong }

/// The rule lines and the meter of a password being set. Nothing here leaves native code.
struct PasswordCheck: Equatable {
  let longEnough: Bool
  let notCommon: Bool
  let strength: PasswordStrength
  var acceptable: Bool { longEnough && notCommon }
}

/// The rules shown while a password is typed. The core decides at submit, on the normalised
/// bytes; these only tell the user ahead of time. The common-password and repeated-character
/// checks are the core's, passed in as `settable`.
enum PasswordRules {
  static let minChars = 10
  static let maxChars = 64
  /// What opening accepts; the field caps input here.
  static let maxBytes = 256

  private static let weakBelowBits = 50.0
  private static let strongFromBits = 70.0
  private static let lower = 26
  private static let upper = 26
  private static let digits = 10
  private static let symbols = 33
  // Letters of other scripts are counted as one wide alphabet, so a Persian password is not
  // judged by the Latin alphabet's size.
  private static let other = 100

  static func characters(_ text: String) -> Int { text.unicodeScalars.count }

  static func lengthInRange(_ characters: Int) -> Bool { (minChars...maxChars).contains(characters) }

  static func check(_ text: String, settable: Bool) -> PasswordCheck {
    let count = characters(text)
    let longEnough = lengthInRange(count)
    let strength: PasswordStrength
    if count < minChars {
      strength = .tooShort
    } else if !settable || !longEnough {
      strength = .weak
    } else {
      strength = grade(text, count: count)
    }
    return PasswordCheck(longEnough: longEnough, notCommon: settable, strength: strength)
  }

  // An estimate from length and the kinds of character used. It only ranks passwords the core
  // already accepts, and never refuses one.
  private static func grade(_ text: String, count: Int) -> PasswordStrength {
    var hasLower = false, hasUpper = false, hasDigit = false, hasSymbol = false, hasOther = false
    for scalar in text.unicodeScalars {
      switch scalar.value {
      case 0x61...0x7a: hasLower = true
      case 0x41...0x5a: hasUpper = true
      case 0x30...0x39: hasDigit = true
      case 0x20...0x7e: hasSymbol = true
      default: hasOther = true
      }
    }
    let pool = (hasLower ? lower : 0) + (hasUpper ? upper : 0) + (hasDigit ? digits : 0)
      + (hasSymbol ? symbols : 0) + (hasOther ? other : 0)
    let bits = Double(count) * log2(Double(pool))
    if bits < weakBelowBits { return .weak }
    return bits < strongFromBits ? .okay : .strong
  }
}
