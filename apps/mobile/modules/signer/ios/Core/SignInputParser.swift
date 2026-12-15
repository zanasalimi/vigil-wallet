import Foundation

/// The trust boundary for what JavaScript passes to `sign`. Anything malformed is refused
/// before it reaches the core, and only reason codes the app may raise are accepted.
enum SignInputError: Error, Equatable {
  case invalid(String)
}

enum SignInputParser {
  static let maxAssets = 64
  static let maxVerdicts = 8
  static let maxPermit2Reads = 64
  static let maxPermit2ResultBytes = 256
  static let maxAmountDigits = 78

  static func parse(
    request: [String: Any], verdicts: [[String: Any]], context: [String: Any]
  ) throws -> SignInput {
    guard let kindName = request["kind"] as? String else { throw bad("kind") }
    let kind: RequestKind
    switch kindName {
    case "transaction": kind = .transaction
    case "personal_message": kind = .personalMessage
    case "typed_data": kind = .typedData
    case "safe_tx": kind = .safeTx
    case "vault_create": kind = .vaultCreate
    case "replace_guardian": kind = .replaceGuardian
    default: throw bad("kind")
    }
    guard verdicts.count <= maxVerdicts else { throw bad("verdicts") }
    let vault = try vaultRequest(kind, request)
    return SignInput(
      kind: kind,
      signer: try signer(request["signer"]),
      chainId: try decimal(request["chainId"], "chainId"),
      payload: try vault == nil ? hex(request["payload"], "payload") : Data(),
      verdicts: try verdicts.map(verdict),
      context: try parseContext(context),
      vault: vault)
  }

  static let maxSafeData = 8_192
  static let maxAddressList = 16
  static let saltBytes = 32
  static let pairingIdBytes = 32

  /// A Safe transaction's fields as JavaScript names them; also the shape the frames between the phones are built from.
  static func parseSafe(_ value: Any?) throws -> SafeTxData {
    guard let map = value as? [String: Any] else { throw bad("safeTx") }
    let data = try hex(map["data"], "safeTx.data")
    guard data.count <= maxSafeData else { throw bad("safeTx.data") }
    let operation: SafeOperationData
    switch map["operation"] as? String {
    case "call": operation = .call
    case "delegate_call": operation = .delegateCall
    default: throw bad("safeTx.operation")
    }
    return SafeTxData(
      safe: try address(map["safe"], "safeTx.safe"), to: try address(map["to"], "safeTx.to"),
      value: try amount(map["value"], "safeTx.value"), data: data, operation: operation,
      nonce: try amount(map["nonce"], "safeTx.nonce"))
  }

  private static func vaultRequest(_ kind: RequestKind, _ request: [String: Any]) throws -> VaultRequest? {
    switch kind {
    case .safeTx:
      return .safe(try parseSafe(request["safeTx"]))
    case .vaultCreate:
      guard let map = request["vaultCreate"] as? [String: Any] else { throw bad("vaultCreate") }
      let salt = try hex(map["salt"], "vaultCreate.salt")
      guard salt.count == saltBytes else { throw bad("vaultCreate.salt") }
      return .create(
        VaultCreateData(
          owner: try address(map["owner"], "vaultCreate.owner"),
          guardian: try address(map["guardian"], "vaultCreate.guardian"),
          cooldownSecs: UInt32(try integer(map["cooldownSecs"], "vaultCreate.cooldownSecs", max: Int(Int32.max))),
          salt: salt, nonce: try decimal(map["nonce"], "vaultCreate.nonce"),
          maxFeePerGas: try amount(map["maxFeePerGas"], "vaultCreate.maxFeePerGas"),
          maxPriorityFeePerGas: try amount(map["maxPriorityFeePerGas"], "vaultCreate.maxPriorityFeePerGas")))
    case .replaceGuardian:
      return try parseReplace(request["replaceGuardian"])
    default: return nil
    }
  }

