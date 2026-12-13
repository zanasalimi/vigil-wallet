import Foundation

/// Why a pairing step failed. A failure of the exchange itself ends the session. The raw values
/// are the snake case names JavaScript receives.
enum PairFailureCode: String {
  case notAvailable = "not_available", wrongOrder = "wrong_order", expired, failed
  case badLabel = "bad_label", badParams = "bad_params", sameKey = "same_key", badFrame = "bad_frame"
  case commitMismatch = "commit_mismatch", badSignature = "bad_signature", randomness, locked
  case `internal`
  // Text-frame errors, raised before the exchange sees the frame.
  case badPart = "bad_part", tooLarge = "too_large", incomplete, inconsistent
  case unknownVersion = "unknown_version", unknownKind = "unknown_kind", malformed
  case trailingData = "trailing_data"
  // The vault the main phone described is not the one these two keys agreed to pair for.
  case planMismatch = "plan_mismatch"
  // This phone already recognises as many vaults as it can hold.
  case vaultsFull = "vaults_full"
  case attemptsExhausted = "attempts_exhausted"

  var wire: String { rawValue }
}

struct PairFailure: Error, Equatable { let code: PairFailureCode }

/// What both phones build the vault with. The salt arrives later, in the vault plan frame.
struct PairingSettings: Equatable {
  let chainId: UInt64
  let cooldownSecs: UInt32
  let expirationSecs: UInt32
}

/// One exchange in progress, as plain Swift types. Closing it drops the nonces and the session.
protocol CorePairing: AnyObject {
  /// The text parts to show next; the same ones again while that step lasts.
  func frames() throws -> [String]
  /// Takes every part of the other phone's next frame. Throws `PairFailure`.
  func accept(_ parts: [String]) throws
  /// Six digits, once the other phone's frames have checked out.
  func code() throws -> String
  /// The user's answer to "do the codes match?". Only `true` yields the agreement.
  func confirm(_ matches: Bool) throws -> PairedPeer?
  func close()
}

/// A vault as the core computed it from the plan frame's parameters, never from a claim of the app.
struct PlannedVault: Equatable {
  let chainId: UInt64
  let owner: String
  let guardian: String
  let cooldownSecs: UInt32
  let expirationSecs: UInt32
  let safe: String
  let delay: String
  let canceller: String

  var pin: VaultPin {
    VaultPin(chainId: chainId, safe: safe, delay: delay, canceller: canceller, guardian: guardian, owner: owner)
  }
}

enum PairingRules {
  /// The vault a guardian may join: only the one the two paired keys and the agreed settings
  /// describe. Without this, a main phone could pair and then name any vault it likes.
  static func joinable(_ planned: PlannedVault, peer: PairedPeer) throws -> VaultPin {
    guard peer.role == .guardian else { throw PairFailure(code: .notAvailable) }
    let same =
      planned.owner.lowercased() == peer.peer.lowercased()
      && planned.guardian.lowercased() == peer.own.lowercased()
      && planned.chainId == peer.chainId && planned.cooldownSecs == peer.cooldownSecs
      && planned.expirationSecs == peer.expirationSecs
    guard same else { throw PairFailure(code: .planMismatch) }
    return planned.pin
  }

  /// The vault the main phone may sign the creation of: the one its own pairing agreed on, for this
  /// guardian, this owner account, this network and this waiting time. Whatever the app asks for is
  /// checked against what native code stored, so a compromised app cannot swap in a guardian the
  /// user never paired with. Returns the stored pairing, whose label the sheet shows.
  static func creatable(_ create: VaultCreateData, chainId: UInt64, peer: PairedPeer?) throws -> PairedPeer {
    guard let peer, peer.role == .main else { throw PairFailure(code: .notAvailable) }
    let same =
      create.guardian.lowercased() == peer.peer.lowercased()
      && create.owner.lowercased() == peer.own.lowercased()
      && chainId == peer.chainId && create.cooldownSecs == peer.cooldownSecs
      // The salt fixes the vault's addresses. The guardian pinned the vault of the salt this phone
      // showed, so any other salt would deploy a vault the guardian cannot cancel from.
      && !peer.planSalt.isEmpty && peer.planSalt == create.salt.hexString
    guard same else { throw PairFailure(code: .planMismatch) }
    return peer
  }

