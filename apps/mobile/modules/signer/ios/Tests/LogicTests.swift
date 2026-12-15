import XCTest

@testable import VigilSigner

final class HoldGestureTests: XCTestCase {
  private let hold = HoldGesture()

  func testCompletesOnlyAfterTheFullHold() {
    hold.press(1_000)
    XCTAssertFalse(hold.completed(2_199))
    XCTAssertTrue(hold.completed(2_200))
  }

  func testCompletionIsReportedOnce() {
    hold.press(0)
    XCTAssertTrue(hold.completed(1_200))
    XCTAssertFalse(hold.completed(1_300))
  }

  func testAnEarlyReleaseAbandonsTheHold() {
    hold.press(0)
    hold.release()
    XCTAssertFalse(hold.completed(5_000))
    XCTAssertEqual(hold.progress(5_000), 0)
  }

  func testProgressIsAFractionOfTheDuration() {
    hold.press(100)
    XCTAssertEqual(hold.progress(700), 0.5, accuracy: 0.001)
    XCTAssertEqual(hold.progress(9_000), 1)
  }
}

final class ReasonCodeTests: XCTestCase {
  func testVariantsMapToTheirWireNames() {
    XCTAssertEqual(ReasonCode.wireName("EthSignUnsupported"), "eth_sign_unsupported")
    XCTAssertEqual(ReasonCode.wireName("Eip7702NotAllowed"), "eip7702_not_allowed")
    XCTAssertEqual(ReasonCode.wireName("hackFlagRed"), "hack_flag_red")
    XCTAssertEqual(ReasonCode.wireName("SimulationReverted"), "simulation_reverted")
  }

  func testOnlyCodesTheAppRaisesMayBePassedIn() {
    XCTAssertTrue(ReasonCode.clientRaised.contains("sources_disagree"))
    XCTAssertTrue(ReasonCode.clientRaised.contains("spender_is_eoa"))
    XCTAssertTrue(ReasonCode.clientRaised.contains("intent_changed"))
    XCTAssertTrue(ReasonCode.clientRaised.contains("implementation_changed"))
    XCTAssertFalse(ReasonCode.clientRaised.contains("unlimited_approval"))
    XCTAssertFalse(ReasonCode.clientRaised.contains("hack_flag_red"))
  }
}
