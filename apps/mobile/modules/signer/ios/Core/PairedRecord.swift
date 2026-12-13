import Foundation

/// A vault the core may recognise when it decides what this slot is allowed to sign.
///
/// `guardian` and `owner` are the two accounts recorded when the vault was paired. The zero address
/// stands for no guardian, which the core matches against nothing, so such a pin refuses guardian
/// requests. A guardian co-signs a release only for the owner it is paired with.
struct VaultPin: Equatable {
  static let noGuardian = "0x0000000000000000000000000000000000000000"

  let chainId: UInt64
  let safe: String
  let delay: String
  let canceller: String
  var guardian: String
  var owner: String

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

  /// A guardian restored from its recovery words never exchanged keys with the main phone, so its pairing holds
  /// these all-zero values. No signature can be checked against them, which keeps every request that needs the
  /// main phone closed until the two phones pair again.
  static let restoredPubkey = "02" + String(repeating: "00", count: 32)
  static let restoredTranscript = String(repeating: "00", count: 32)

  func withPlanSalt(_ salt: String) -> PairedPeer {
    var copy = self
    copy.planSalt = salt
    return copy
  }

  var peerPubkeyBytes: Data { Self.bytes(peerPubkey) }
  var transcriptBytes: Data { Self.bytes(transcript) }

  // Both strings were checked as lowercase hex of a fixed length when they were read or made; the decoder
  // refuses anything else, so a sign or a capital letter cannot turn into a byte here.
  private static func bytes(_ hex: String) -> Data { Hex.decode(hex) ?? Data() }
}

/// Vault keys are normalised to lower case, but callers may hand one back in any case.
private func sameKey(_ a: String, _ b: String) -> Bool {
  a.lowercased() == b.lowercased()
}

/// An earlier guardian replacement for the same Safe step, with whether the old guardian co-signed it.
struct StagedAttempt: Equatable {
  let pin: VaultPin
  let cosigned: Bool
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
  /// The `VaultPin.key`s of the pins whose vault has not been checked on the chain yet.
  var provisional: [String] = []
  /// What the pin of one checked vault becomes once the guardian replacement this phone signed has run
  /// on the chain, or nil. It is written before signing and applied only by `replaced`, so a replacement
  /// that was never confirmed leaves the old guardian in place.
  var replacement: VaultPin?
  /// The pairing made with the guardian that is to take over, on a main phone. The pairing in force stays `peer`
  /// until `replaced` confirms the chain holds the new guardian, because the old guardian is still the one that
  /// has to co-sign the replacement itself.
  var successor: PairedPeer?
  /// Main phone: the old guardian's signature for the staged replacement has been accepted. Without it the
  /// chain cannot show the replacement, so nothing that claims it did is believed.
  var cosigned: Bool = false
  /// The Safe step `replacement` was staged for, decimal. Attempts for the same step share it.
  var stagedNonce: String = ""
  /// Earlier attempts for the same Safe step as `replacement`. Each carries its own salt, a reverted attempt does
  /// not use the step up, and signatures of an earlier one stay valid, so any of them can be what the chain ends
  /// up showing.
  var superseded: [StagedAttempt] = []

  static let empty = PairedRecord(peer: nil, vaults: [])

  /// A pairing for the next guardian; a newer one takes the place of an older one that was never used.
  func withSuccessor(_ pairing: PairedPeer) -> PairedRecord {
    var next = self
    next.successor = pairing
    return next
  }

  /// A full list takes no new pin. Dropping an old one to make room would silently stop this phone
  /// recognising a vault that may still hold funds, so the new one is refused instead.
  func withVault(_ pin: VaultPin) throws -> PairedRecord {
    if vaults.contains(where: { sameKey($0.key, pin.key) }) { return self }
    guard vaults.count < Self.maxVaults else { throw PairFailure(code: .vaultsFull) }
    var next = self
    next.vaults = vaults + [pin]
    return next
  }

  func isProvisional(_ key: String) -> Bool {
    provisional.contains { sameKey($0, key) }
  }

