import Foundation

/// An address the way the kit lays it out for reading: the prefix with the first four digits, then groups of four,
/// in rows of five, with the first and last groups emphasised because look-alike addresses match there.
enum AddressGroups {
  struct Group: Equatable {
    let text: String
    let emphasised: Bool
  }

  private static let prefix = 6
  private static let size = 4
  private static let perRow = 5

  static func rows(_ address: String) -> [[Group]] {
    let characters = Array(address)
    guard characters.count > prefix else { return [[Group(text: address, emphasised: false)]] }
    var texts = [String(characters[0..<prefix])]
    var start = prefix
    while start < characters.count {
      let end = min(start + size, characters.count)
      texts.append(String(characters[start..<end]))
      start = end
    }
    let groups = texts.enumerated().map { Group(text: $1, emphasised: $0 == 0 || $0 == texts.count - 1) }
    return stride(from: 0, to: groups.count, by: perRow).map { Array(groups[$0..<min($0 + perRow, groups.count)]) }
  }
}
