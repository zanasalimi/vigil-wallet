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
    head: Any = NSNull(), intent: Any = NSNull()
  ) -> [String: Any] {
    [
      "requester": requester, "clientCautions": cautions, "assets": assets, "head": head,
      "l1FeeEstimate": NSNull(), "intent": intent,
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
    XCTAssertEqual(try cautions(verified: nil), ["dapp_domain_unconfirmed"])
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

  func testAHeadNeedsADecimalGasLimitAndBlockTime() throws {
    let head: [String: Any] = ["baseFeePerGas": "1000", "gasLimit": "30000000", "timestamp": "1700000000"]
    let parsed = try parse(request(), context: context(head: head)).context.head
    XCTAssertEqual(parsed?.gasLimit, 30_000_000)
    XCTAssertEqual(parsed?.timestamp, 1_700_000_000)
    XCTAssertThrowsError(try parse(request(), context: context(head: ["baseFeePerGas": "1", "gasLimit": 3, "timestamp": "1"])))
    XCTAssertThrowsError(try parse(request(), context: context(head: ["baseFeePerGas": "1", "gasLimit": "3"])))
  }

  private let holder = "0x" + String(repeating: "11", count: 20)
  private let token = "0x" + String(repeating: "22", count: 20)

  private func intent(_ value: Any) throws -> IntentData? {
    try parse(request(), context: context(intent: value)).context.intent
  }

  func testTypedDataIsARequestKindOfItsOwn() throws {
    XCTAssertEqual(try parse(request(kind: "typed_data", payload: "7b7d")).kind, .typedData)
  }

  func testARequestWithoutAnIntentCarriesNone() throws {
    XCTAssertNil(try intent(NSNull()))
  }

  func testEveryIntentKindParsesToItsTypedForm() throws {
    XCTAssertEqual(
      try intent(["kind": "send", "asset": ["kind": "erc20", "token": token], "recipient": holder, "amount": "500000"]),
      .send(asset: .erc20(token: token), recipient: holder, amount: "500000"))
    XCTAssertEqual(
      try intent([
        "kind": "swap", "sell": ["kind": "erc20", "token": token], "sellAmount": "100", "buy": ["kind": "native"],
        "buyMin": "7",
      ]),
      .swap(sell: .erc20(token: token), sellAmount: "100", buy: .native, buyMin: "7"))
    XCTAssertEqual(
      try intent(["kind": "approve", "asset": ["kind": "erc721", "token": token, "tokenId": "9"], "amount": NSNull()]),
      .approve(asset: .nft(standard: .erc721, token: token, tokenId: "9"), amount: nil))
    XCTAssertEqual(try intent(["kind": "sign_in"]), .signIn)
    XCTAssertEqual(try intent(["kind": "not_sure"]), .notSure)
  }

  func testAMalformedIntentIsRefusedBeforeTheCoreSeesIt() {
    let native: [String: Any] = ["kind": "native"]
    let bad: [Any] = [
      "text", ["kind": "claim"],
      ["kind": "send", "asset": native, "recipient": "alice.eth", "amount": "1"],
      ["kind": "send", "asset": native, "recipient": holder, "amount": "1.5"],
      ["kind": "send", "asset": native, "recipient": holder, "amount": String(repeating: "9", count: 79)],
      ["kind": "send", "asset": ["kind": "gold"], "recipient": holder, "amount": "1"],
      ["kind": "swap", "sell": native, "sellAmount": "1", "buy": native, "buyMin": "-1"],
    ]
    for value in bad { XCTAssertThrowsError(try intent(value), "\(value)") }
  }
}
