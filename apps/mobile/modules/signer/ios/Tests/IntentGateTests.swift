import XCTest

@testable import VigilSigner

final class IntentGateTests: XCTestCase {
  private let chips = [
    IntentChip(id: "a", label: "Let Uniswap use 100 USDC"),
    IntentChip(id: "b", label: "Claim an airdrop"),
    IntentChip(id: "not_sure", label: "Not sure"),
  ]

  func testNothingIsSignableBeforeAPick() {
    let gate = IntentGate(chips: chips)
    XCTAssertFalse(gate.signable)
    XCTAssertNil(gate.clearedChipId)
  }

  func testAPickAloneClearsNothingUntilTheCoreHasComparedIt() {
    let gate = IntentGate(chips: chips)
    XCTAssertTrue(gate.pick("a"))
    XCTAssertFalse(gate.signable)
  }

  func testAPickTheCoreDidNotOfferIsIgnored() {
    let gate = IntentGate(chips: chips)
    XCTAssertFalse(gate.pick("made-up"))
    XCTAssertFalse(gate.signable)
  }

  func testAClearedPickMakesTheSheetSignableAndCannotBeSwapped() {
    let gate = IntentGate(chips: chips)
    _ = gate.pick("a")
    gate.compared(blocked: false)
    XCTAssertTrue(gate.signable)
    XCTAssertFalse(gate.pick("b"))
    XCTAssertEqual(gate.clearedChipId, "a")
  }

  func testABlockedPickAsksAgainAndSignsNothing() {
    let gate = IntentGate(chips: chips)
    _ = gate.pick("b")
    gate.compared(blocked: true)
    XCTAssertFalse(gate.signable)
    XCTAssertTrue(gate.pick("a"))
    gate.compared(blocked: false)
    XCTAssertEqual(gate.clearedChipId, "a")
  }

  func testAFailedComparisonLeavesTheUserAskedAndNothingCleared() {
    let gate = IntentGate(chips: chips)
    _ = gate.pick("a")
    gate.compareFailed()
    XCTAssertFalse(gate.signable)
    XCTAssertTrue(gate.pick("a"))
  }

  func testAResultWithNoPickPendingClearsNothing() {
    let gate = IntentGate(chips: chips)
    gate.compared(blocked: false)
    XCTAssertFalse(gate.signable)
  }
}

final class SheetControllerIntentTests: XCTestCase {
  func testNoControlExistsWhileTheQuestionIsUnanswered() {
    for outcome in [OutcomeKind.safe, .caution, .guarded] {
      let sheet = SheetController(outcome: outcome, reverted: false, twoStepInsteadOfHold: false, intentPending: true)
      XCTAssertEqual(sheet.step, .intent)
      XCTAssertFalse(sheet.holdCompleted())
      XCTAssertFalse(sheet.tap())
      sheet.armFromAction()
      sheet.signAnyway()
      XCTAssertEqual(sheet.step, .intent)
    }
  }

  func testABlockedOutcomeStaysBlockedWhateverTheQuestionSays() {
    let sheet = SheetController(outcome: .blocked, reverted: false, twoStepInsteadOfHold: false, intentPending: true)
    XCTAssertEqual(sheet.step, .blocked)
  }
}
