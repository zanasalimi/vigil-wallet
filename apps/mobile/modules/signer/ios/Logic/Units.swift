import Foundation

/// Display formatting for integer amounts. Everything works on the decimal digits as text, so
/// no amount ever passes through a floating-point type or a fixed-width integer.
enum Units {
  private static let nativeDecimals = 18
  private static let gweiDecimals = 9
  private static let group = 3

  /// "1,234.5 USDC" from base units, or nil when `raw` is not a decimal integer.
  static func format(_ raw: String, decimals: Int, symbol: String) -> String? {
    var digits = Substring(raw)
    var negative = false
    if digits.hasPrefix("-") || digits.hasPrefix("−") {
      negative = true
      digits = digits.dropFirst()
    }
    guard !digits.isEmpty, decimals >= 0, digits.utf8.allSatisfy({ $0 >= 48 && $0 <= 57 }) else { return nil }
    var trimmed = String(digits.drop(while: { $0 == "0" }))
    if trimmed.isEmpty { trimmed = "0" }
    let padded = String(repeating: "0", count: max(0, decimals + 1 - trimmed.count)) + trimmed
    let split = padded.index(padded.endIndex, offsetBy: -decimals)
    let whole = String(padded[..<split])
    var fraction = String(padded[split...])
    while fraction.hasSuffix("0") { fraction.removeLast() }
    let grouped = commas(whole)
    let number = fraction.isEmpty ? grouped : "\(grouped).\(fraction)"
    let sign = negative && trimmed != "0" ? "−" : ""
    return "\(sign)\(number) \(symbol)"
  }

  private static func commas(_ whole: String) -> String {
    var out = ""
    for (offset, char) in whole.reversed().enumerated() {
      if offset > 0 && offset % group == 0 { out.append(",") }
      out.append(char)
    }
    return String(out.reversed())
  }

  /// Rewrites the raw wei figures in a sentence the core wrote into the chain's own unit, so the
  /// user never has to count digits. A sentence with no such figure is returned unchanged.
  static func humaniseWei(_ text: String, nativeSymbol: String?) -> String {
    guard let nativeSymbol else { return text }
    let perGas = replace(text, pattern: #"\b(\d+) wei per gas\b"#) { digits in
      format(digits, decimals: gweiDecimals, symbol: "gwei").map { "\($0) per gas" }
    }
    return replace(perGas, pattern: #"\b(\d+) wei\b"#) { digits in
      format(digits, decimals: nativeDecimals, symbol: nativeSymbol)
    }
  }

  private static func replace(_ text: String, pattern: String, with convert: (String) -> String?) -> String {
    guard let expression = try? NSRegularExpression(pattern: pattern) else { return text }
    var result = text
    let whole = NSRange(text.startIndex..., in: text)
    for match in expression.matches(in: text, range: whole).reversed() {
      guard let digitsRange = Range(match.range(at: 1), in: result), let fullRange = Range(match.range, in: result),
        let replacement = convert(String(result[digitsRange]))
      else { continue }
      result.replaceSubrange(fullRange, with: replacement)
    }
    return result
  }

  /// The symbol an already formatted amount ends with, such as "ETH" for "0.001 ETH".
  static func symbolOf(_ formatted: String) -> String? {
    guard let space = formatted.lastIndex(of: " ") else { return nil }
    let symbol = String(formatted[formatted.index(after: space)...])
    return symbol.contains(where: \.isLetter) ? symbol : nil
  }
}

/// Dates for expiries. UTC and written out, so a deadline reads the same on every device.
enum DateText {
  private static let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
  /// The core saturates a permit that never expires to the largest value; past year 9999 is "no expiry".
  private static let lastShown: UInt64 = 253_402_300_799

  static func format(_ epochSeconds: UInt64) -> String? {
    guard epochSeconds <= lastShown else { return nil }
    let seconds = Int64(epochSeconds)
    let days = seconds / 86_400
    let rest = seconds % 86_400
    // Civil date from a day count (Howard Hinnant's algorithm), valid for every date shown.
    let shifted = days + 719_468
    let era = shifted / 146_097
    let dayOfEra = shifted - era * 146_097
    let yearOfEra = (dayOfEra - dayOfEra / 1_460 + dayOfEra / 36_524 - dayOfEra / 146_096) / 365
    let dayOfYear = dayOfEra - (365 * yearOfEra + yearOfEra / 4 - yearOfEra / 100)
    let monthIndex = (5 * dayOfYear + 2) / 153
    let day = dayOfYear - (153 * monthIndex + 2) / 5 + 1
    let month = monthIndex < 10 ? monthIndex + 3 : monthIndex - 9
    let year = yearOfEra + era * 400 + (month <= 2 ? 1 : 0)
    let hour = String(rest / 3_600).leftPad(2)
    let minute = String(rest % 3_600 / 60).leftPad(2)
    return "\(day) \(months[Int(month) - 1]) \(year), \(hour):\(minute) UTC"
  }
}

private extension String {
  func leftPad(_ width: Int) -> String {
    String(repeating: "0", count: max(0, width - count)) + self
  }
}