  static func parseReplace(_ value: Any?) throws -> VaultRequest {
    guard let map = value as? [String: Any] else { throw bad("replaceGuardian") }
    if map["successor"] != nil {
      let id = try hex(map["successor"], "replaceGuardian.successor")
      guard id.count == pairingIdBytes else { throw bad("replaceGuardian.successor") }
      return .replaceOwn(
        ReplaceOwnData(
          safe: try address(map["safe"], "replaceGuardian.safe"), successor: id,
          owners: try addresses(map["owners"], "replaceGuardian.owners"),
          modules: try addresses(map["modules"], "replaceGuardian.modules"),
          safeNonce: try amount(map["safeNonce"], "replaceGuardian.safeNonce")))
    }
    return .replaceGuardian(
      ReplaceGuardianData(
      config: try vaultConfig(map["config"]),
      owners: try addresses(map["owners"], "replaceGuardian.owners"),
      modules: try addresses(map["modules"], "replaceGuardian.modules"),
      newGuardian: try address(map["newGuardian"], "replaceGuardian.newGuardian"),
      safeNonce: try amount(map["safeNonce"], "replaceGuardian.safeNonce"),
      proposed: try map["proposed"].map(parseSafe)))
  }

  /// The fee fields of a guardian transaction. Nonce and gas limit are decimal strings, fees decimal wei.
  static func parseFee(_ value: Any?) throws -> FeeFields {
    guard let map = value as? [String: Any] else { throw bad("fee") }
    return FeeFields(
      nonce: try decimal(map["nonce"], "fee.nonce"),
      maxFeePerGas: try amount(map["maxFeePerGas"], "fee.maxFeePerGas"),
      maxPriorityFeePerGas: try amount(map["maxPriorityFeePerGas"], "fee.maxPriorityFeePerGas"),
      gasLimit: try decimal(map["gasLimit"], "fee.gasLimit"))
  }

  /// A vault the app found again from the seed. The core checks every field against the reads before it pins one.
  static func parseRecovered(_ value: Any?) throws -> RecoveredVaultData {
    guard let map = value as? [String: Any] else { throw bad("recovered") }
    guard let name = map["role"] as? String, let role = VaultRole(rawValue: name) else { throw bad("recovered.role") }
    return RecoveredVaultData(
      role: role,
      account: UInt32(try integer(map["account"], "recovered.account", max: 0x7fff_ffff)),
      config: try vaultConfig(map["config"]),
      chainId: try decimal(map["chainId"], "recovered.chainId"),
      foundAt: try decimal(map["foundAt"], "recovered.foundAt"))
  }

  static func amountOf(_ value: Any?, _ field: String) throws -> String { try amount(value, field) }

  private static func vaultConfig(_ value: Any?) throws -> VaultConfigData {
    guard let map = value as? [String: Any] else { throw bad("replaceGuardian.config") }
    func field(_ name: String) -> String { "replaceGuardian.config.\(name)" }
    return VaultConfigData(
      safe: try address(map["safe"], field("safe")), delay: try address(map["delay"], field("delay")),
      canceller: try address(map["canceller"], field("canceller")),
      owner: try address(map["owner"], field("owner")), guardian: try address(map["guardian"], field("guardian")),
      cooldownSecs: UInt32(try integer(map["cooldownSecs"], field("cooldownSecs"), max: Int(Int32.max))),
      expirationSecs: UInt32(try integer(map["expirationSecs"], field("expirationSecs"), max: Int(Int32.max))))
  }

  private static func addresses(_ value: Any?, _ field: String) throws -> [String] {
    guard let list = value as? [Any], !list.isEmpty, list.count <= maxAddressList else { throw bad(field) }
    return try list.map { try address($0, field) }
  }

  private static func bad(_ field: String) -> SignInputError { .invalid(field) }