  /// The guardian replacement this phone may sign, on either side of it. The vault, its owners and its modules
  /// come from the pin and the pairings native code stored, so the app can only name the new guardian and the
  /// order the Safe lists owners and modules in, which a stored record cannot know. A pin that has not passed
  /// the chain check is not a vault to change.
  ///
  /// The old owner set is the main account and the guardian the pin recorded, never what the newest pairing says:
  /// the new guardian pairs first, and its pairing must not stand in for the one being replaced.
  static func replaceable(_ replace: ReplaceGuardianData, chainId: UInt64, record: PairedRecord) throws -> ReplaceGuardianData {
    guard let peer = record.peer, chainId == peer.chainId else { throw PairFailure(code: .notAvailable) }
    guard
      let pin = record.vaults.first(where: {
        $0.chainId == chainId && $0.safe.lowercased() == replace.config.safe.lowercased()
          && !record.isProvisional($0.key)
      })
    else { throw PairFailure(code: .planMismatch) }
    // Which side this phone is decides how the replacement is built, so a request cannot choose it: the owner
    // builds its own, the guardian only accepts the one it was sent.
    guard (peer.role == .guardian) == (replace.proposed != nil) else { throw PairFailure(code: .planMismatch) }
    let owner: String
    let guardian: String
    switch peer.role {
    case .main:
      owner = peer.own
      guardian = try mainReplacing(replace, peer: peer, successor: record.successor, pin: pin)
    case .guardian:
      owner = peer.peer
      guardian = try guardianReplacing(replace, peer: peer, pin: pin)
    }
    let config = VaultConfigData(
      safe: pin.safe, delay: pin.delay, canceller: pin.canceller, owner: owner, guardian: guardian,
      cooldownSecs: peer.cooldownSecs, expirationSecs: peer.expirationSecs)
    return ReplaceGuardianData(
      config: config, owners: try inOrderOf(replace.owners, stored: [owner, guardian]),
      modules: try inOrderOf(replace.modules, stored: [pin.delay, pin.canceller]),
      newGuardian: replace.newGuardian, safeNonce: replace.safeNonce, proposed: replace.proposed)
  }

  /// Main phone: the guardian in force, which the pin must record, and the new one must be the one that paired for it.
  private static func mainReplacing(
    _ replace: ReplaceGuardianData, peer: PairedPeer, successor: PairedPeer?, pin: VaultPin
  ) throws -> String {
    guard let successor else { throw PairFailure(code: .notAvailable) }
    let sameAccount =
      successor.role == .main && successor.account == peer.account
      && successor.own.lowercased() == peer.own.lowercased() && successor.chainId == peer.chainId
      && successor.cooldownSecs == peer.cooldownSecs && successor.expirationSecs == peer.expirationSecs
    let recorded =
      pin.guardian.lowercased() == peer.peer.lowercased() && pin.guardian.lowercased() != VaultPin.noGuardian
    let newOne = replace.newGuardian.lowercased()
    let fresh =
      newOne == successor.peer.lowercased() && newOne != pin.guardian.lowercased()
      && newOne != peer.own.lowercased()
    guard sameAccount, recorded, fresh else { throw PairFailure(code: .planMismatch) }
    return pin.guardian
  }

  /// Guardian being replaced: it must be the guardian the pin records, and the new one cannot be itself or the owner.
  private static func guardianReplacing(_ replace: ReplaceGuardianData, peer: PairedPeer, pin: VaultPin) throws -> String {
    let newOne = replace.newGuardian.lowercased()
    guard pin.guardian.lowercased() == peer.own.lowercased(), newOne != peer.own.lowercased(),
      newOne != peer.peer.lowercased(), newOne != VaultPin.noGuardian
    else { throw PairFailure(code: .planMismatch) }
    return peer.own
  }

  /// The stored addresses, listed as `theirs` lists them; anything that is not the same set is refused.
  private static func inOrderOf(_ theirs: [String], stored: [String]) throws -> [String] {
    let sameSet =
      theirs.count == stored.count
      && stored.allSatisfy { address in theirs.filter { $0.lowercased() == address.lowercased() }.count == 1 }
    guard sameSet else { throw PairFailure(code: .planMismatch) }
    return theirs.compactMap { item in stored.first { $0.lowercased() == item.lowercased() } }
  }
}