  /// A pin for a vault that has not been checked on the chain yet. The main phone keeps one: a new attempt takes
  /// the place of the one before it, so abandoned setups cannot fill the list. A guardian keeps every one it was
  /// given, because each came in a plan the paired main phone signed and the vault may be deployed already;
  /// dropping it would leave a vault the guardian can no longer cancel for. Only when the list is full does the
  /// oldest unchecked pin make room, so a few abandoned setups cannot lock the guardian out. A pin that already
  /// passed is never replaced, and a list full of such pins refuses a new one.
  func withProvisional(_ pin: VaultPin) throws -> PairedRecord {
    if vaults.contains(where: { sameKey($0.key, pin.key) }) { return self }
    var next = self
    if peer?.role != .guardian {
      let kept = vaults.filter { !isProvisional($0.key) }
      guard kept.count < Self.maxVaults else { throw PairFailure(code: .vaultsFull) }
      next.vaults = kept + [pin]
      next.provisional = [pin.key]
      return next
    }
    var kept = vaults
    var marks = provisional
    while kept.count >= Self.maxVaults {
      guard let oldest = marks.first else { throw PairFailure(code: .vaultsFull) }
      kept = kept.filter { !sameKey($0.key, oldest) }
      marks.removeFirst()
    }
    next.vaults = kept + [pin]
    next.provisional = marks + [pin.key]
    return next
  }

  /// The vault passed the chain check, so its pin stays for good and its plan salt is spent.
  func promoted(_ key: String) -> PairedRecord {
    guard isProvisional(key) else { return self }
    var next = self
    next.provisional = provisional.filter { !sameKey($0, key) }
    next.peer = peer?.withPlanSalt("")
    return next
  }

  /// Stages the pin a vault takes after a guardian replacement signed for Safe step `nonce`; only a vault that
  /// passed the chain check qualifies. A new step starts afresh. Another attempt for the same step is kept beside
  /// the earlier ones, up to `maxAttempts`, and the one after that is refused.
  func withReplacement(_ pin: VaultPin, nonce: String) throws -> PairedRecord {
    guard let current = vaults.first(where: { sameKey($0.key, pin.key) && !isProvisional($0.key) }),
      current.delay.lowercased() == pin.delay.lowercased(), current.owner.lowercased() == pin.owner.lowercased()
    else { throw PairFailure(code: .planMismatch) }
    let staged = VaultPin(
      chainId: pin.chainId, safe: current.safe, delay: pin.delay, canceller: pin.canceller, guardian: pin.guardian,
      owner: pin.owner)
    var next = self
    next.replacement = staged
    next.cosigned = false
    guard let previous = replacement, sameKey(previous.key, staged.key), stagedNonce == nonce else {
      next.stagedNonce = nonce
      next.superseded = []
      return next
    }
    // The same attempt staged again, as after a wrong PIN.
    if sameKey(previous.canceller, staged.canceller) { return next }
    let earlier =
      superseded.filter { !sameKey($0.pin.canceller, staged.canceller) } + [StagedAttempt(pin: previous, cosigned: cosigned)]
    guard earlier.count < Self.maxAttempts else { throw PairFailure(code: .attemptsExhausted) }
    next.superseded = earlier
    return next
  }

  /// Every pin staged for the vault `key`: the latest attempt first, then the earlier ones for the same step.
  func stagedFor(_ key: String) -> [VaultPin] {
    guard let latest = replacement, sameKey(latest.key, key) else { return [] }
    return [latest] + superseded.map(\.pin)
  }

  /// The attempt whose canceller the chain shows becomes the staged one, with the co-signature it had.
  func choosing(_ canceller: String) -> PairedRecord {
    guard let latest = replacement, !sameKey(latest.canceller, canceller),
      let other = superseded.first(where: { sameKey($0.pin.canceller, canceller) })
    else { return self }
    var next = self
    next.replacement = other.pin
    next.cosigned = other.cosigned
    next.superseded = []
    return next
  }

  /// The old guardian's signature for the transaction of `key` arrived; it counts only for the staged replacement's vault.
  func withCosigned(_ key: String) -> PairedRecord {
    guard let staged = replacement, sameKey(staged.key, key) else { return self }
    var next = self
    next.cosigned = true
    return next
  }

  /// The chain shows the staged pin's guardian and canceller on the vault, which the caller has checked against the
  /// staged pin itself. Applied only when the old guardian co-signed and the pairing with the new guardian is the
  /// one this phone holds beside the pairing in force; anything else changes nothing.
  func replaced(_ key: String) -> PairedRecord {
    guard let staged = replacement, sameKey(staged.key, key), cosigned,
      // The pairing with the new guardian takes over with the pin; without one this phone could not
      // reach the guardian the vault now needs.
      let taking = successor, taking.peer.lowercased() == staged.guardian.lowercased()
    else { return self }
    var next = self
    next.vaults = vaults.map { sameKey($0.key, staged.key) ? staged : $0 }
    next.replacement = nil
    next.peer = taking.withPlanSalt("")
    next.successor = nil
    next.cosigned = false
    next.stagedNonce = ""
    next.superseded = []
    return next
  }

