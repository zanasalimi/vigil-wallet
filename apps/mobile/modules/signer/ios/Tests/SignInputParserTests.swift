import XCTest

@testable import VigilSigner

final class SignInputParserTests: XCTestCase {
  private let hash = String(repeating: "ab", count: 32)

  private func request(
    kind: String = "transaction", signer: [String: Any] = ["kind": "derived", "index": 0],
    chainId: Any = "11155111", payload: Any = "02f0"
  ) -> [String: Any] {
    ["kind": kind, "signer": signer, "chainId": chainId, "payload": payload]
  }

  private func context(
    requester: [String: Any] = ["kind": "wallet"], cautions: [String] = [], assets: [[String: Any]] = [],
    head: Any = NSNull()
  ) -> [String: Any] {
    [
      "requester": requester, "clientCautions": cautions, "assets": assets, "head": head,
      "l1FeeEstimate": NSNull(),
    ]
  }

  private func parse(_ request: [String: Any], verdicts: [[String: Any]] = [], context: [String: Any]? = nil) throws -> SignInput {
    try SignInputParser.parse(request: request, verdicts: verdicts, context: context ?? self.context())
  }

  func testAValidTransactionRequestIsParsed() throws {
    let input = try parse(request())
    XCTAssertEqual(input.kind, .transaction)
    XCTAssertEqual(input.signer, .derived(index: 0))
    XCTAssertEqual(input.chainId, 11_155_111)
    XCTAssertEqual([UInt8](input.payload), [0x02, 0xf0])
  }

  func testAnUnverifiedDappDomainBecomesTheAppRaisedCaution() throws {
    func cautions(verified: Bool?, raised: [String] = []) throws -> [String] {
      var requester: [String: Any] = ["kind": "dapp", "domain": "app.uniswap.org"]
      if let verified { requester["verified"] = verified }
      return try parse(request(), context: context(requester: requester, cautions: raised)).context.clientCautions
    }
    XCTAssertEqual(try cautions(verified: false), ["dapp_domain_unconfirmed"])
    XCTAssertEqual(try cautions(verified: false, raised: ["dapp_domain_unconfirmed"]), ["dapp_domain_unconfirmed"])
    XCTAssertEqual(try cautions(verified: true), [])
    XCTAssertEqual(try cautions(verified: nil), [])
  }

  func testImportedSignersAndDappRequestersAreParsed() throws {
    let input = try parse(
      request(signer: ["kind": "imported", "slot": 3]),
      context: context(requester: ["kind": "dapp", "domain": "app.uniswap.org"]))
    XCTAssertEqual(input.signer, .imported(slot: 3))
    XCTAssertEqual(input.context.requester, .dapp(domain: "app.uniswap.org"))
  }

  func testChainIdMustBeADecimalU64() {
    for bad in ["", "-1", "0x1", "1.5", "18446744073709551616", " 1"] as [Any] {
      XCTAssertThrowsError(try parse(request(chainId: bad)), "\(bad)")
    }
    XCTAssertThrowsError(try parse(request(chainId: 1)))
  }

  func testPayloadMustBeLowercaseEvenHexWithoutPrefix() {
    for bad in ["0x02", "abc", "ZZ", "AB", "02 f0"] {
      XCTAssertThrowsError(try parse(request(payload: bad)), bad)
    }
    XCTAssertEqual(try parse(request(payload: "")).payload.count, 0)
  }

  func testUnknownKindsAndSignersAreRefused() {
    XCTAssertThrowsError(try parse(request(kind: "eth_sign")))
    XCTAssertThrowsError(try parse(request(signer: ["kind": "derived", "index": -1])))
    XCTAssertThrowsError(try parse(request(signer: ["kind": "derived", "index": 0x8000_0000])))
    XCTAssertThrowsError(try parse(request(signer: ["kind": "imported", "slot": 8])))
    XCTAssertThrowsError(try parse(request(signer: ["kind": "other"])))
  }

  func testVerdictsNeedBase64AndA32ByteRequestHash() throws {
    let good: [String: Any] = ["envelope": Data("{}".utf8).base64EncodedString(), "requestHash": hash, "minBlock": "42"]
    XCTAssertEqual(try parse(request(), verdicts: [good]).verdicts.first?.minBlock, 42)
    var badHash = good
    badHash["requestHash"] = "abcd"
    XCTAssertThrowsError(try parse(request(), verdicts: [badHash]))
    var badEnvelope = good
    badEnvelope["envelope"] = "***"
    XCTAssertThrowsError(try parse(request(), verdicts: [badEnvelope]))
  }

  func testOnlyCodesTheAppRaisesAreAcceptedAsClientCautions() throws {
    XCTAssertEqual(try parse(request(), context: context(cautions: ["sources_disagree"])).context.clientCautions, ["sources_disagree"])
    XCTAssertThrowsError(try parse(request(), context: context(cautions: ["hack_flag_red"])))
    XCTAssertThrowsError(try parse(request(), context: context(cautions: ["unknown_code"])))
  }

  func testAssetsAreCappedAndChecked() {
    let asset: [String: Any] = ["token": "0x00", "symbol": "USDC", "decimals": 6, "listed": true]
    XCTAssertNoThrow(try parse(request(), context: context(assets: [asset])))
    XCTAssertThrowsError(try parse(request(), context: context(assets: Array(repeating: asset, count: 65))))
    var bad = asset
    bad["decimals"] = 37
    XCTAssertThrowsError(try parse(request(), context: context(assets: [bad])))
  }

  func testAHeadNeedsADecimalGasLimit() throws {
    let head: [String: Any] = ["baseFeePerGas": "1000", "gasLimit": "30000000"]
    XCTAssertEqual(try parse(request(), context: context(head: head)).context.head?.gasLimit, 30_000_000)
    XCTAssertThrowsError(try parse(request(), context: context(head: ["baseFeePerGas": "1", "gasLimit": 3])))
  }
}
