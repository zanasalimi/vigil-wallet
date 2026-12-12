import Foundation

/// Lowercase hexadecimal only. `UInt8(_, radix: 16)` also accepts a leading sign and capital letters, which the
/// Android side refuses, so both platforms read exactly the same strings.
enum Hex {
  static func decode(_ text: String) -> Data? {
    let digits = Array(text.utf8)
    guard digits.count.isMultiple(of: 2) else { return nil }
    var out = Data(capacity: digits.count / 2)
    var index = 0
    while index < digits.count {
      guard let high = nibble(digits[index]), let low = nibble(digits[index + 1]) else { return nil }
      out.append(high << 4 | low)
      index += 2
    }
    return out
  }

  static func isDecimal(_ text: String, maxLength: Int = 20) -> Bool {
    !text.isEmpty && text.utf8.count <= maxLength && text.utf8.allSatisfy { $0 >= 0x30 && $0 <= 0x39 }
  }

  private static func nibble(_ byte: UInt8) -> UInt8? {
    switch byte {
    case 0x30...0x39: return byte - 0x30
    case 0x61...0x66: return byte - 0x61 + 10
    default: return nil
    }
  }
}