  static func decimal(_ value: Any?, _ field: String) throws -> UInt64 {
    guard let text = value as? String, !text.isEmpty, text.utf8.allSatisfy({ $0 >= 48 && $0 <= 57 }),
      let number = UInt64(text)
    else { throw bad(field) }
    return number
  }

  static func integer(_ value: Any?, _ field: String, max: Int) throws -> Int {
    // Expo delivers JavaScript numbers as Int or Double depending on the value.
    let number: Int
    if let int = value as? Int {
      number = int
    } else if let double = value as? Double, double == double.rounded(), abs(double) < 1e15 {
      number = Int(double)
    } else {
      throw bad(field)
    }
    guard number >= 0 && number <= max else { throw bad(field) }
    return number
  }

  /// Lowercase hex without prefix, even length.
  static func hex(_ value: Any?, _ field: String) throws -> Data {
    guard let text = value as? String, text.utf8.count % 2 == 0 else { throw bad(field) }
    var bytes = [UInt8]()
    bytes.reserveCapacity(text.utf8.count / 2)
    var high: UInt8?
    for char in text.utf8 {
      let nibble: UInt8
      switch char {
      case 48...57: nibble = char - 48
      case 97...102: nibble = char - 87
      default: throw bad(field)
      }
      if let first = high {
        bytes.append(first << 4 | nibble)
        high = nil
      } else {
        high = nibble
      }
    }
    return Data(bytes)
  }

  private static func signer(_ value: Any?) throws -> SignerRef {
    guard let map = value as? [String: Any], let kind = map["kind"] as? String else {
      throw bad("signer")
    }
    switch kind {
    case "derived":
      // Derivation indices stay below 2^31 so none of them is hardened.
      return .derived(index: UInt32(try integer(map["index"], "signer.index", max: 0x7fff_ffff)))
    case "imported":
      return .imported(slot: UInt8(try integer(map["slot"], "signer.slot", max: 7)))
    default: throw bad("signer")
    }
  }

  private static func verdict(_ map: [String: Any]) throws -> VerdictData {
    guard let envelope = map["envelope"] as? String, let data = Data(base64Encoded: envelope) else {
      throw bad("verdict.envelope")
    }
    let hash = try hex(map["requestHash"], "verdict.requestHash")
    guard hash.count == 32 else { throw bad("verdict.requestHash") }
    return VerdictData(envelope: data, requestHash: hash, minBlock: try decimal(map["minBlock"], "verdict.minBlock"))
  }

  private static func parseContext(_ map: [String: Any]) throws -> ContextData {
    let requester: RequesterData
    guard let requesterMap = map["requester"] as? [String: Any], let kind = requesterMap["kind"] as? String
    else { throw bad("requester") }
    switch kind {
    case "wallet": requester = .wallet
    case "dapp":
      guard let domain = requesterMap["domain"] as? String, !domain.isEmpty, domain.utf8.count <= 253
      else { throw bad("requester.domain") }
      requester = .dapp(domain: domain)
    default: throw bad("requester")
    }
    guard var cautions = map["clientCautions"] as? [String],
      cautions.allSatisfy({ ReasonCode.clientRaised.contains($0) })
    else { throw bad("clientCautions") }
    // A dapp whose domain WalletConnect Verify did not confirm, or gave no answer for, is a caution the app raises itself.
    if case .dapp = requester, requesterMap["verified"] as? Bool != true,
      !cautions.contains("dapp_domain_unconfirmed")
    {
      cautions.append("dapp_domain_unconfirmed")
    }
    guard let assetMaps = map["assets"] as? [[String: Any]], assetMaps.count <= maxAssets else {
      throw bad("assets")
    }
    let assets = try assetMaps.map { asset -> AssetData in
      guard let token = asset["token"] as? String, let symbol = asset["symbol"] as? String,
        let listed = asset["listed"] as? Bool
      else { throw bad("assets") }
      return AssetData(
        token: token, symbol: symbol,
        decimals: UInt8(try integer(asset["decimals"], "assets.decimals", max: 36)), listed: listed)
    }
    var head: HeadData?
    if let headMap = map["head"] as? [String: Any] {
      guard let fee = headMap["baseFeePerGas"] as? String else { throw bad("head") }
      head = HeadData(
        baseFeePerGas: fee, gasLimit: try decimal(headMap["gasLimit"], "head.gasLimit"),
        timestamp: try decimal(headMap["timestamp"], "head.timestamp"))
    }
    return ContextData(
      requester: requester, clientCautions: cautions, assets: assets, head: head,
      l1FeeEstimate: map["l1FeeEstimate"] as? String, intent: try intent(map["intent"]),
      permit2Reads: try permit2Reads(map["permit2Reads"]))
  }

