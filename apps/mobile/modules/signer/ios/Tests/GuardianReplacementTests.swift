import XCTest

@testable import VigilSigner

final class GuardianReplacementTests: XCTestCase {
  private let config = VaultConfigData(
    safe: "0x1111111111111111111111111111111111111111", delay: "0x2222222222222222222222222222222222222222",
    canceller: "0x4444444444444444444444444444444444444444",
    owner: "0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed",
    guardian: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8", cooldownSecs: 86_400, expirationSecs: 604_800)

  private func replacement(_ operation: SafeOperationData) -> GuardianReplacement {
    GuardianReplacement(
      tx: SafeTxData(
        safe: config.safe, to: "0x9641d764fc13c8b624c04430c7356c1c7c8102e2", value: "0",
        data: Data([0xab, 0xcd, 0x01]), operation: operation, nonce: "7"),
      after: config)
  }

  func testTheWireFormCarriesTheTransactionAsLowercaseHexAndDecimalStrings() throws {
    let wire = replacement(.delegateCall).wire
    let tx = try XCTUnwrap(wire["tx"] as? [String: Any])
    XCTAssertEqual(tx["safe"] as? String, config.safe)
    XCTAssertEqual(tx["to"] as? String, "0x9641d764fc13c8b624c04430c7356c1c7c8102e2")
    XCTAssertEqual(tx["value"] as? String, "0")
    XCTAssertEqual(tx["data"] as? String, "abcd01")
    XCTAssertEqual(tx["operation"] as? String, "delegate_call")
    XCTAssertEqual(tx["nonce"] as? String, "7")
    let after = try XCTUnwrap(wire["config"] as? [String: Any])
    XCTAssertEqual(after["canceller"] as? String, config.canceller)
    XCTAssertEqual(after["guardian"] as? String, config.guardian)
    XCTAssertEqual(after["cooldownSecs"] as? Int, 86_400)
    XCTAssertEqual(after["expirationSecs"] as? Int, 604_800)
  }

  func testACallIsNamedCall() throws {
    let tx = try XCTUnwrap(replacement(.call).wire["tx"] as? [String: Any])
    XCTAssertEqual(tx["operation"] as? String, "call")
  }
}
