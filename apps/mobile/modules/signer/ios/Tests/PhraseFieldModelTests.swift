import XCTest

@testable import VigilSigner

@MainActor
final class PhraseFieldModelTests: XCTestCase {
  // Letters only, as the entry keeps nothing else; every stand-in is unique.
  private func word(_ index: Int) -> String {
    let letters = Array("abcdefghijklmnopqrstuvwxyz")
    return "w" + String([index / 17576 % 26, index / 676 % 26, index / 26 % 26, index % 26].map { letters[$0] })
  }

  private func model() -> PhraseFieldModel {
    PhraseFieldModel(lookup: WordLookup(words: (0..<SeedWords.listSize).map(word)))
  }

  private func fillTwelve(_ model: PhraseFieldModel) {
    model.typed((0..<12).map(word).joined(separator: " ") + " ")
  }

  func testWordsAreOnlyHandedOverOnceThePhraseIsComplete() {
    let model = model()
    XCTAssertNil(model.takeWords())
    fillTwelve(model)
    XCTAssertEqual(model.takeWords(), Array(0..<12))
  }

  func testAMaskedFieldDrawsNoWordButStillHandsThePhraseOver() {
    let model = model()
    XCTAssertEqual(model.shown("abandon"), "abandon")
    model.mask()
    fillTwelve(model)
    XCTAssertFalse(model.shown(model.entry.chipText(0)).contains("w"))
    XCTAssertEqual(model.takeWords(), Array(0..<12))
  }

  func testTypingOnPastAFullTwelveStartsTwentyFour() {
    let model = model()
    fillTwelve(model)
    model.typed(word(12) + " ")
    XCTAssertEqual(model.entry.size, 24)
    XCTAssertNil(model.takeWords())
  }

  func testTheFieldIsEmptiedWhenASpaceCommitsAWord() {
    let model = model()
    model.typed(word(0) + " " + "ab")
    XCTAssertEqual(model.fieldText, "ab")
    model.typed("")
    model.typed(word(1) + " ")
    XCTAssertEqual(model.fieldText, "")
  }

  func testAWordOutsideTheListShowsTheSpellingMessage() {
    let model = model()
    model.typed("nope ")
    XCTAssertEqual(model.message, Copy.phraseBadWord)
  }

  func testWipingClearsTheWordsAndGoesBackToTwelve() {
    let model = model()
    fillTwelve(model)
    model.typed(word(12) + " ab")
    model.wipeWords()
    XCTAssertEqual(model.entry.chipCount, 0)
    XCTAssertEqual(model.entry.size, 12)
    XCTAssertEqual(model.fieldText, "")
  }

  func testAChecksumErrorSaysSoWithoutNamingAWord() {
    let model = model()
    model.showChecksumError()
    XCTAssertEqual(model.message, Copy.badChecksum)
  }
}
