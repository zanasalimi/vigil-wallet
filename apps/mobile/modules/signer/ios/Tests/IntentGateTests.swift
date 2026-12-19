import XCTest

@testable import VigilSigner

final class IntentGateTests: XCTestCase {
  private let chips = IntentFixtures.options.chips

  func testNothingIsSignableBeforeAPick() {
    let gate = IntentGate(chips: chips)
    XCTAssertFalse(gate.signable)
    XCTAssertNil(gate.clearedChipId)
  }

  func testAPickAloneClearsNothingUntilTheCoreHasComparedIt() {
    let gate = IntentGate(chips: chips)
    XCTAssertTrue(gate.pick("derived"))
    XCTAssertFalse(gate.signable)
  }

  func testAPickTheCoreDidNotOfferIsIgnored() {
    let gate = IntentGate(chips: chips)
    XCTAssertFalse(gate.pick("made-up"))
    XCTAssertFalse(gate.signable)
  }

  func testAClearedPickMakesTheSheetSignableAndCannotBeSwapped() {
    let gate = IntentGate(chips: chips)
    _ = gate.pick("derived")
    gate.compared(blocked: false)
    XCTAssertTrue(gate.signable)
    XCTAssertFalse(gate.pick("airdrop"))
    XCTAssertEqual(gate.clearedChipId, "derived")
  }

  func testABlockedPickAsksAgainAndSignsNothing() {
    let gate = IntentGate(chips: chips)
    _ = gate.pick("airdrop")
    gate.compared(blocked: true)
    XCTAssertFalse(gate.signable)
    XCTAssertTrue(gate.pick("derived"))
    gate.compared(blocked: false)
    XCTAssertEqual(gate.clearedChipId, "derived")
  }

  func testAFailedComparisonLeavesTheUserAskedAndNothingCleared() {
    let gate = IntentGate(chips: chips)
    _ = gate.pick("derived")
    gate.compareFailed()
    XCTAssertFalse(gate.signable)
    XCTAssertTrue(gate.pick("derived"))
  }

  func testADecoyNeverClearsTheSheetEvenIfTheCoreDidNotBlockIt() {
    let gate = IntentGate(chips: chips)
    _ = gate.pick("airdrop")
    gate.compared(blocked: false)
    XCTAssertFalse(gate.signable)
    XCTAssertTrue(gate.pick("derived"))
    gate.compared(blocked: false)
    XCTAssertTrue(gate.signable)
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