/// Where the agreement and the pins are kept: the open persona's sealed document.
protocol PairedStore: AnyObject {
  func read() throws -> PairedRecord
  func write(_ record: PairedRecord) throws
}

/// Drives one pairing at a time and writes what it learns into the persona's store. The
/// agreement is stored only after both users confirmed the code; the vault pin is stored only
/// from the core's own computation of a plan that matches that agreement.
final class PairingFlow {
  private let start: (PairedRole, UInt32, String, PairingSettings?) throws -> CorePairing
  private let store: PairedStore
  /// The vault a plan frame describes, once its signature checks out against the stored pairing.
  private let plan: (PairedPeer, [String]) throws -> PlannedVault
  /// The plan frame for the stored pairing, signed by the account that made it.
  private let signPlan: (PairedPeer, Data) throws -> [String]
  /// The frame that hands a vault to the guardian of the stored pairing, signed by the account that made it.
  private let signMove: (PairedPeer, VaultPin) throws -> [String]
  /// Whether the core accepts the raw results of its reads as this vault on this network. The app only carries the
  /// bytes; the verdict is the core's. Without a core nothing holds.
  private let holds: (UInt64, VaultConfigData, [Data]) -> Bool
  /// The address of this phone's derived account, which a recovered vault must name as its owner.
  private let ownerOf: (UInt32) throws -> String
  private var current: CorePairing?
  /// The exchange in progress pairs the guardian that is to take over, not the first guardian.
  private var replacing = false

  /// The expiration every vault of this app is built with; a vault found again from the chain is read against it.
  static let recoveredExpirationSecs: UInt32 = 604_800

  init(
    begin: @escaping (PairedRole, UInt32, String, PairingSettings?) throws -> CorePairing,
    store: PairedStore, plan: @escaping (PairedPeer, [String]) throws -> PlannedVault,
    signPlan: @escaping (PairedPeer, Data) throws -> [String],
    signMove: @escaping (PairedPeer, VaultPin) throws -> [String] = { _, _ in throw PairFailure(code: .notAvailable) },
    holds: @escaping (UInt64, VaultConfigData, [Data]) -> Bool = { _, _, _ in false },
    ownerOf: @escaping (UInt32) throws -> String = { _ in throw PairFailure(code: .notAvailable) }
  ) {
    self.start = begin
    self.store = store
    self.plan = plan
    self.signPlan = signPlan
    self.signMove = signMove
    self.holds = holds
    self.ownerOf = ownerOf
  }

  func begin(role: PairedRole, account: UInt32, label: String, settings: PairingSettings?) throws {
    cancel()
    current = try start(role, account, label, settings)
  }

  /// Main phone: pairs the guardian that is to take over a vault. The account and the settings are those of the pairing
  /// in force, which the app cannot change, so the new guardian is paired for the same vault terms. The result is kept
  /// beside that pairing; the old guardian is still the one to co-sign the replacement.
  func beginReplacement(label: String) throws {
    let record = try store.read()
    let hasCheckedVault = record.vaults.contains { !record.isProvisional($0.key) }
    guard let peer = record.peer, peer.role == .main, hasCheckedVault else { throw PairFailure(code: .notAvailable) }
    cancel()
    current = try start(
      .main, peer.account, label,
      PairingSettings(chainId: peer.chainId, cooldownSecs: peer.cooldownSecs, expirationSecs: peer.expirationSecs))
    replacing = true
  }

  func frames() throws -> [String] { try step { try $0.frames() } }

  func accept(_ parts: [String]) throws { try step { try $0.accept(parts) } }

  /// The user's answer about the six digits. The digits go to `show` and nowhere else: this class
  /// has no call that returns them or confirms for the user, so the app can neither read them nor
  /// say they match. Nil when the user said the codes differ or walked away; the exchange is over
  /// either way.
  func compare(_ show: @escaping (String) async -> Bool) async throws -> PairedPeer? {
    let digits = try step { try $0.code() }
    let matches = await show(digits)
    return try confirm(matches)
  }

