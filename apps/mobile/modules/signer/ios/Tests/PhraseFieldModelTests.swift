import UIKit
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

  /// The field with its model, and keys sent with no SwiftUI update in between.
  private func typing(_ model: PhraseFieldModel) -> (String) -> Void {
    let coordinator = PhraseEntryField.Coordinator(model: model)
    let field = UITextField()
    PhraseEntryField.connect(model, to: field)
    return { key in
      field.text = (field.text ?? "") + key
      coordinator.changed(field)
    }
  }

  func testKeysFasterThanTheScreenDoNotRepeatAWord() {
    let model = model()
    let press = typing(model)
    for key in (0..<12).map(word).joined(separator: " ") + " " { press(String(key)) }
    XCTAssertEqual(model.entry.chipCount, 12)
    XCTAssertEqual(model.takeWords(), Array(0..<12))
  }

  func testReturnThenAKeyBeforeTheScreenUpdatesStartsANewWord() {
    let model = model()
    let press = typing(model)
    press(word(0))
    model.commit()
    press("a")
    XCTAssertEqual(model.entry.chipText(0), word(0))
    XCTAssertEqual(model.fieldText, "a")
  }

  func testBackspaceThenAKeyBeforeTheScreenUpdatesKeepsTheWord() {
    let model = model()
    let press = typing(model)
    press(word(0) + " ")
    model.pullBack()
    press("a")
    XCTAssertEqual(model.fieldText, word(0) + "a")
  }

  func testTappingAWordThenAKeyBeforeTheScreenUpdatesKeepsTheWord() {
    let model = model()
    let press = typing(model)
    press(word(0) + " ")
    model.edit(0)
    press("a")
    XCTAssertEqual(model.fieldText, word(0) + "a")
  }

  func testASuggestionThenAKeyBeforeTheScreenUpdatesStartsANewWord() {
    let model = model()
    let press = typing(model)
    press("wa")
    model.choose(0)
    press("b")
    XCTAssertEqual(model.entry.chipText(0), word(0))
    XCTAssertEqual(model.fieldText, "b")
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
