import Foundation

/// Recovery words as BIP-39 word indices packed as big-endian u16, the only form in which they
/// cross into the Rust core. A word is a number here until a view needs to draw it.
enum SeedWords {
  static let listSize = 2048
  static let validCounts = [12, 24]

  struct IndexOutOfRange: Error {}
  struct OddLength: Error {}

  static func pack(_ indices: [Int]) throws -> Data {
    var bytes = [UInt8](repeating: 0, count: indices.count * 2)
    for (position, index) in indices.enumerated() {
      guard index >= 0 && index < listSize else { throw IndexOutOfRange() }
      bytes[position * 2] = UInt8(index >> 8)
      bytes[position * 2 + 1] = UInt8(index & 0xff)
    }
    defer { wipe(&bytes) }
    return Data(bytes)
  }

  private static let guardianWords = 12
  private static let space = UInt8(ascii: " ")

  /// The core's words, UTF-8 separated by single spaces, as indices into `lookup`. Nil for anything that is not 12
  /// words from the list. Each word passes through a short-lived string, which cannot be wiped.
  static func fromText(_ text: Data, lookup: WordLookup) -> [Int]? {
    var indices: [Int] = []
    for word in text.split(separator: space, omittingEmptySubsequences: false) {
      guard !word.isEmpty, let index = lookup.indexOf(String(decoding: word, as: UTF8.self)) else { return nil }
      indices.append(index)
    }
    return indices.count == guardianWords ? indices : nil
  }

  static func unpack(_ data: Data) throws -> [Int] {
    guard data.count % 2 == 0 else { throw OddLength() }
    let bytes = [UInt8](data)
    return (0..<(bytes.count / 2)).map { Int(bytes[$0 * 2]) << 8 | Int(bytes[$0 * 2 + 1]) }
  }
}

/// Prefix completion over the BIP-39 English list, which the core shares with the views.
struct WordLookup {
  private let words: [String]

  init(words: [String]) { self.words = words }

  /// The prefix is raw lowercase letters from the on-screen keys, never a String.
  func suggestions(prefix: [UInt8], limit: Int = 8) -> [Int] {
    if prefix.isEmpty { return [] }
    let wanted = prefix.map { $0 >= 65 && $0 <= 90 ? $0 + 32 : $0 }
    var found: [Int] = []
    for index in words.indices where words[index].utf8.starts(with: wanted) {
      found.append(index)
      if found.count == limit { break }
    }
    return found
  }

  func indexOf(_ word: String) -> Int? {
    let wanted = word.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    return words.firstIndex(of: wanted)
  }

  func word(_ index: Int) -> String { words[index] }
}

enum PhraseParse: Equatable {
  case parsed([Int])
  /// 15, 18 or 21 words: a real phrase length that Vigil does not take.
  case unsupportedLength
  case notAPhrase
}

/// Reads a pasted phrase. Anything that is not words from the list is refused unseen.
enum PhraseParser {
  private static let otherLengths: Set<Int> = [15, 18, 21]

  static func parse(_ text: String, lookup: WordLookup) -> PhraseParse {
    let tokens = text.split(whereSeparator: { $0.isWhitespace }).map(String.init)
    var indices: [Int] = []
    for token in tokens {
      guard let index = lookup.indexOf(token) else { return .notAPhrase }
      indices.append(index)
    }
    if SeedWords.validCounts.contains(indices.count) { return .parsed(indices) }
    if otherLengths.contains(indices.count) { return .unsupportedLength }
    return .notAPhrase
  }
}

/// Three positions to prove the paper copy, in ascending order, and nine words to choose from.
struct WordCheck: Equatable {
  let positions: [Int]
  let candidates: [Int]
}

enum WordCheckFactory {
  static let positionCount = 3
  static let candidateCount = 9

  /// Fresh randomness on every attempt, so a retry never shows the same question.
  static func create<G: RandomNumberGenerator>(phrase: [Int], using random: inout G) -> WordCheck {
    let positions = Array(Array(phrase.indices).shuffled(using: &random).prefix(positionCount)).sorted()
    var candidates: [Int] = []
    for position in positions where !candidates.contains(phrase[position]) {
      candidates.append(phrase[position])
    }
    var seen = Set(candidates)
    var others: [Int] = []
    for word in phrase where !seen.contains(word) {
      seen.insert(word)
      others.append(word)
    }
    for word in others.shuffled(using: &random) {
      if candidates.count == candidateCount { break }
      candidates.append(word)
    }
    // A phrase with many repeated words can run short; the list tops it up.
    while candidates.count < candidateCount {
      let extra = Int.random(in: 0..<SeedWords.listSize, using: &random)
      if !candidates.contains(extra) { candidates.append(extra) }
    }
    return WordCheck(positions: positions, candidates: candidates.shuffled(using: &random))
  }
}