  private func confirm(_ matches: Bool) throws -> PairedPeer? {
    let forSuccessor = replacing
    let peer = try step { try $0.confirm(matches) }
    cancel()
    guard let peer else { return nil }
    let record = try store.read()
    if !forSuccessor {
      // A pairing with someone else would strand every checked vault: the guardian refuses releases for an owner it
      // is not paired with, and the main phone has no way left to reach the guardian its pins name. The way to change
      // guardian is the replacement; the same counterparty pairing again, for example on a restored phone, is fine.
      if let held = record.peer, held.peer.lowercased() != peer.peer.lowercased(),
        record.vaults.contains(where: { !record.isProvisional($0.key) })
      {
        throw PairFailure(code: .notAvailable)
      }
      var next = record
      next.peer = peer
      try store.write(next)
      return peer
    }
    // The same phone again is no replacement; saying so now spares the user the rest of the flow.
    if peer.peer.lowercased() == record.peer?.peer.lowercased() { throw PairFailure(code: .sameKey) }
    try store.write(record.withSuccessor(peer))
    return peer
  }

  /// Guardian side: the plan frame names the vault; it is pinned only if it fits the agreement.
  func join(_ parts: [String]) throws -> VaultPin {
    guard let peer = try store.read().peer else { throw PairFailure(code: .notAvailable) }
    let pin = try PairingRules.joinable(try plan(peer, parts), peer: peer)
    try store.write(try store.read().withProvisional(pin))
    return pin
  }

  /// Main side: the frame that tells the guardian which vault to join. Everything in it except the
  /// salt comes from the pairing this phone stored, and it is signed over that pairing, so neither
  /// the app nor anyone who copies the frame can put a different vault in front of the guardian.
  /// The salt is kept with the pairing: the creation is signed only with it.
  func plan(salt: Data) throws -> [String] {
    var record = try store.read()
    guard let peer = record.peer, peer.role == .main else { throw PairFailure(code: .notAvailable) }
    let frames = try signPlan(peer, salt)
    record.peer = peer.withPlanSalt(salt.hexString)
    try store.write(record)
    return frames
  }

  /// Main side, after a guardian replacement: the frame that puts the vault in front of the new guardian. Only a
  /// vault whose checked pin names the guardian this phone is now paired with is handed over, so the frame cannot
  /// carry a vault the pin does not record or a guardian other than the paired one.
  func moveFrame(chainId: UInt64, safe: String) throws -> [String] {
    let record = try store.read()
    guard let peer = record.peer, peer.role == .main, peer.chainId == chainId else {
      throw PairFailure(code: .notAvailable)
    }
    let key = Self.keyOf(chainId, safe)
    guard let pin = record.vaults.first(where: { $0.key.lowercased() == key.lowercased() && !record.isProvisional($0.key) }),
      pin.guardian.lowercased() == peer.peer.lowercased()
    else { throw PairFailure(code: .planMismatch) }
    return try signMove(peer, pin)
  }

  /// Main side: the vault this phone is about to sign the creation of is one it must recognise, but
  /// only provisionally, until `verified` says the chain holds it as planned.
  func pinOwn(_ planned: PlannedVault) throws {
    try store.write(try store.read().withProvisional(planned.pin))
  }

  /// The app's reads of the vault show it as planned; the pin is kept for good only if the core agrees. What the app
  /// claims about the chain is never enough: the core checks the bytes against the pin this phone stored. A vault
  /// that is no longer unchecked passes again without a change, so a retry is harmless.
  func verified(chainId: UInt64, safe: String, snapshot: [Data]) throws {
    let record = try store.read()
    let key = Self.keyOf(chainId, safe)
    guard let pin = record.vaults.first(where: { $0.key.lowercased() == key.lowercased() }) else {
      throw PairFailure(code: .planMismatch)
    }
    guard holds(chainId, try configOf(pin, record.peer), snapshot) else { throw PairFailure(code: .planMismatch) }
    let next = record.promoted(key)
    if next != record { try store.write(next) }
  }

  /// This phone is about to sign a guardian replacement: the pin the vault will have is staged, not applied.
  func stageReplacement(_ after: VaultPin, nonce: String) throws {
    try store.write(try store.read().withReplacement(after, nonce: nonce))
  }

