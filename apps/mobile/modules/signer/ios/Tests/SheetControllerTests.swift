import XCTest

@testable import VigilSigner

final class SheetControllerTests: XCTestCase {
  private func controller(_ outcome: OutcomeKind, reverted: Bool = false, twoStep: Bool = false) -> SheetController {
    SheetController(outcome: outcome, reverted: reverted, twoStepInsteadOfHold: twoStep)
  }

  func testSafeIsATapAndThenPresence() {
    let sheet = controller(.safe)
    XCTAssertEqual(sheet.step, .control(.tap))
    XCTAssertFalse(sheet.holdCompleted(), "a hold cannot stand in for a tap")
    XCTAssertTrue(sheet.tap())
    XCTAssertEqual(sheet.step, .presence)
  }

  func testCautionIsAHoldAndATapDoesNothing() {
    let sheet = controller(.caution)
    XCTAssertEqual(sheet.step, .control(.hold))
    XCTAssertFalse(sheet.tap())
    XCTAssertEqual(sheet.step, .control(.hold))
    XCTAssertTrue(sheet.holdCompleted())
    XCTAssertEqual(sheet.step, .presence)
  }

  func testBlockedHasNoControlAndIgnoresEveryAction() {
    let sheet = controller(.blocked)
    XCTAssertEqual(sheet.step, .blocked)
    XCTAssertFalse(sheet.tap())
    XCTAssertFalse(sheet.holdCompleted())
    sheet.signAnyway()
    sheet.acknowledge(true)
    XCTAssertEqual(sheet.step, .blocked)
  }

  func testAPredictedRevertHidesTheControlUntilSignAnywayAndTheTick() {
    let sheet = controller(.caution, reverted: true)
    XCTAssertEqual(sheet.step, .revertGate)
    XCTAssertFalse(sheet.holdCompleted())
    sheet.signAnyway()
    XCTAssertEqual(sheet.step, .acknowledge(ticked: false))
    sheet.acknowledge(true)
    XCTAssertEqual(sheet.step, .control(.hold))
    XCTAssertTrue(sheet.holdCompleted())
  }

  func testACancelledPromptAfterARevertGoesBackToTheGate() {
    let sheet = controller(.caution, reverted: true)
    sheet.signAnyway()
    sheet.acknowledge(true)
    _ = sheet.holdCompleted()
    sheet.presenceCancelled()
    XCTAssertEqual(sheet.step, .revertGate)
  }

  func testScreenReaderUsersConfirmInTwoStepsInsteadOfHolding() {
    let sheet = controller(.caution, twoStep: true)
    XCTAssertEqual(sheet.step, .control(.twoStepSign))
    XCTAssertFalse(sheet.holdCompleted())
    XCTAssertFalse(sheet.tap())
    XCTAssertEqual(sheet.step, .control(.twoStepConfirm))
    XCTAssertTrue(sheet.tap())
  }

  func testASafeOutcomeStaysASingleTapForScreenReaders() {
    XCTAssertEqual(controller(.safe, twoStep: true).step, .control(.tap))
  }

  func testACancelledPromptResetsTheControlAndThreeInARowShowTheHelp() {
    let sheet = controller(.safe)
    for _ in 0..<2 {
      _ = sheet.tap()
      sheet.presenceCancelled()
      XCTAssertFalse(sheet.showsPresenceHelp)
    }
    _ = sheet.tap()
    sheet.presenceCancelled()
    XCTAssertTrue(sheet.showsPresenceHelp)
    XCTAssertEqual(sheet.step, .control(.tap))
  }

  func testAConfirmedPromptMovesToSigningAndClearsTheCount() {
    let sheet = controller(.safe)
    _ = sheet.tap()
    sheet.presenceCancelled()
    _ = sheet.tap()
    sheet.presenceConfirmed()
    XCTAssertEqual(sheet.step, .signing)
    XCTAssertEqual(sheet.cancelsInARow, 0)
  }

  func testPresenceResultsOutsideAPromptAreIgnored() {
    let sheet = controller(.safe)
    sheet.presenceConfirmed()
    sheet.presenceCancelled()
    XCTAssertEqual(sheet.step, .control(.tap))
    XCTAssertEqual(sheet.cancelsInARow, 0)
  }

  func testALongCautionSheetStaysInactiveUntilTheEndHasBeenReached() {
    let sheet = controller(.caution)
    sheet.contentOverflows(true)
    XCTAssertTrue(sheet.reviewPending)
    XCTAssertFalse(sheet.holdCompleted())
    sheet.scrolledToEnd()
    XCTAssertFalse(sheet.reviewPending)
    XCTAssertTrue(sheet.holdCompleted())
  }

  func testAShortCautionSheetAndASafeOneAreNeverHeldBack() {
    let short = controller(.caution)
    short.contentOverflows(false)
    XCTAssertFalse(short.reviewPending)
    let safe = controller(.safe)
    safe.contentOverflows(true)
    XCTAssertFalse(safe.reviewPending)
    XCTAssertTrue(safe.tap())
  }

  func testTheRevertGateWaitsForTheEndToo() {
    let sheet = controller(.caution, reverted: true)
    sheet.contentOverflows(true)
    sheet.signAnyway()
    XCTAssertEqual(sheet.step, .revertGate)
    sheet.scrolledToEnd()
    sheet.signAnyway()
    XCTAssertEqual(sheet.step, .acknowledge(ticked: false))
  }

  func testGuardedIsAHoldThatNeedsThePinAndNotPresenceAlone() {
    let sheet = controller(.guarded)
    XCTAssertEqual(sheet.step, .control(.hold))
    XCTAssertTrue(sheet.requiresPin)
    XCTAssertFalse(sheet.tap())
    XCTAssertTrue(sheet.holdCompleted())
    XCTAssertEqual(sheet.step, .presence)
  }

  func testOnlyGuardedNeedsThePinAndItHoldsForThreeSeconds() {
    XCTAssertFalse(controller(.safe).requiresPin)
    XCTAssertFalse(controller(.caution).requiresPin)
    XCTAssertEqual(OutcomeKind.guarded.holdMillis, 3_000)
    XCTAssertEqual(OutcomeKind.caution.holdMillis, 1_200)
  }

  func testGuardedGivesVoiceOverTwoTapsLikeCautionDoes() {
    let sheet = controller(.guarded, twoStep: true)
    XCTAssertEqual(sheet.step, .control(.twoStepSign))
    XCTAssertFalse(sheet.tap())
    XCTAssertEqual(sheet.step, .control(.twoStepConfirm))
    XCTAssertTrue(sheet.tap())
  }
}
