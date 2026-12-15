import XCTest

@testable import VigilSigner

/// Deterministic generator so the seeded cases match run to run.
struct SeededGenerator: RandomNumberGenerator {
  private var state: UInt64
  init(seed: UInt64) { state = seed &+ 0x9E37_79B9_7F4A_7C15 }

  mutating func next() -> UInt64 {
    state = state &+ 0x9E37_79B9_7F4A_7C15
    var z = state
    z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
    z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
    return z ^ (z >> 31)
  }
}

final class SeedWordsTests: XCTestCase {
  // Not the real BIP-39 list: 2,048 stand-ins with the same prefix structure the lookup needs.
  private lazy var list: [String] = {
    var words = (0..<SeedWords.listSize).map { "w" + String(format: "%04d", $0) }
    words[0] = "abandon"
    words[1] = "ability"
    words[2] = "able"
    return words
  }()
  private var lookup: WordLookup { WordLookup(words: list) }

  func testTheCoresTwelveGuardianWordsReadAsIndices() {
    let text = Data((Array(repeating: "abandon", count: 11) + ["able"]).joined(separator: " ").utf8)
    XCTAssertEqual(SeedWords.fromText(text, lookup: lookup), Array(repeating: 0, count: 11) + [2])
  }

  func testAnythingButTwelveListedWordsSeparatedByOneSpaceReadsAsNothing() {
    func text(_ words: [String], separator: String = " ") -> Data { Data(words.joined(separator: separator).utf8) }
    XCTAssertNil(SeedWords.fromText(text(Array(repeating: "abandon", count: 11)), lookup: lookup))
    XCTAssertNil(SeedWords.fromText(text(Array(repeating: "abandon", count: 11) + ["nope"]), lookup: lookup))
    XCTAssertNil(SeedWords.fromText(text(Array(repeating: "abandon", count: 12), separator: "  "), lookup: lookup))
    XCTAssertNil(SeedWords.fromText(Data(), lookup: lookup))
  }

  func testIndicesPackAsBigEndianU16AndUnpackUnchanged() throws {
    let indices = [0, 1, 255, 256, 2047]
    let packed = try SeedWords.pack(indices)
    XCTAssertEqual([UInt8](packed), [0, 0, 0, 1, 0, 255, 1, 0, 7, 255])
    XCTAssertEqual(try SeedWords.unpack(packed), indices)
  }

  func testAnIndexOutsideTheListCannotBePacked() {
    XCTAssertThrowsError(try SeedWords.pack([2048]))
    XCTAssertThrowsError(try SeedWords.pack([-1]))
  }

  func testAutocompleteMatchesByPrefixAndCapsTheList() {
    XCTAssertEqual(lookup.suggestions(prefix: Array("ab".utf8)), [0, 1, 2])
    XCTAssertEqual(lookup.suggestions(prefix: Array("abi".utf8)), [1])
    XCTAssertEqual(lookup.suggestions(prefix: []), [])
    XCTAssertEqual(lookup.suggestions(prefix: Array("w00".utf8), limit: 3).count, 3)
  }

  func testAPastedPhraseOfTwelveWordsIsParsed() {
    let text = " abandon  ability\nable " + String(repeating: "abandon ", count: 9)
    guard case let .parsed(indices) = PhraseParser.parse(text, lookup: lookup) else {
      return XCTFail("not parsed")
    }
    XCTAssertEqual(indices.count, 12)
    XCTAssertEqual(Array(indices.prefix(4)), [0, 1, 2, 0])
  }

  func testOtherRealLengthsAreNamedAnythingElseIsNotAPhrase() {
    XCTAssertEqual(PhraseParser.parse(String(repeating: "abandon ", count: 15), lookup: lookup), .unsupportedLength)
    XCTAssertEqual(PhraseParser.parse(String(repeating: "abandon ", count: 11), lookup: lookup), .notAPhrase)
    XCTAssertEqual(PhraseParser.parse("hello world", lookup: lookup), .notAPhrase)
    XCTAssertEqual(PhraseParser.parse("", lookup: lookup), .notAPhrase)
    XCTAssertEqual(PhraseParser.parse(String(repeating: "abandon ", count: 11) + "zzz", lookup: lookup), .notAPhrase)
  }

  func testTheThreeWordCheckAsksForAscendingDistinctPositionsAmongNineCandidates() {
    let phrase = (0..<12).map { $0 * 10 }
    for seed in 0..<50 {
      var generator = SeededGenerator(seed: UInt64(seed))
      let check = WordCheckFactory.create(phrase: phrase, using: &generator)
      XCTAssertEqual(check.positions.count, 3)
      XCTAssertEqual(check.positions, check.positions.sorted())
      XCTAssertEqual(Set(check.positions).count, 3)
      XCTAssertEqual(check.candidates.count, 9)
      XCTAssertEqual(Set(check.candidates).count, 9)
      for position in check.positions { XCTAssertTrue(check.candidates.contains(phrase[position])) }
    }
  }

  func testAPhraseWithRepeatedWordsStillYieldsNineDistinctCandidates() {
    var generator = SeededGenerator(seed: 1)
    let check = WordCheckFactory.create(phrase: Array(repeating: 5, count: 12), using: &generator)
    XCTAssertEqual(Set(check.candidates).count, 9)
    XCTAssertTrue(check.candidates.contains(5))
  }

  func testPositionsChangeBetweenAttempts() {
    let phrase = Array(0..<12)
    let seen = Set((0..<20).map { seed -> [Int] in
      var generator = SeededGenerator(seed: UInt64(seed))
      return WordCheckFactory.create(phrase: phrase, using: &generator).positions
    })
    XCTAssertGreaterThan(seen.count, 1)
  }
}
