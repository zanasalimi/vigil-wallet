import XCTest

@testable import VigilSigner

final class SignInputParserTests: XCTestCase {
  private let requestHash = String(repeating: "ab", count: 32)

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
    let good: [String: Any] = ["envelope": Data("{}".utf8).base64EncodedString(), "requestHash": requestHash, "minBlock": "42"]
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

  func testPermit2AnswersAreCarriedAsBytesAndBounded() throws {
    let token = "0x" + String(repeating: "11", count: 20)
    let spender = "0x" + String(repeating: "22", count: 20)
    let read: [String: Any] = ["token": token, "spender": spender, "result": String(repeating: "00", count: 96)]
    var withRead = context()
    withRead["permit2Reads"] = [read]
    let carried = try parse(request(kind: "typed_data", payload: "7b7d"), context: withRead).context.permit2Reads
    XCTAssertEqual(carried.count, 1)
    XCTAssertEqual(carried.first?.token, token)
    XCTAssertEqual(carried.first?.result.count, 96)
    XCTAssertTrue(try parse(request()).context.permit2Reads.isEmpty)
    var tooLong = context()
    tooLong["permit2Reads"] = [read.merging(["result": String(repeating: "00", count: 257)]) { $1 }]
    XCTAssertThrowsError(try parse(request(), context: tooLong))
    var badToken = context()
    badToken["permit2Reads"] = [read.merging(["token": "0x1"]) { $1 }]
    XCTAssertThrowsError(try parse(request(), context: badToken))
    var notAList = context()
    notAList["permit2Reads"] = "x"
    XCTAssertThrowsError(try parse(request(), context: notAList))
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

  private let safe = "0x" + String(repeating: "33", count: 20)

  private func vaultRequest(_ kind: String, _ key: String, _ body: Any) -> [String: Any] {
    ["kind": kind, "signer": ["kind": "derived", "index": 0], "chainId": "84532", key: body]
  }

  private func invalidField(_ request: [String: Any]) -> String? {
    do {
      _ = try parse(request)
      return nil
    } catch SignInputError.invalid(let field) {
      return field
    } catch {
      return "other"
    }
  }

  private func safeTxBody(_ overrides: [String: Any] = [:]) -> [String: Any] {
    var body: [String: Any] = [
      "safe": safe, "to": token, "value": "0", "data": "a9059cbb", "operation": "call", "nonce": "4",
    ]
    for (key, value) in overrides { body[key] = value }
    return body
  }

  func testASafeTransactionCarriesItsFieldsAndNoPayload() throws {
    let input = try parse(vaultRequest("safe_tx", "safeTx", safeTxBody()))
    XCTAssertEqual(input.kind, .safeTx)
    XCTAssertTrue(input.payload.isEmpty)
    guard case let .safe(tx) = input.vault else { return XCTFail("expected a safe transaction") }
    XCTAssertEqual(tx.safe, safe)
    XCTAssertEqual(tx.operation, .call)
    XCTAssertEqual(tx.nonce, "4")
    XCTAssertEqual(tx.data.count, 4)
  }

  func testMalformedSafeTransactionsAreNamedAndRefused() {
    XCTAssertEqual(invalidField(vaultRequest("safe_tx", "safeTx", "x")), "safeTx")
    XCTAssertEqual(invalidField(vaultRequest("safe_tx", "safeTx", safeTxBody(["operation": "call2"]))), "safeTx.operation")
    XCTAssertEqual(invalidField(vaultRequest("safe_tx", "safeTx", safeTxBody(["value": "1.5"]))), "safeTx.value")
    XCTAssertEqual(invalidField(vaultRequest("safe_tx", "safeTx", safeTxBody(["nonce": "-1"]))), "safeTx.nonce")
    XCTAssertEqual(invalidField(vaultRequest("safe_tx", "safeTx", safeTxBody(["to": "vault.eth"]))), "safeTx.to")
    XCTAssertEqual(invalidField(vaultRequest("safe_tx", "safeTx", safeTxBody(["data": "0x12"]))), "safeTx.data")
    XCTAssertEqual(
      invalidField(vaultRequest("safe_tx", "safeTx", safeTxBody(["data": String(repeating: "ab", count: 8_193)]))),
      "safeTx.data")
  }

  private func createBody(_ overrides: [String: Any] = [:]) -> [String: Any] {
    var body: [String: Any] = [
      "owner": holder, "guardian": token, "cooldownSecs": 172_800, "salt": String(repeating: "cd", count: 32),
      "nonce": "7", "maxFeePerGas": "2000000000", "maxPriorityFeePerGas": "1000000",
    ]
    for (key, value) in overrides { body[key] = value }
    return body
  }

  func testAVaultCreationParsesToTypedParameters() throws {
    let input = try parse(vaultRequest("vault_create", "vaultCreate", createBody()))
    XCTAssertEqual(input.kind, .vaultCreate)
    guard case let .create(create) = input.vault else { return XCTFail("expected a creation") }
    XCTAssertEqual(create.cooldownSecs, 172_800)
    XCTAssertEqual(create.salt.count, 32)
    XCTAssertEqual(create.nonce, 7)
    XCTAssertEqual(create.maxFeePerGas, "2000000000")
  }

  func testAVaultCreationWithAShortSaltOrAFloatFeeIsRefused() {
    XCTAssertEqual(
      invalidField(vaultRequest("vault_create", "vaultCreate", createBody(["salt": String(repeating: "cd", count: 31)]))),
      "vaultCreate.salt")
    XCTAssertEqual(
      invalidField(vaultRequest("vault_create", "vaultCreate", createBody(["maxFeePerGas": "1e9"]))),
      "vaultCreate.maxFeePerGas")
    XCTAssertEqual(
      invalidField(vaultRequest("vault_create", "vaultCreate", createBody(["nonce": "x"]))), "vaultCreate.nonce")
    XCTAssertEqual(
      invalidField(vaultRequest("vault_create", "vaultCreate", createBody(["guardian": "0x12"]))),
      "vaultCreate.guardian")
  }

  private var configBody: [String: Any] {
    [
      "safe": safe, "delay": token, "canceller": holder, "owner": holder, "guardian": token,
      "cooldownSecs": 86_400, "expirationSecs": 604_800,
    ]
  }

  private func replaceBody(_ overrides: [String: Any] = [:]) -> [String: Any] {
    var body: [String: Any] = [
      "config": configBody, "owners": [holder, token], "modules": [token, holder], "newGuardian": safe,
      "safeNonce": "9",
    ]
    for (key, value) in overrides { body[key] = value }
    return body
  }

  func testAGuardianReplacementCarriesFreshReadsAndNeverATicket() throws {
    let input = try parse(vaultRequest("replace_guardian", "replaceGuardian", replaceBody()))
    XCTAssertEqual(input.kind, .replaceGuardian)
    guard case let .replaceGuardian(replace) = input.vault else { return XCTFail("expected a replacement") }
    XCTAssertEqual(replace.owners, [holder, token])
    XCTAssertEqual(replace.config.expirationSecs, 604_800)
    XCTAssertEqual(replace.safeNonce, "9")
  }

  private func ownBody(_ overrides: [String: Any] = [:]) -> [String: Any] {
    var body: [String: Any] = [
      "safe": safe, "successor": String(repeating: "ab", count: 32), "owners": [holder, token],
      "modules": [token, holder], "safeNonce": "9",
    ]
    for (key, value) in overrides { body[key] = value }
    return body
  }

  func testAnOwnerReplacementNamesTheVaultAndThePairingAndBringsNoConfigOrGuardian() throws {
    let input = try parse(vaultRequest("replace_guardian", "replaceGuardian", ownBody()))
    XCTAssertEqual(input.kind, .replaceGuardian)
    guard case let .replaceOwn(own) = input.vault else { return XCTFail("expected an owner replacement") }
    XCTAssertEqual(own.safe, safe)
    XCTAssertEqual(own.successor.count, 32)
    XCTAssertEqual(own.modules, [token, holder])
    XCTAssertEqual(own.safeNonce, "9")
  }

  func testAnOwnerReplacementWithABadPairingIdOrListIsRefused() {
    XCTAssertEqual(
      invalidField(vaultRequest("replace_guardian", "replaceGuardian", ownBody(["successor": "abcd"]))),
      "replaceGuardian.successor")
    XCTAssertEqual(
      invalidField(vaultRequest("replace_guardian", "replaceGuardian", ownBody(["safe": "x"]))), "replaceGuardian.safe")
    XCTAssertEqual(
      invalidField(vaultRequest("replace_guardian", "replaceGuardian", ownBody(["owners": [String]()]))),
      "replaceGuardian.owners")
    XCTAssertEqual(
      invalidField(vaultRequest("replace_guardian", "replaceGuardian", ownBody(["safeNonce": "1.0"]))),
      "replaceGuardian.safeNonce")
  }

  func testAGuardianReplacementMayCarryTheOwnersTransactionToBeMatched() throws {
    let input = try parse(
      vaultRequest("replace_guardian", "replaceGuardian", replaceBody(["proposed": safeTxBody(["nonce": "9"])])))
    guard case let .replaceGuardian(replace) = input.vault else { return XCTFail("expected a replacement") }
    XCTAssertEqual(replace.proposed?.nonce, "9")
    XCTAssertEqual(replace.proposed?.operation, .call)
  }

  func testAnOwnersReplacementHasNoProposedTransaction() throws {
    let input = try parse(vaultRequest("replace_guardian", "replaceGuardian", replaceBody()))
    guard case let .replaceGuardian(replace) = input.vault else { return XCTFail("expected a replacement") }
    XCTAssertNil(replace.proposed)
  }

  func testAMalformedProposedTransactionIsRefused() {
    XCTAssertEqual(
      invalidField(
        vaultRequest("replace_guardian", "replaceGuardian", replaceBody(["proposed": safeTxBody(["safe": "x"])]))),
      "safeTx.safe")
    XCTAssertEqual(
      invalidField(vaultRequest("replace_guardian", "replaceGuardian", replaceBody(["proposed": "x"]))), "safeTx")
  }

  func testAMalformedGuardianReplacementIsRefused() {
    XCTAssertEqual(
      invalidField(vaultRequest("replace_guardian", "replaceGuardian", replaceBody(["owners": [String]()]))),
      "replaceGuardian.owners")
    XCTAssertEqual(
      invalidField(vaultRequest("replace_guardian", "replaceGuardian", replaceBody(["modules": [String](repeating: token, count: 17)]))),
      "replaceGuardian.modules")
    XCTAssertEqual(
      invalidField(vaultRequest("replace_guardian", "replaceGuardian", replaceBody(["newGuardian": "x"]))),
      "replaceGuardian.newGuardian")
    var badConfig = configBody
    badConfig["safe"] = 1
    XCTAssertEqual(
      invalidField(vaultRequest("replace_guardian", "replaceGuardian", replaceBody(["config": badConfig]))),
      "replaceGuardian.config.safe")
    XCTAssertEqual(
      invalidField(vaultRequest("replace_guardian", "replaceGuardian", replaceBody(["safeNonce": "1.0"]))),
      "replaceGuardian.safeNonce")
  }
}
