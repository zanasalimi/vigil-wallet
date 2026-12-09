import Foundation

/// A vault the core may recognise when it decides what this slot is allowed to sign.
///
/// `guardian` is the guardian recorded when the vault was paired. The zero address stands for none,
/// which the core matches against nothing, so a pin without one refuses guardian requests.
struct VaultPin: Equatable {
  static let noGuardian = "0x0000000000000000000000000000000000000000"

  let chainId: UInt64
  let safe: String
  let delay: String
  let canceller: String
  var guardian: String = VaultPin.noGuardian

  var key: String { "\(chainId):\(safe.lowercased())" }
}

/// The sealed document has a native section that cannot be read. Writing over it would drop the pairing.
struct PairedRecordUnreadable: Error, Equatable {}

/// The app handed over a store document that is not a JSON object.
struct UnreadableDocument: Error, Equatable {}

enum PairedRole: String { case main, guardian }

/// What the code check on both phones agreed on. Public data: addresses, a label and the settings.
struct PairedPeer: Equatable {
  let role: PairedRole
  let own: String
  let peer: String
  let peerLabel: String
  let chainId: UInt64
  let cooldownSecs: UInt32
  let expirationSecs: UInt32
  let createdAt: UInt64
  /// The derived account that made the pairing on a main phone; 0 on a guardian.
  let account: UInt32
  /// The other phone's compressed key in hex, which a vault plan's signature is checked against.
  let peerPubkey: String
  /// What both phones hashed of the exchange, in hex; a vault plan is signed over it.
  let transcript: String
  /// Main phone only: the salt of the vault plan this phone showed its guardian, in hex, or empty
  /// when none is outstanding. A creation is signed only with this salt, so the vault that gets
  /// deployed is the one the guardian joined.
  var planSalt: String = ""

  func withPlanSalt(_ salt: String) -> PairedPeer {
    var copy = self
    copy.planSalt = salt
    return copy
  }

  var peerPubkeyBytes: Data { Self.bytes(peerPubkey) }
  var transcriptBytes: Data { Self.bytes(transcript) }

  // Both strings were checked as hex of a fixed length when they were read or made.
  private static func bytes(_ hex: String) -> Data {
    var out = Data(capacity: hex.count / 2)
    var index = hex.startIndex
    while index < hex.endIndex {
      let next = hex.index(index, offsetBy: 2)
      if let byte = UInt8(hex[index..<next], radix: 16) { out.append(byte) }
      index = next
    }
    return out
  }
}

/// The part of a persona's sealed document that only native code writes: who this phone is
/// paired with and which vaults it recognises. The signing context is filled from here, never
/// from anything JavaScript sends, so a compromised app cannot add a vault the core would then
/// trust. Anything unreadable reads as nothing paired, which makes the core refuse more.
struct PairedRecord: Equatable {
  var peer: PairedPeer?
  var vaults: [VaultPin]
  /// This persona's share of the install's alert filter, in base64. The core removes exactly these
  /// entries when the share is replaced, so a list JavaScript could choose would let it strip
  /// another persona's entries out of the shared filter and mute that persona's alerts.
  var filterInserts: String = ""
  /// The `VaultPin.key` of the one pin whose vault has not been checked on the chain yet, or empty.
  var provisional: String = ""

  static let empty = PairedRecord(peer: nil, vaults: [])

  /// A full list takes no new pin. Dropping an old one to make room would silently stop this phone
  /// recognising a vault that may still hold funds, so the new one is refused instead.
  func withVault(_ pin: VaultPin) throws -> PairedRecord {
    if vaults.contains(where: { $0.key == pin.key }) { return self }
    guard vaults.count < Self.maxVaults else { throw PairFailure(code: .vaultsFull) }
    return PairedRecord(peer: peer, vaults: vaults + [pin], filterInserts: filterInserts)
  }

  /// A pin for a vault that has not been checked on the chain yet. There is one per pairing: a new
  /// attempt takes the place of the one before it, because only a vault that never passed the check
  /// is replaced, so abandoned setups cannot fill the list. A pin that already passed is never
  /// replaced, and a full list of such pins still refuses a new one.
  func withProvisional(_ pin: VaultPin) throws -> PairedRecord {
    if vaults.contains(where: { $0.key == pin.key }) { return self }
    let kept = provisional.isEmpty ? vaults : vaults.filter { $0.key != provisional }
    guard kept.count < Self.maxVaults else { throw PairFailure(code: .vaultsFull) }
    return PairedRecord(peer: peer, vaults: kept + [pin], filterInserts: filterInserts, provisional: pin.key)
  }

