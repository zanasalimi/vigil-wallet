import Foundation

enum PinKind { case digits, passcode }

enum PinCheck: Equatable {
  case valid, tooShort, badCharacters, weak
}

/// What a PIN or passcode may be, applied to the bytes the pad collected.
enum PinRules {
  static let digitCount = 6
  static let passcodeMin = 8
  static let passcodeMax = 64

  static func check(_ kind: PinKind, _ pin: [UInt8]) -> PinCheck {
    switch kind {
    case .digits: return checkDigits(pin)
    case .passcode: return checkPasscode(pin)
    }
  }

  private static let zero = UInt8(ascii: "0")
  private static let nine = UInt8(ascii: "9")

  private static func checkDigits(_ pin: [UInt8]) -> PinCheck {
    if pin.count != digitCount || pin.contains(where: { $0 < zero || $0 > nine }) {
      return .badCharacters
    }
    return isWeak(pin) ? .weak : .valid
  }

  private static func checkPasscode(_ pin: [UInt8]) -> PinCheck {
    if pin.count < passcodeMin { return .tooShort }
    if pin.count > passcodeMax || pin.contains(where: { $0 < 0x20 || $0 > 0x7e }) {
      return .badCharacters
    }
    return .valid
  }

  // The same refusal text is used when a new PIN opens the other slot, so the two read alike.
  private static func isWeak(_ pin: [UInt8]) -> Bool {
    let allSame = pin.allSatisfy { $0 == pin[0] }
    let ascending = (1..<pin.count).allSatisfy { Int(pin[$0]) - Int(pin[$0 - 1]) == 1 }
    let descending = (1..<pin.count).allSatisfy { Int(pin[$0 - 1]) - Int(pin[$0]) == 1 }
    let repeatedBlock = (2...3).contains { size in
      pin.count % size == 0 && (size..<pin.count).allSatisfy { pin[$0] == pin[$0 - size] }
    }
    let pairs = pin[0] == pin[1] && pin[2] == pin[3] && pin[4] == pin[5]
    return allSame || ascending || descending || repeatedBlock || pairs
  }
}