  /// Absent means no answers, which the core treats as a permit it cannot check and blocks.
  private static func permit2Reads(_ value: Any?) throws -> [Permit2ReadData] {
    if value == nil || value is NSNull { return [] }
    guard let maps = value as? [[String: Any]], maps.count <= maxPermit2Reads else { throw bad("permit2Reads") }
    return try maps.map { read in
      let result = try hex(read["result"], "permit2Reads.result")
      guard result.count <= maxPermit2ResultBytes else { throw bad("permit2Reads.result") }
      return Permit2ReadData(
        token: try address(read["token"], "permit2Reads.token"),
        spender: try address(read["spender"], "permit2Reads.spender"), result: result)
    }
  }

  private static func intent(_ value: Any?) throws -> IntentData? {
    if value == nil || value is NSNull { return nil }
    guard let map = value as? [String: Any], let kind = map["kind"] as? String else { throw bad("intent") }
    switch kind {
    case "send":
      return .send(
        asset: try asset(map["asset"], "intent.asset"), recipient: try address(map["recipient"], "intent.recipient"),
        amount: try amount(map["amount"], "intent.amount"))
    case "swap":
      return .swap(
        sell: try asset(map["sell"], "intent.sell"), sellAmount: try amount(map["sellAmount"], "intent.sellAmount"),
        buy: try asset(map["buy"], "intent.buy"), buyMin: try optionalAmount(map["buyMin"], "intent.buyMin"))
    case "approve":
      return .approve(
        asset: try asset(map["asset"], "intent.asset"), amount: try optionalAmount(map["amount"], "intent.amount"))
    case "sign_in": return .signIn
    case "not_sure": return .notSure
    default: throw bad("intent")
    }
  }

  private static func asset(_ value: Any?, _ field: String) throws -> IntentAsset {
    guard let map = value as? [String: Any], let kind = map["kind"] as? String else { throw bad(field) }
    switch kind {
    case "native": return .native
    case "erc20": return .erc20(token: try address(map["token"], field))
    case "erc721":
      return .nft(standard: .erc721, token: try address(map["token"], field), tokenId: try amount(map["tokenId"], field))
    case "erc1155":
      return .nft(standard: .erc1155, token: try address(map["token"], field), tokenId: try amount(map["tokenId"], field))
    default: throw bad(field)
    }
  }

  /// The core parses and checksums the address; this only keeps obviously wrong values from crossing.
  private static func address(_ value: Any?, _ field: String) throws -> String {
    guard let text = value as? String, text.utf8.count == 42, text.hasPrefix("0x") else { throw bad(field) }
    return text
  }

  private static func amount(_ value: Any?, _ field: String) throws -> String {
    guard let text = value as? String, (1...maxAmountDigits).contains(text.utf8.count),
      text.utf8.allSatisfy({ $0 >= 48 && $0 <= 57 })
    else { throw bad(field) }
    return text
  }

  private static func optionalAmount(_ value: Any?, _ field: String) throws -> String? {
    if value == nil || value is NSNull { return nil }
    return try amount(value, field)
  }
}
