import Foundation

/// The strength the backup file's password page shows, 0 to 4, as the design draws it: bars that
/// fill from "Too easy to guess" to "Very strong". Only this number leaves the field; the core's
/// own check still decides whether the password is accepted when it is saved.
enum BackupMeter {
  static let max = 4
  private static let minLength = 10
  private static let longLength = 18

  static func score(_ text: String) -> Int {
    let scalars = Array(text.unicodeScalars)
    if scalars.isEmpty { return 0 }
    var lower = false
    var upperOrDigit = false
    var other = false
    for scalar in scalars {
      switch scalar {
      case "a"..."z": lower = true
      case "A"..."Z", "0"..."9": upperOrDigit = true
      default: other = true
      }
    }
    var score = 1
    if scalars.count >= minLength { score += 1 }
    if lower && upperOrDigit { score += 1 }
    if other || scalars.count >= longLength { score += 1 }
    return scalars.count < minLength ? Swift.min(score, 1) : score
  }
}
