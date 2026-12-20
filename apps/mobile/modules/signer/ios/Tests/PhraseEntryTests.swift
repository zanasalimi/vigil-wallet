import XCTest

@testable import VigilSigner

final class PhraseEntryTests: XCTestCase {
  // Stand-ins with the structure the entry needs; the real list is bundled natively.
  private static func spell(_ number: Int) -> String {
    let letters = Array("abcdefghijklmnopqrstuvwxyz")
    var rest = number
    var text: [Character] = []
    for _ in 0..<4 {
      text.insert(letters[rest % 26], at: 0)
      rest /= 26
    }
    return "w" + String(text)
  }

  private let list: [String] = {
    var words = (0..<SeedWords.listSize).map { spell($0) }
    words[0] = "abandon"
    words[1] = "ability"
    words[2] = "able"
    words[3] = "bar"
    words[4] = "barely"
    return words
  }()

  private func entry() -> PhraseEntry { PhraseEntry(lookup: WordLookup(words: list)) }

  private func words(_ entry: PhraseEntry) -> [String] { (0..<entry.chipCount).map { entry.chipText($0) } }

  private func fill(_ entry: PhraseEntry, _ count: Int) {
    for number in 0..<count { entry.onText(Self.spell(number + 10) + " ") }
  }

  func testASpaceCommitsTheWordAsAChip() {
    let entry = entry()
    XCTAssertEqual(entry.onText("able "), "")
    XCTAssertEqual(words(entry), ["able"])
    XCTAssertEqual(entry.draft, "")
  }

  func testTextAfterTheSpaceStaysInTheEntry() {
    let entry = entry()
    XCTAssertEqual(entry.onText("able ab"), "ab")
    XCTAssertEqual(words(entry), ["able"])
  }

  func testSeveralWordsInOneGoBecomeSeveralChips() {
    let entry = entry()
    entry.onText("abandon  ability\n able\tbar")
    XCTAssertEqual(words(entry), ["abandon", "ability", "able"])
    XCTAssertEqual(entry.draft, "bar")
  }

  func testEmptyCommitsDoNothing() {
    let entry = entry()
    XCTAssertEqual(entry.onText("   "), "")
    XCTAssertFalse(entry.commit())
    XCTAssertEqual(entry.chipCount, 0)
  }

  func testReturnCommitsWhatIsTyped() {
    let entry = entry()
    entry.onText("able")
    XCTAssertTrue(entry.commit())
    XCTAssertEqual(words(entry), ["able"])
  }

  func testLettersAreLowercasedAndAnythingElseIsDropped() {
    XCTAssertEqual(entry().onText("A1b-Le"), "able")
  }

  func testAWordLongerThanAnyInTheListIsCut() {
    XCTAssertEqual(entry().onText(String(repeating: "a", count: 40)).count, PhraseEntry.maxWord)
  }

  func testBackspaceInAnEmptyEntryPullsTheLastChipBack() {
    let entry = entry()
    entry.onText("abandon able ")
    XCTAssertTrue(entry.pullBack())
    XCTAssertEqual(words(entry), ["abandon"])
    XCTAssertEqual(entry.draft, "able")
  }

  func testBackspaceWithNothingToPullBackDoesNothing() {
    XCTAssertFalse(entry().pullBack())
  }

  func testAnEditedWordGoesBackWhereItWas() {
    let entry = entry()
    entry.onText("abandon ability able ")
    entry.edit(1)
    XCTAssertEqual(words(entry), ["abandon", "able"])
    XCTAssertEqual(entry.draft, "ability")
    XCTAssertEqual(entry.insertAt, 1)
    entry.onText("bar ")
    XCTAssertEqual(words(entry), ["abandon", "bar", "able"])
    XCTAssertEqual(entry.insertAt, 3)
  }

  func testEditingAChipKeepsAWordThatWasHalfTyped() {
    let entry = entry()
    entry.onText("abandon able ab")
    entry.edit(0)
    XCTAssertEqual(words(entry), ["able", "ab"])
    XCTAssertEqual(entry.draft, "abandon")
  }

  func testASuggestionReplacesTheEntryWithItsWordAndCommitsIt() {
    let entry = entry()
    entry.onText("ab")
    entry.accept(2)
    XCTAssertEqual(words(entry), ["able"])
    XCTAssertEqual(entry.draft, "")
  }

