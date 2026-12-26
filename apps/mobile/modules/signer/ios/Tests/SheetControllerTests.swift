import XCTest

@testable import VigilSigner

final class SheetControllerTests: XCTestCase {
  private func controller(_ outcome: OutcomeKind, reverted: Bool = false, twoStep: Bool = false) -> SheetController {
    SheetController(outcome: outcome, reverted: reverted, twoStepInsteadOfHold: twoStep)
  }

  func testSafeIsAHoldTooAndATapNeverSigns() {
    let sheet = controller(.safe)
    XCTAssertEqual(sheet.step, .control(.hold))
    XCTAssertFalse(sheet.tap(), "a tap is not a hold")
    XCTAssertEqual(sheet.step, .control(.hold))
    XCTAssertTrue(sheet.holdCompleted())
    XCTAssertEqual(sheet.step, .presence)
  }

  func testNoOutcomeOffersASingleTap() {
    for outcome in [OutcomeKind.safe, .caution, .guarded, .blocked] {
      for twoStep in [false, true] {
        let sheet = controller(outcome, twoStep: twoStep)
        XCTAssertNotEqual(sheet.step, .control(.twoStepConfirm), "\(outcome), two steps \(twoStep)")
        XCTAssertFalse(sheet.tap(), "\(outcome), two steps \(twoStep)")
      }
    }
  }

  func testTheControlWaitsUntilTheChecksHaveBeenShown() {
    let sheet = SheetController(outcome: .safe, reverted: false, twoStepInsteadOfHold: false, checksPending: true)
    XCTAssertTrue(sheet.checksPending)
    XCTAssertFalse(sheet.holdCompleted())
    sheet.armFromAction()
    XCTAssertEqual(sheet.step, .control(.hold))
    sheet.checksShown()
    XCTAssertFalse(sheet.checksPending)
    XCTAssertTrue(sheet.holdCompleted())
  }

  func testTheRevertGateWaitsForTheChecksAsWell() {
    let sheet = SheetController(outcome: .caution, reverted: true, twoStepInsteadOfHold: false, checksPending: true)
    sheet.signAnyway()
    XCTAssertEqual(sheet.step, .revertGate)
    sheet.checksShown()
    sheet.signAnyway()
    XCTAssertEqual(sheet.step, .acknowledge(ticked: false))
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

  func testASafeOutcomeGivesAScreenReaderTheSameTwoSteps() {
    let sheet = controller(.safe, twoStep: true)
    XCTAssertEqual(sheet.step, .control(.twoStepSign))
    XCTAssertFalse(sheet.tap())
    XCTAssertTrue(sheet.tap())
  }

  func testACancelledPromptResetsTheControlAndThreeInARowShowTheHelp() {
    let sheet = controller(.safe)
    for _ in 0..<2 {
      _ = sheet.holdCompleted()
      sheet.presenceCancelled()
      XCTAssertFalse(sheet.showsPresenceHelp)
    }
    _ = sheet.holdCompleted()
    sheet.presenceCancelled()
    XCTAssertTrue(sheet.showsPresenceHelp)
    XCTAssertEqual(sheet.step, .control(.hold))
  }

  func testAConfirmedPromptMovesToSigningAndClearsTheCount() {
    let sheet = controller(.safe)
    _ = sheet.holdCompleted()
    sheet.presenceCancelled()
    _ = sheet.holdCompleted()
    sheet.presenceConfirmed()
    XCTAssertEqual(sheet.step, .signing)
    XCTAssertEqual(sheet.cancelsInARow, 0)
  }

  func testPresenceResultsOutsideAPromptAreIgnored() {
    let sheet = controller(.safe)
    sheet.presenceConfirmed()
    sheet.presenceCancelled()
    XCTAssertEqual(sheet.step, .control(.hold))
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
    XCTAssertTrue(safe.holdCompleted())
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

  func testASwitchDeviceTurnedOnWhileOpenSwapsTheHoldForTwoSteps() {
    let sheet = controller(.caution)
    sheet.assistiveTechChanged(true)
    XCTAssertEqual(sheet.step, .control(.twoStepSign))
    XCTAssertFalse(sheet.holdCompleted())
    sheet.assistiveTechChanged(false)
    XCTAssertEqual(sheet.step, .control(.hold))
  }

  func testALiveChangeNeverDisturbsAPromptThatIsAlreadyOpen() {
    let sheet = controller(.caution)
    _ = sheet.holdCompleted()
    sheet.assistiveTechChanged(true)
    XCTAssertEqual(sheet.step, .presence)
  }

  func testALiveChangeSwapsASafeHoldForTwoStepsLikeAnyOther() {
    let safe = controller(.safe)
    safe.assistiveTechChanged(true)
    XCTAssertEqual(safe.step, .control(.twoStepSign))
  }

  func testALiveChangeLiftsTheScrollRequirementTheSameWayAScreenReaderDoes() {
    let sheet = controller(.caution)
    sheet.contentOverflows(true)
    XCTAssertTrue(sheet.reviewPending)
    sheet.assistiveTechChanged(true)
    XCTAssertFalse(sheet.reviewPending)
  }

  func testTheSignActionArmsTheHoldAndASecondStepSigns() {
    let sheet = controller(.caution)
    sheet.armFromAction()
    XCTAssertEqual(sheet.step, .control(.twoStepConfirm))
    XCTAssertTrue(sheet.tap())
    XCTAssertEqual(sheet.step, .presence)
  }

  func testTheSignActionAloneNeverReachesThePrompt() {
    let sheet = controller(.guarded)
    sheet.armFromAction()
    XCTAssertFalse(sheet.holdCompleted())
    XCTAssertEqual(sheet.step, .control(.twoStepConfirm))
  }

  func testAnArmedControlThatTimesOutGoesBackToTheFirstStep() {
    let sheet = controller(.caution, twoStep: true)
    _ = sheet.tap()
    XCTAssertEqual(sheet.step, .control(.twoStepConfirm))
    sheet.disarm()
    XCTAssertEqual(sheet.step, .control(.twoStepSign))
    XCTAssertFalse(sheet.tap(), "the first tap after the window only arms again")
  }

  func testAnArmedSafeControlLapsesLikeAnyOther() {
    let safe = controller(.safe, twoStep: true)
    _ = safe.tap()
    safe.disarm()
    XCTAssertEqual(safe.step, .control(.twoStepSign))
  }
}