  /// The vault passed the chain check, so its pin stays for good and its plan salt is spent.
  func promoted(_ key: String) -> PairedRecord {
    guard !provisional.isEmpty, provisional.lowercased() == key.lowercased() else { return self }
    return PairedRecord(peer: peer?.withPlanSalt(""), vaults: vaults, filterInserts: filterInserts)
  }

  /// The setup failed or was abandoned: the unchecked pin and the plan salt go, a checked pin never does.
  func abandoned() -> PairedRecord {
    let kept = provisional.isEmpty ? vaults : vaults.filter { $0.key != provisional }
    return PairedRecord(peer: peer?.withPlanSalt(""), vaults: kept, filterInserts: filterInserts)
  }

  private static let section = "native"
  static let maxVaults = 8

  /// 256 hashes of 32 bytes in base64 is 10 924 characters; a little room, no more.
  static let maxInsertsChars = 11_000

  private static func isBase64(_ text: String) -> Bool {
    guard text.count <= maxInsertsChars else { return false }
    let body = text.reversed().drop(while: { $0 == "=" })
    return text.count - body.count <= 2
      && body.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "+" || $0 == "/") }
  }

  /// The base64 inserts to take out of the filter. The sealed ones win. A store from before they
  /// moved here still has them among the app's own fields, and those are read once, by this side
  /// from the stored document, so a later request from the app cannot choose them.
  static func previousInserts(_ document: Data?) -> String {
    guard let root = parse(document) else { return "" }
    if let sealed = (root[section] as? [String: Any])?["filterInserts"] as? String, !sealed.isEmpty {
      return sealed
    }
    let legacy = (root["persona"] as? [String: Any])?["filterInserts"] as? String ?? ""
    return isBase64(legacy) ? legacy : ""
  }

  /// For deciding what to sign: anything unreadable reads as nothing paired, so the core refuses more.
  static func read(_ document: Data?) -> PairedRecord {
    (try? readStrict(document)) ?? .empty
  }

  /// For changing the record: a native section that exists but cannot be read is an error, because
  /// treating it as empty and writing back would wipe the peer and every pin.
  static func readStrict(_ document: Data?) throws -> PairedRecord {
    guard let root = parse(document), let raw = root[section] else { return .empty }
    guard let native = raw as? [String: Any], let record = decode(native) else {
      throw PairedRecordUnreadable()
    }
    return record
  }

  static func write(_ document: Data?, _ record: PairedRecord) -> Data {
    // The store starts as an empty CBOR map; the app's own reader takes the version tag as its
    // sign of a document it wrote.
    var root = parse(document) ?? ["v": 1]
    root[section] = encode(record)
    return serialise(root) ?? Data()
  }

  /// The document the app wants to store, with its own claim to the native section replaced by
  /// what is stored. Anything that is not a JSON object is refused: written as it is, it would
  /// leave the stored document without a native section and the next read would see a phone
  /// that is paired with nobody.
  static func carryOver(stored: Data?, incoming: Data) throws -> Data {
    guard var root = parse(incoming) else { throw UnreadableDocument() }
    let kept = parse(stored)?[section] as? [String: Any]
    root.removeValue(forKey: section)
    if let kept { root[section] = kept }
    guard let merged = serialise(root) else { throw UnreadableDocument() }
    return merged
  }

  private static func parse(_ document: Data?) -> [String: Any]? {
    guard let document, !document.isEmpty else { return nil }
    return (try? JSONSerialization.jsonObject(with: document)) as? [String: Any]
  }

  private static func serialise(_ root: [String: Any]) -> Data? {
    try? JSONSerialization.data(withJSONObject: root, options: [.sortedKeys])
  }

  private static func decode(_ native: [String: Any]) -> PairedRecord? {
    let list = native["vaults"] as? [[String: Any]] ?? []
    guard native["vaults"] == nil || native["vaults"] is [Any], list.count <= maxVaults else { return nil }
    var vaults: [VaultPin] = []
    for entry in list {
      guard let chain = number(entry["chainId"]), let safe = address(entry["safe"]),
        let delay = address(entry["delay"]), let canceller = address(entry["canceller"])
      else { return nil }
      guard let guardian = entry["guardian"] == nil ? VaultPin.noGuardian : address(entry["guardian"]) else { return nil }
      vaults.append(VaultPin(chainId: chain, safe: safe, delay: delay, canceller: canceller, guardian: guardian))
    }
    var peer: PairedPeer?
    if let raw = native["peer"] {
      guard let entry = raw as? [String: Any], let role = (entry["role"] as? String).flatMap(PairedRole.init(rawValue:)),
        let own = address(entry["own"]), let other = address(entry["peer"]),
        let label = entry["peerLabel"] as? String, let chain = number(entry["chainId"]),
        let cooldown = number(entry["cooldownSecs"]).flatMap({ UInt32(exactly: $0) }),
        let expiration = number(entry["expirationSecs"]).flatMap({ UInt32(exactly: $0) }),
        let created = number(entry["createdAt"]),
        let account = number(entry["account"]).flatMap({ UInt32(exactly: $0) }), account < 0x8000_0000,
        let pubkey = (entry["peerPubkey"] as? String).flatMap({ matches($0, publicKeyPattern) }),
        let transcript = (entry["transcript"] as? String).flatMap({ matches($0, hashPattern) }),
        let planSalt = optionalHash(entry["planSalt"])
      else { return nil }
      peer = PairedPeer(
        role: role, own: own, peer: other, peerLabel: label, chainId: chain, cooldownSecs: cooldown,
        expirationSecs: expiration, createdAt: created, account: account, peerPubkey: pubkey,
        transcript: transcript, planSalt: planSalt)
    }
    let inserts = native["filterInserts"] as? String ?? ""
    guard native["filterInserts"] == nil || native["filterInserts"] is String, isBase64(inserts) else { return nil }
    let provisional = native["provisional"] as? String ?? ""
    guard native["provisional"] == nil || native["provisional"] is String,
      provisional.isEmpty || vaults.contains(where: { $0.key == provisional })
    else { return nil }
    return PairedRecord(peer: peer, vaults: vaults, filterInserts: inserts, provisional: provisional)
  }

  private static func encode(_ record: PairedRecord) -> [String: Any] {
    var native: [String: Any] = [
      "vaults": record.vaults.map {
        ["chainId": String($0.chainId), "safe": $0.safe, "delay": $0.delay, "canceller": $0.canceller, "guardian": $0.guardian]
      }
    ]
    if let peer = record.peer {
      var entry: [String: Any] = [
        "role": peer.role.rawValue, "own": peer.own, "peer": peer.peer, "peerLabel": peer.peerLabel,
        "chainId": String(peer.chainId), "cooldownSecs": String(peer.cooldownSecs),
        "expirationSecs": String(peer.expirationSecs), "createdAt": String(peer.createdAt),
        "account": String(peer.account), "peerPubkey": peer.peerPubkey, "transcript": peer.transcript,
      ]
      if !peer.planSalt.isEmpty { entry["planSalt"] = peer.planSalt }
      native["peer"] = entry
    }
    if !record.filterInserts.isEmpty { native["filterInserts"] = record.filterInserts }
    if !record.provisional.isEmpty { native["provisional"] = record.provisional }
    return native
  }

  private static let publicKeyPattern = "^0[23][0-9a-f]{64}$"
  private static let hashPattern = "^[0-9a-f]{64}$"

  /// Absent or empty means no salt; anything else must be a 32-byte hash in hex.
  private static func optionalHash(_ value: Any?) -> String? {
    guard let value else { return "" }
    guard let text = value as? String else { return nil }
    return text.isEmpty ? "" : matches(text, hashPattern)
  }

  private static func matches(_ text: String, _ pattern: String) -> String? {
    text.range(of: pattern, options: .regularExpression) != nil ? text : nil
  }

  // Amounts and ids travel as decimal strings so no value ever passes through a double.
  private static func number(_ value: Any?) -> UInt64? {
    guard let text = value as? String, (1...20).contains(text.count),
      text.allSatisfy({ $0.isASCII && $0.isNumber })
    else { return nil }
    return UInt64(text)
  }

  private static func address(_ value: Any?) -> String? {
    guard let text = value as? String, text.count == 42, text.hasPrefix("0x"),
      text.dropFirst(2).allSatisfy({ $0.isASCII && $0.isHexDigit })
    else { return nil }
    return text
  }
}