  /// The app's reads show the vault as the staged pin says it will be once the replacement has run; the core
  /// confirms that against the staged pin, and the staged pin is applied. On the main phone the old guardian's
  /// signature must have arrived as well, because without it the replacement cannot have run. A retry after the
  /// pin was applied succeeds when the reads match the pin now held.
  func replaced(chainId: UInt64, safe: String, snapshot: [Data]) throws {
    let record = try store.read()
    let key = Self.keyOf(chainId, safe)
    // Several attempts can be signed for one Safe step and any of them can be the one that ran, so the chain
    // decides which staged pin applies.
    let candidates = record.stagedFor(key)
    var staged: VaultPin?
    for candidate in candidates {
      if holds(chainId, try configOf(candidate, record.peer), snapshot) {
        staged = candidate
        break
      }
    }
    if !candidates.isEmpty && staged == nil { throw PairFailure(code: .planMismatch) }
    let held = record.vaults.first { $0.key.lowercased() == key.lowercased() && !record.isProvisional($0.key) }
    guard let target = staged ?? held else { throw PairFailure(code: .planMismatch) }
    if staged == nil, !holds(chainId, try configOf(target, record.peer), snapshot) {
      throw PairFailure(code: .planMismatch)
    }
    guard let staged else {
      // A guardian whose own address the pin still names has not been replaced, whatever the reads show.
      if let held = record.peer, held.role == .guardian, target.guardian.lowercased() == held.own.lowercased() {
        throw PairFailure(code: .planMismatch)
      }
      return
    }
    // The guardian that was replaced no longer guards the vault; the main phone takes the new pairing with the pin.
    let chosen = record.choosing(staged.canceller)
    let next = record.peer?.role == .guardian ? chosen.handedOver(key) : chosen.replaced(key)
    if next == record { throw PairFailure(code: .planMismatch) }
    try store.write(next)
  }

  /// A vault found again from the seed alone. The core must accept the reads as exactly this vault with the owner
  /// and `guardian`; then the guardian is vouched for, either by the pairing this phone holds with it or by the user
  /// in `confirm`, a window the app cannot answer. Only then is it pinned, so the core applies its vault rules to it.
  /// Returns nil when the user did not confirm.
  func recovered(
    chainId: UInt64, account: UInt32, safe: String, delay: String, canceller: String, guardian: String,
    cooldownSecs: UInt32, snapshot: [Data], confirm: (String) async -> Bool
  ) async throws -> VaultPin? {
    let record = try store.read()
    let peer = record.peer
    if peer?.role == .guardian { throw PairFailure(code: .notAvailable) }
    let owner = try ownerOf(account)
    let pin = VaultPin(chainId: chainId, safe: safe, delay: delay, canceller: canceller, guardian: guardian, owner: owner)
    let config = VaultConfigData(
      safe: safe, delay: delay, canceller: canceller, owner: owner, guardian: guardian, cooldownSecs: cooldownSecs,
      expirationSecs: Self.recoveredExpirationSecs)
    guard holds(chainId, config, snapshot) else { throw PairFailure(code: .planMismatch) }
    if let known = record.vaults.first(where: { $0.key.lowercased() == pin.key.lowercased() }) {
      guard known.guardian.lowercased() == guardian.lowercased(), known.owner.lowercased() == owner.lowercased() else {
        throw PairFailure(code: .planMismatch)
      }
      return known
    }
    let paired = peer.map { $0.peer.lowercased() == guardian.lowercased() && $0.own.lowercased() == owner.lowercased() } ?? false
    if !paired, !(await confirm(guardian)) { return nil }
    try store.write(try store.read().withVault(pin))
    return pin
  }