  /// On the guardian that was replaced: the chain shows the staged pin, which names the new guardian. The pin is
  /// kept with that guardian, so this phone no longer guards the vault and the core refuses to sign for it, while a
  /// claim that it was replaced cannot make this phone forget a vault it still guards.
  func handedOver(_ key: String) -> PairedRecord {
    guard let staged = replacement, sameKey(staged.key, key) else { return self }
    var next = self
    next.vaults = vaults.map { sameKey($0.key, staged.key) ? staged : $0 }
    next.replacement = nil
    next.stagedNonce = ""
    next.superseded = []
    return next
  }

  /// This phone stops recognising the vault; the chain is not touched. A staged replacement of it goes too.
  func forgotten(_ key: String) -> PairedRecord {
    var next = self
    next.vaults = vaults.filter { !sameKey($0.key, key) }
    next.provisional = provisional.filter { !sameKey($0, key) }
    if replacement.map { sameKey($0.key, key) } == true {
      next.replacement = nil
      next.cosigned = false
      next.stagedNonce = ""
      next.superseded = []
    }
    return next
  }

  /// The setup failed or was abandoned on the main phone: the unchecked pin and the plan salt go, a checked pin never does.
  func abandoned() -> PairedRecord {
    if peer?.role == .guardian { return self }
    var next = self
    next.vaults = vaults.filter { !isProvisional($0.key) }
    next.provisional = []
    next.peer = peer?.withPlanSalt("")
    return next
  }

  private static let section = "native"
  /// One pairing serves a few vaults, and the app rescans exactly this many addresses when it restores a phone,
  /// so a longer list would be a list the restore cannot find again.
  static let maxVaults = 4
  /// Guardian replacements kept for one Safe step: the latest and the ones before it.
  static let maxAttempts = 8

  /// 256 hashes of 32 bytes in base64 is 10 924 characters; a little room, no more.
  static let maxInsertsChars = 11_000

