import XCTest

@testable import VigilSigner

final class PhraseFieldModelTests: XCTestCase {
  private func model(extending: Bool = true) -> WordPickerModel {
    let words = (0..<SeedWords.listSize).map { "w" + String(format: "%04d", $0) }
    let model = WordPickerModel(
      lookup: WordLookup(words: words), importPhrase: { _ in .badChecksum }, finish: { _ in })
    model.extendsPastTwelve = extending
    return model
  }

  private func fillTwelve(_ model: WordPickerModel) {
    (0..<12).forEach { model.choose($0) }
  }

  func testWordsAreOnlyHandedOverOnceEverySlotIsFilled() {
    let model = model()
    XCTAssertNil(model.takeWords())
    fillTwelve(model)
    XCTAssertEqual(model.takeWords(), Array(0..<12))
    XCTAssertEqual(model.filledCount, 12)
  }

  func testTypingOnPastAFullTwelveStartsTwentyFour() {
    let model = model()
    fillTwelve(model)
    model.type(UInt8(ascii: "w"))
    XCTAssertEqual(model.wordCount, 24)
    XCTAssertEqual(model.current, 12)
    XCTAssertNil(model.takeWords())
  }

  func testTheWindowPickerKeepsItsTwelveWithoutTheExtension() {
    let model = model(extending: false)
    fillTwelve(model)
    model.type(UInt8(ascii: "w"))
    XCTAssertEqual(model.wordCount, 12)
  }

  func testWipingClearsTheWordsAndGoesBackToTwelve() {
    let model = model()
    fillTwelve(model)
    model.type(UInt8(ascii: "w"))
    model.wipeWords()
    XCTAssertEqual(model.filledCount, 0)
    XCTAssertEqual(model.wordCount, 12)
    XCTAssertTrue(model.prefix.isEmpty)
  }

  func testAChecksumErrorSaysSoWithoutNamingAWord() {
    let model = model()
    model.showChecksumError()
    XCTAssertEqual(model.message, Copy.badChecksum)
  }
}
