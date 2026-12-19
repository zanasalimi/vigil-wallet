import Foundation

/// Display formatting for integer amounts. Everything works on the decimal digits as text, so
/// no amount ever passes through a floating-point type or a fixed-width integer.
enum Units {
  private static let group = 3

  /// Base units followed by the asset they are in, for an amount the core had no metadata to
  /// format. An NFT shows its contract and token id so two different tokens never read alike.
  static func unreadable(raw: String, asset: IntentAsset) -> String {
    switch asset {
    case .native: return "\(raw) (native units)"
    case let .erc20(token): return "\(raw) (\(token))"
    case let .nft(_, token, tokenId): return "\(raw) (\(token) #\(tokenId))"
    }
  }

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

  /// An amount for a glance: `text` is the core's formatted amount rounded to four decimals as the kit
  /// does. `below` is set when the value is smaller than the last digit shown, so the caller can say
  /// "less than" instead of letting a real cost read as nothing. The exact figure stays in the details.
  struct Brief: Equatable {
    let text: String
    let below: Bool
  }

  private static let briefDecimals = 4

  static func brief(_ formatted: String) -> Brief {
    let unchanged = Brief(text: formatted, below: false)
    guard let space = formatted.firstIndex(of: " ") else { return unchanged }
    let number = formatted[..<space]
    let rest = formatted[space...]
    let parts = number.split(separator: ".", omittingEmptySubsequences: false)
    guard parts.count == 2, parts[1].count > briefDecimals, let first = parts[0].first, first.isASCII, first.isNumber,
      parts[0].allSatisfy({ $0.isASCII && ($0.isNumber || $0 == ",") }), parts[1].allSatisfy({ $0.isASCII && $0.isNumber })
    else { return unchanged }
    let whole = parts[0].filter { $0 != "," }
    let fraction = Array(parts[1])
    let kept = String(fraction[..<briefDecimals])
    if whole.allSatisfy({ $0 == "0" }) && kept.allSatisfy({ $0 == "0" }) {
      return Brief(text: "0.\(String(repeating: "0", count: briefDecimals - 1))1\(rest)", below: true)
    }
    var digits = String(whole) + kept
    if fraction[briefDecimals] >= "5" { digits = incremented(digits) }
    let padded = String(repeating: "0", count: max(0, briefDecimals + 1 - digits.count)) + digits
    let split = padded.index(padded.endIndex, offsetBy: -briefDecimals)
    var decimals = String(padded[split...])
    while decimals.hasSuffix("0") { decimals.removeLast() }
    let grouped = commas(String(padded[..<split]))
    return Brief(text: (decimals.isEmpty ? grouped : "\(grouped).\(decimals)") + rest, below: false)
  }

  /// One added to a string of decimal digits, with the carry, so no width of integer can overflow.
  private static func incremented(_ digits: String) -> String {
    var out = Array(digits)
    var index = out.count - 1
    while index >= 0 {
      if out[index] == "9" {
        out[index] = "0"
        index -= 1
      } else {
        let order = Array("0123456789")
        out[index] = order[(order.firstIndex(of: out[index]) ?? 0) + 1]
        return String(out)
      }
    }
    return "1" + String(out)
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