  private static func isBase64(_ text: String) -> Bool {
    guard text.count <= maxInsertsChars else { return false }
    let body = text.reversed().drop(while: { $0 == "=" })
    return text.count - body.count <= 2
      && body.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "+" || $0 == "/") }
  }

  /// The base64 inserts to take out of the filter, from the sealed section only: the app's own fields never choose them.
  static func previousInserts(_ document: Data?) -> String {
    guard let root = parse(document) else { return "" }
    return (root[section] as? [String: Any])?["filterInserts"] as? String ?? ""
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
    var entries: [[String: Any]] = []
    if let raw = native["vaults"] {
      guard let list = raw as? [Any] else { return nil }
      for item in list {
        guard let entry = item as? [String: Any] else { return nil }
        entries.append(entry)
      }
    }
    guard entries.count <= maxVaults else { return nil }
    var vaults: [VaultPin] = []
    for entry in entries {
      guard let known = vaultPin(entry) else { return nil }
      vaults.append(known)
    }
    var peer: PairedPeer?
    if let raw = native["peer"] {
      guard let entry = raw as? [String: Any], let decoded = peerOf(entry) else { return nil }
      peer = decoded
    }
    var successor: PairedPeer?
    if let raw = native["successor"] {
      guard let entry = raw as? [String: Any], let decoded = peerOf(entry) else { return nil }
      successor = decoded
    }
    var inserts = ""
    if let raw = native["filterInserts"] {
      guard let text = raw as? String, isBase64(text) else { return nil }
      inserts = text
    }
    var provisional: [String] = []
    if let raw = native["provisional"] {
      guard let list = raw as? [Any] else { return nil }
      for item in list {
        guard let key = item as? String, vaults.contains(where: { $0.key == key }) else { return nil }
        provisional.append(key)
      }
      guard Set(provisional).count == provisional.count else { return nil }
    }
    var staged: VaultPin?
    if let raw = native["replacement"] {
      guard let entry = raw as? [String: Any], let decoded = vaultPin(entry),
        vaults.contains(where: { $0.key == decoded.key })
      else { return nil }
      staged = decoded
    }
    var cosigned = false
    if let raw = native["cosigned"] {
      guard let flag = boolean(raw), !flag || staged != nil else { return nil }
      cosigned = flag
    }
    var stagedNonce = ""
    if let raw = native["stagedNonce"] {
      guard let text = raw as? String, text.isEmpty || matches(text, decimalPattern) != nil else { return nil }
      stagedNonce = text
    }
    var superseded: [StagedAttempt] = []
    if let raw = native["superseded"] {
      guard let list = raw as? [Any] else { return nil }
      for item in list {
        guard let entry = item as? [String: Any], let pin = vaultPin(entry) else { return nil }
        var flag = false
        if let rawFlag = entry["cosigned"] {
          guard let parsed = boolean(rawFlag) else { return nil }
          flag = parsed
        }
        superseded.append(StagedAttempt(pin: pin, cosigned: flag))
      }
      guard superseded.count < maxAttempts else { return nil }
      guard
        superseded.isEmpty
          || (staged.map { latest in
            superseded.allSatisfy { $0.pin.key == latest.key && $0.pin.canceller != latest.canceller }
          } ?? false)
      else { return nil }
    }
    return PairedRecord(
      peer: peer, vaults: vaults, filterInserts: inserts, provisional: provisional, replacement: staged,
      successor: successor, cosigned: cosigned, stagedNonce: stagedNonce, superseded: superseded)
  }

  /// Only a JSON true or false. A number reads as a boolean through the platform's own cast, which the other
  /// platform refuses, so the type is checked first.
  private static func boolean(_ value: Any) -> Bool? {
    guard let number = value as? NSNumber, CFGetTypeID(number) == CFBooleanGetTypeID() else { return nil }
    return number.boolValue
  }

  private static func peerOf(_ entry: [String: Any]) -> PairedPeer? {
    guard let role = (entry["role"] as? String).flatMap(PairedRole.init(rawValue:)),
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
    return PairedPeer(
      role: role, own: own, peer: other, peerLabel: label, chainId: chain, cooldownSecs: cooldown,
      expirationSecs: expiration, createdAt: created, account: account, peerPubkey: pubkey,
      transcript: transcript, planSalt: planSalt)
  }

  private static func peerJson(_ peer: PairedPeer) -> [String: Any] {
    var entry: [String: Any] = [
      "role": peer.role.rawValue, "own": peer.own, "peer": peer.peer, "peerLabel": peer.peerLabel,
      "chainId": String(peer.chainId), "cooldownSecs": String(peer.cooldownSecs),
      "expirationSecs": String(peer.expirationSecs), "createdAt": String(peer.createdAt),
      "account": String(peer.account), "peerPubkey": peer.peerPubkey, "transcript": peer.transcript,
    ]
    if !peer.planSalt.isEmpty { entry["planSalt"] = peer.planSalt }
    return entry
  }

  private static func vaultPin(_ entry: [String: Any]) -> VaultPin? {
    guard let chain = number(entry["chainId"]), let safe = address(entry["safe"]),
      let delay = address(entry["delay"]), let canceller = address(entry["canceller"]),
      let guardian = address(entry["guardian"]), let owner = address(entry["owner"])
    else { return nil }
    return VaultPin(chainId: chain, safe: safe, delay: delay, canceller: canceller, guardian: guardian, owner: owner)
  }

  private static func pinJson(_ pin: VaultPin) -> [String: Any] {
    [
      "chainId": String(pin.chainId), "safe": pin.safe, "delay": pin.delay, "canceller": pin.canceller,
      "guardian": pin.guardian, "owner": pin.owner,
    ]
  }

  private static func encode(_ record: PairedRecord) -> [String: Any] {
    var native: [String: Any] = [
      "vaults": record.vaults.map(pinJson)
    ]
    if let staged = record.replacement { native["replacement"] = pinJson(staged) }
    if record.cosigned { native["cosigned"] = true }
    if !record.stagedNonce.isEmpty { native["stagedNonce"] = record.stagedNonce }
    if !record.superseded.isEmpty {
      native["superseded"] = record.superseded.map { attempt -> [String: Any] in
        var entry = pinJson(attempt.pin)
        if attempt.cosigned { entry["cosigned"] = true }
        return entry
      }
    }
    if let peer = record.peer { native["peer"] = peerJson(peer) }
    if let successor = record.successor { native["successor"] = peerJson(successor) }
    if !record.filterInserts.isEmpty { native["filterInserts"] = record.filterInserts }
    if !record.provisional.isEmpty { native["provisional"] = record.provisional }
    return native
  }

  private static let publicKeyPattern = "^0[23][0-9a-f]{64}$"
  private static let hashPattern = "^[0-9a-f]{64}$"
  private static let decimalPattern = "^(?:0|[1-9][0-9]*)$"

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
