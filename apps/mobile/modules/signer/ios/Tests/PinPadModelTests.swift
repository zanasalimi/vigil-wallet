import Combine
import XCTest

@testable import VigilSigner

@MainActor
final class PinPadModelTests: XCTestCase {
  private let texts = PinPadConfig.Texts(title: "Enter your PIN", subtitle: "")
  private var subscriptions = Set<AnyCancellable>()

  private func model(gate: @escaping () -> AttemptGate, result: PinSubmitResult) -> PinPadModel {
    PinPadModel(
      config: PinPadConfig(digits: texts, passcode: texts), gate: gate,
      submit: { _ in result }, finish: { _ in })
  }

  /// Types a whole PIN and returns once the pad has left the states it passes through on the way.
  private func enterSixDigits(_ pad: PinPadModel) {
    let settled = expectation(description: "the pad settled")
    pad.$state.filter { $0 != .idle && $0 != .entering && $0 != .unlocking }
      .first().sink { _ in settled.fulfill() }.store(in: &subscriptions)
    for digit in [1, 2, 3, 4, 5, 6] as [UInt8] { pad.press(digit) }
    wait(for: [settled], timeout: 5)
  }

  func testAWrongPinThatStartsAWaitClosesThePadAtOnce() {
    var failed = false
    let pad = model(
      gate: { failed ? .lockedOut(remainingMillis: 30_000) : .open },
      result: .rejected(message: Copy.wrongPin))
    failed = true
    enterSixDigits(pad)
    XCTAssertEqual(pad.state, .lockedOut)
    XCTAssertFalse(pad.keysEnabled)
    pad.press(7)
    XCTAssertEqual(pad.count, 0, "a closed pad takes no input")
    XCTAssertEqual(pad.state, .lockedOut)
  }

  func testAWrongPinWithAttemptsLeftKeepsThePadOpenWithItsMessage() {
    let pad = model(gate: { .open }, result: .rejected(message: Copy.wrongPin))
    enterSixDigits(pad)
    XCTAssertEqual(pad.state, .wrong)
    XCTAssertEqual(pad.message, Copy.wrongPin)
    XCTAssertTrue(pad.keysEnabled)
  }
}
