import XCTest

@testable import VigilSigner

final class IntentAnswerTests: XCTestCase {
  private let options = IntentFixtures.options

  private func answer(_ chip: IntentChip, _ result: ChoiceResult) -> IntentAnswer {
    IntentAnswer.of(options, chip: chip, result: result)
  }

  func testTheDerivedPickIsANeutralLineWithTheUsersOwnWordsNeverAMatch() {
    let said = answer(IntentFixtures.derived, IntentFixtures.result(status: .acknowledged))
    XCTAssertEqual(said, .said(label: "Let Uniswap use 100 USDC", clear: true))
    XCTAssertEqual(said.note, AnswerNote(tone: .neutral, text: "You said: Let Uniswap use 100 USDC"))
    XCTAssertEqual(said.status(fallback: "x"), Copy.statusIntentChecked)
    XCTAssertEqual(said.row, .passed)
  }

  func testADerivedPickTheCoreStillCautionsAboutKeepsTheCoresStatus() {
    let said = answer(
      IntentFixtures.derived, IntentFixtures.result(status: .acknowledged, outcome: .caution, holdRequired: true))
    XCTAssertEqual(said, .said(label: "Let Uniswap use 100 USDC", clear: false))
    XCTAssertEqual(said.status(fallback: "core status"), "core status")
  }

  func testADerivedPickTheCoreCouldNotCompareIsNotCalledChecked() {
    for status in [IntentComparison.notCompared, .matched, .mismatch, .unsure] {
      XCTAssertEqual(
        answer(IntentFixtures.derived, IntentFixtures.result(status: status)),
        .said(label: "Let Uniswap use 100 USDC", clear: false))
    }
    XCTAssertEqual(
      answer(IntentFixtures.derived, IntentFixtures.result(status: nil)),
      .said(label: "Let Uniswap use 100 USDC", clear: false))
  }

  private let messageOptions = IntentOptions(
    chips: [
      IntentChip(id: "derived", label: "Something else: sign a message", kind: .derived),
      IntentChip(id: "decoy_send", label: "Send money to someone", kind: .decoy),
      IntentFixtures.notSure,
    ],
    does: "It signs a message.", row: "Sign a message")

  func testTheSendMoneyDecoyOnAMessageIsRefusedWithTheCoresSentence() {
    let wrong = IntentAnswer.of(messageOptions, chip: messageOptions.chips[1], result: IntentFixtures.result())
    XCTAssertEqual(
      wrong.note,
      AnswerNote(tone: .danger, text: "That isn’t what this request does. It signs a message. Pick again, or reject it."))
    XCTAssertEqual(wrong.row, .open)
  }

  func testAPickTheCoreOnlyDescribedIsNeverCalledChecked() {
    let said = IntentAnswer.of(
      messageOptions, chip: messageOptions.chips[0], result: IntentFixtures.result(status: .described))
    XCTAssertEqual(said, .said(label: "Something else: sign a message", clear: true, compared: false))
    XCTAssertEqual(said.status(fallback: "x"), Copy.statusIntentDescribed)
    XCTAssertEqual(Copy.statusIntentDescribed, "Not compared with what it does. Hold to sign.")
    let cautioned = IntentAnswer.of(
      messageOptions, chip: messageOptions.chips[0],
      result: IntentFixtures.result(status: .described, outcome: .caution, holdRequired: true))
    XCTAssertEqual(cautioned.status(fallback: "core status"), "core status")
  }

  func testASomethingElsePickIsSaidInTheUsersOwnWordsAndTheRowIsTheCores() {
    let said = IntentAnswer.of(
      messageOptions, chip: messageOptions.chips[0], result: IntentFixtures.result(status: .acknowledged))
    XCTAssertEqual(said.note, AnswerNote(tone: .neutral, text: "You said: Something else: sign a message"))
  }

  func testADecoyIsRefusedWithTheRedLineWhateverTheCoreReturned() {
    for result in [IntentFixtures.result(status: .mismatch, outcome: .blocked, blocked: true), IntentFixtures.result()] {
      let wrong = answer(IntentFixtures.airdrop, result)
      XCTAssertEqual(wrong, .wrong(does: options.does))
      XCTAssertEqual(
        wrong.note,
        AnswerNote(
          tone: .danger,
          text: "That isn’t what this request does. It lets Uniswap spend up to 100 USDC. Pick again, or reject it."))
      XCTAssertEqual(wrong.status(fallback: "x"), Copy.statusIntentAgain)
      XCTAssertEqual(wrong.row, .open)
    }
  }

  func testNotSureIsAnAmberLineAnAmberRowAndTheOnlyIfYouStartedItStatus() {
    let unsure = answer(IntentFixtures.notSure, IntentFixtures.result(status: .unsure))
    XCTAssertEqual(unsure, .unsure(does: options.does))
    XCTAssertEqual(
      unsure.note,
      AnswerNote(tone: .warning, text: "If you didn’t start this, reject it. It lets Uniswap spend up to 100 USDC."))
    XCTAssertEqual(unsure.status(fallback: "x"), Copy.statusIntentUnsure)
    XCTAssertEqual(unsure.row, .unsure)
  }

  func testAPickTheCoreBlockedForItsOwnReasonsShowsTheCoresReasonsNotAWrongAnswerLine() {
    for chip in [IntentFixtures.derived, IntentFixtures.notSure] {
      let refused = answer(chip, IntentFixtures.result(status: .mismatch, outcome: .blocked, blocked: true))
      XCTAssertEqual(refused, .refused)
      XCTAssertNil(refused.note)
      XCTAssertEqual(refused.status(fallback: "core status"), "core status")
    }
  }

  func testTheMiddleRowIsWhatItDoesAndCarriesTheCoresShortRow() {
    XCTAssertEqual(
      IntentAnswer.doesCheck(options, state: .passed),
      SheetCheck(title: "What it does", mark: .pass, value: "Up to 100 USDC"))
    XCTAssertEqual(
      IntentAnswer.doesCheck(options, state: .open),
      SheetCheck(title: "What it does", mark: .pass, value: "Up to 100 USDC"))
    XCTAssertEqual(
      IntentAnswer.doesCheck(options, state: .unsure),
      SheetCheck(title: "What it does", mark: .warn, value: "You weren’t sure what it does"))
  }
}