  /// The guardian phone restored from its own words. This phone's derived account is the guardian; the owner is the
  /// other key of the vault, and the core must accept the reads as exactly that vault. The user then vouches for the
  /// owner's address in `confirm`, because nothing else here can: the pairing with the main phone did not survive.
  /// What is stored is the pin and a pairing that carries the terms but no keys, so stopping a withdrawal works and
  /// anything that needs the main phone's signature stays closed. Returns nil when the user did not confirm.
  func recoveredAsGuardian(
    chainId: UInt64, safe: String, delay: String, canceller: String, owner: String, cooldownSecs: UInt32,
    snapshot: [Data], confirm: (String) async -> Bool
  ) async throws -> VaultPin? {
    let record = try store.read()
    let peer = record.peer
    if peer?.role == .main { throw PairFailure(code: .notAvailable) }
    let own = try ownerOf(0)
    if owner.lowercased() == own.lowercased() { throw PairFailure(code: .planMismatch) }
    if let peer, peer.own.lowercased() != own.lowercased() || peer.peer.lowercased() != owner.lowercased() {
      throw PairFailure(code: .planMismatch)
    }
    let pin = VaultPin(chainId: chainId, safe: safe, delay: delay, canceller: canceller, guardian: own, owner: owner)
    let config = VaultConfigData(
      safe: safe, delay: delay, canceller: canceller, owner: owner, guardian: own, cooldownSecs: cooldownSecs,
      expirationSecs: Self.recoveredExpirationSecs)
    guard holds(chainId, config, snapshot) else { throw PairFailure(code: .planMismatch) }
    if let known = record.vaults.first(where: { $0.key.lowercased() == pin.key.lowercased() }) {
      guard known.guardian.lowercased() == own.lowercased(), known.owner.lowercased() == owner.lowercased() else {
        throw PairFailure(code: .planMismatch)
      }
      return known
    }
    if !(await confirm(owner)) { return nil }
    let pairing =
      peer
      ?? PairedPeer(
        role: .guardian, own: own, peer: owner, peerLabel: "", chainId: chainId, cooldownSecs: cooldownSecs,
        expirationSecs: Self.recoveredExpirationSecs, createdAt: UInt64(Date().timeIntervalSince1970), account: 0,
        peerPubkey: PairedPeer.restoredPubkey, transcript: PairedPeer.restoredTranscript)
    var next = record
    next.peer = pairing
    try store.write(try next.withVault(pin))
    return pin
  }

  /// This phone stops recognising a vault; the chain is not touched, and the vault still needs this phone's key. The
  /// user confirms in `confirm`, which is told whether this phone still guards the vault so it can say the truth. While this phone is the vault's guardian the PIN is asked as well in `authorize`,
  /// because forgetting then removes the only means this phone has to stop a withdrawal. A vault already handed to a
  /// new guardian needs no PIN. Returns false when either answer was no and nothing changed.
  func forgotten(
    chainId: UInt64, safe: String, confirm: (_ stillGuarding: Bool) async -> Bool, authorize: () async -> Bool
  ) async throws -> Bool {
    let record = try store.read()
    let key = Self.keyOf(chainId, safe)
    guard let pin = record.vaults.first(where: { $0.key.lowercased() == key.lowercased() }) else {
      throw PairFailure(code: .notAvailable)
    }
    let guarding = record.peer.map { $0.own.lowercased() == pin.guardian.lowercased() } ?? false
    if !(await confirm(guarding)) { return false }
    if guarding, !(await authorize()) { return false }
    try store.write(try store.read().forgotten(pin.key))
    return true
  }

  private func configOf(_ pin: VaultPin, _ peer: PairedPeer?) throws -> VaultConfigData {
    guard let peer else { throw PairFailure(code: .notAvailable) }
    return VaultConfigData(
      safe: pin.safe, delay: pin.delay, canceller: pin.canceller, owner: pin.owner, guardian: pin.guardian,
      cooldownSecs: peer.cooldownSecs, expirationSecs: peer.expirationSecs)
  }

  private static func keyOf(_ chainId: UInt64, _ safe: String) -> String { "\(chainId):\(safe.lowercased())" }

  /// The setup failed or was given up: the unchecked pin and the plan salt are dropped.
  func abandon() throws {
    try store.write(try store.read().abandoned())
  }

  func cancel() {
    current?.close()
    current = nil
    replacing = false
  }

  private func step<T>(_ call: (CorePairing) throws -> T) throws -> T {
    guard let pairing = current else { throw PairFailure(code: .notAvailable) }
    do {
      return try call(pairing)
    } catch let failure as PairFailure {
      cancel()
      throw failure
    }
  }
}

extension Data {
  var hexString: String { map { String(format: "%02x", $0) }.joined() }
}
