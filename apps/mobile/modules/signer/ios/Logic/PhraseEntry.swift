import Foundation

/// The recovery phrase typed on the import page: committed words shown as chips, and one entry
/// that sits among them like a tag input. A space, return or a tapped suggestion commits the
/// entry; backspace on an empty entry takes the previous chip back for editing. Words are kept as
/// bytes so they can be overwritten; nothing here leaves the device or reaches script.
final class PhraseEntry {
  enum Paste: Equatable { case filled, unsupportedLength, notAPhrase }

  static let maxWords = 24
  static let maxWord = 16
  static let limit = 3

  private let lookup: WordLookup
  private var words: [[UInt8]] = []
  private var typed: [UInt8] = []

  /// Where the entry sits among the chips; the end unless a chip is being edited.
  private(set) var insertAt = 0

  init(lookup: WordLookup) { self.lookup = lookup }

  var chipCount: Int { words.count }
  var draft: String { String(decoding: typed, as: UTF8.self) }

  func chipText(_ position: Int) -> String { String(decoding: words[position], as: UTF8.self) }
  func isValid(_ position: Int) -> Bool { lookup.indexOf(chipText(position)) != nil }
  var hasUnknownWord: Bool { words.indices.contains { !isValid($0) } }

  private var draftIsWord: Bool { !typed.isEmpty && lookup.indexOf(draft) != nil }
  private var total: Int { words.count + (typed.isEmpty ? 0 : 1) }

  /// Words from the list, counting the entry while it is one.
  var filled: Int { words.indices.filter { isValid($0) }.count + (draftIsWord ? 1 : 0) }

  /// 12, or 24 once a thirteenth word is in.
  var size: Int { total > SeedWords.validCounts[0] ? SeedWords.validCounts[1] : SeedWords.validCounts[0] }

  var complete: Bool { total == size && filled == size }

  /// Up to `limit` completions of the entry, none when it is already the one word it could be.
  func suggestions() -> [Int] {
    let found = lookup.suggestions(prefix: typed, limit: Self.limit)
    if found.count == 1, lookup.word(found[0]) == draft { return [] }
    return found
  }

  /// Takes the whole text of the field; returns what the field should hold from now on.
  @discardableResult
  func onText(_ text: String) -> String {
    var at = insertAt
    var committed = false
    var current: [UInt8] = []
    for scalar in text.unicodeScalars {
      if CharacterSet.whitespacesAndNewlines.contains(scalar) {
        if !current.isEmpty && words.count < Self.maxWords {
          words.insert(current, at: at)
          at += 1
          committed = true
        }
        current = []
      } else if scalar.isASCII, let letter = Self.lowercaseLetter(UInt8(scalar.value)), current.count < Self.maxWord {
        current.append(letter)
      }
    }
    wipe(&typed)
    typed = words.count >= Self.maxWords ? [] : current
    // After committing, the entry goes back to the end of the phrase.
    if committed { insertAt = words.count }
    return draft
  }

  /// Commits the entry as a chip; false when it is empty or the phrase is full.
  @discardableResult
  func commit() -> Bool {
    guard !typed.isEmpty, words.count < Self.maxWords else { return false }
    words.insert(typed, at: insertAt)
    typed = []
    insertAt = words.count
    return true
  }

  /// Puts a suggested word in the entry and commits it.
  func accept(_ index: Int) {
    wipe(&typed)
    typed = Array(lookup.word(index).utf8)
    commit()
  }

  /// Backspace in an empty entry: the chip before it becomes the entry.
  @discardableResult
  func pullBack() -> Bool {
    guard typed.isEmpty, insertAt > 0 else { return false }
    insertAt -= 1
    typed = words.remove(at: insertAt)
    return true
  }

  /// Tapping a chip: its word moves to the entry, which sits where the chip was.
  func edit(_ position: Int) {
    var target = position
    let at = insertAt
    if commit(), at <= target { target += 1 }
    wipe(&typed)
    typed = words.remove(at: target)
    insertAt = target
  }

  /// Replaces everything with the words of `text`, split on any whitespace.
  func paste(_ text: String) -> Paste {
    let tokens = text.split(whereSeparator: { $0.isWhitespace })
    if tokens.isEmpty || tokens.count > Self.maxWords || tokens.contains(where: { $0.utf8.count > Self.maxWord }) {
      return .notAPhrase
    }
    wipeAll()
    words = tokens.map { Array($0.lowercased().utf8) }
    insertAt = words.count
    return SeedWords.validCounts.contains(tokens.count) ? .filled : .unsupportedLength
  }

  /// The word indices in order, or nil while the phrase is not complete. The caller wipes them.
  func indices() -> [Int]? {
    guard complete else { return nil }
    var ordered = words.map { String(decoding: $0, as: UTF8.self) }
    if !typed.isEmpty { ordered.insert(draft, at: insertAt) }
    var found: [Int] = []
    for word in ordered {
      guard let index = lookup.indexOf(word) else { return nil }
      found.append(index)
    }
    return found
  }

  func wipeAll() {
    for position in words.indices { wipe(&words[position]) }
    words = []
    wipe(&typed)
    typed = []
    insertAt = 0
  }

  private static func lowercaseLetter(_ byte: UInt8) -> UInt8? {
    switch byte {
    case 97...122: return byte
    case 65...90: return byte + 32
    default: return nil
    }
  }
}