  func testSuggestionsAreAtMostThreeWithTheTypedPrefix() {
    let entry = entry()
    entry.onText("ab")
    XCTAssertEqual(entry.suggestions(), [0, 1, 2])
    entry.onText("waaa")
    XCTAssertEqual(entry.suggestions().count, 3)
  }

  func testACompleteWordThatIsAloneGetsNoSuggestion() {
    let entry = entry()
    entry.onText("able")
    XCTAssertTrue(entry.suggestions().isEmpty)
  }

  func testACompleteWordThatOthersExtendStillOffersThem() {
    let entry = entry()
    entry.onText("bar")
    XCTAssertEqual(entry.suggestions(), [3, 4])
  }

  func testAWordOutsideTheListIsAChipInError() {
    let entry = entry()
    entry.onText("able nope ")
    XCTAssertTrue(entry.isValid(0))
    XCTAssertFalse(entry.isValid(1))
    XCTAssertTrue(entry.hasUnknownWord)
  }

  func testTheEntryCountsAsAWordOnlyWhileItIsOneFromTheList() {
    let entry = entry()
    entry.onText("able")
    XCTAssertEqual(entry.filled, 1)
    entry.onText("abl")
    XCTAssertEqual(entry.filled, 0)
    XCTAssertFalse(entry.hasUnknownWord)
  }

  func testTwelveListedWordsAreACompletePhraseInOrder() {
    let entry = entry()
    entry.onText((0..<12).map { list[$0] }.joined(separator: " "))
    XCTAssertEqual(entry.size, 12)
    XCTAssertTrue(entry.complete)
    XCTAssertEqual(entry.indices(), Array(0..<12))
  }

  func testAWordOutsideTheListMakesItIncomplete() {
    let entry = entry()
    entry.onText((0..<11).map { list[$0] }.joined(separator: " ") + " nope ")
    XCTAssertFalse(entry.complete)
    XCTAssertNil(entry.indices())
  }

  func testAThirteenthWordMakesItATwentyFourWordPhrase() {
    let entry = entry()
    fill(entry, 12)
    XCTAssertEqual(entry.size, 12)
    entry.onText("able ")
    XCTAssertEqual(entry.size, 24)
    XCTAssertFalse(entry.complete)
  }

  func testWordsPastTwentyFourAreRefused() {
    let entry = entry()
    fill(entry, 30)
    XCTAssertEqual(entry.chipCount, 24)
    XCTAssertEqual(entry.draft, "")
  }

  func testPasteReplacesEverythingSplitOnAnyWhitespace() {
    let entry = entry()
    entry.onText("bar ")
    let outcome = entry.paste((0..<12).map { list[$0] }.joined(separator: "\n "))
    XCTAssertEqual(outcome, .filled)
    XCTAssertEqual(entry.chipCount, 12)
    XCTAssertTrue(entry.complete)
  }

  func testPasteOfAnOddLengthFillsTheChipsAndSaysTheLengthIsNotTaken() {
    let entry = entry()
    XCTAssertEqual(entry.paste((0..<15).map { list[$0] }.joined(separator: " ")), .unsupportedLength)
    XCTAssertEqual(entry.chipCount, 15)
  }

  func testPasteKeepsUnknownWordsAsChipsInError() {
    let entry = entry()
    entry.paste((0..<11).map { list[$0] }.joined(separator: " ") + " nope")
    XCTAssertTrue(entry.hasUnknownWord)
    XCTAssertFalse(entry.complete)
  }

  func testEmptyOrOversizedPasteChangesNothing() {
    let entry = entry()
    entry.onText("able ")
    XCTAssertEqual(entry.paste("  \n "), .notAPhrase)
    XCTAssertEqual(entry.paste(Array(repeating: "able", count: 25).joined(separator: " ")), .notAPhrase)
    XCTAssertEqual(words(entry), ["able"])
  }

  func testWipeForgetsEveryWordAndTheEntry() {
    let entry = entry()
    entry.onText("able abandon ab")
    entry.wipeAll()
    XCTAssertEqual(entry.chipCount, 0)
    XCTAssertEqual(entry.draft, "")
    XCTAssertEqual(entry.size, 12)
    XCTAssertEqual(entry.insertAt, 0)
  }
}
