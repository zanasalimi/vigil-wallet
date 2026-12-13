import XCTest

@testable import VigilSigner

@MainActor
final class PinPadModelTests: XCTestCase {
  private let texts = PinPadConfig.Texts(title: "Enter your PIN", subtitle: "")

  private func model(gate: @escaping () -> AttemptGate, result: PinSubmitResult) -> PinPadModel {
    PinPadModel(
      config: PinPadConfig(digits: texts, passcode: texts), gate: gate,
      submit: { _ in result }, finish: { _ in })
  }

  private func enterSixDigits(_ model: PinPadModel) {
    for digit in [1, 2, 3, 4, 5, 6] as [UInt8] { model.press(digit) }
  }

  private func settle(_ model: PinPadModel) async {
    for _ in 0..<50 where model.state == .unlocking || model.state == .entering {
      try? await Task.sleep(nanoseconds: 20_000_000)
    }
  }

  func testAWrongPinThatStartsAWaitClosesThePadAtOnce() async {
    var failed = false
    let pad = model(
      gate: { failed ? .lockedOut(remainingMillis: 30_000) : .open },
      result: .rejected(message: Copy.wrongPin))
    failed = true
    enterSixDigits(pad)
    await settle(pad)
    XCTAssertEqual(pad.state, .lockedOut)
    XCTAssertFalse(pad.keysEnabled)
  }

  func testAWrongPinWithAttemptsLeftKeepsThePadOpenWithItsMessage() async {
    let pad = model(gate: { .open }, result: .rejected(message: Copy.wrongPin))
    enterSixDigits(pad)
    await settle(pad)
    XCTAssertEqual(pad.state, .wrong)
    XCTAssertEqual(pad.message, Copy.wrongPin)
    XCTAssertTrue(pad.keysEnabled)
  }
}
