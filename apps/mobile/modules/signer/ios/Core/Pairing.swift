import Foundation

/// Why a pairing step failed. A failure of the exchange itself ends the session. The raw values
/// are the snake case names JavaScript receives.
enum PairFailureCode: String {
  case notAvailable = "not_available", wrongOrder = "wrong_order", expired, failed
  case badLabel = "bad_label", badName = "bad_name", badParams = "bad_params", sameKey = "same_key"
  case badFrame = "bad_frame", commitMismatch = "commit_mismatch", badSignature = "bad_signature"
  case randomness, locked
  case `internal`
  // Text-frame errors, raised before the exchange sees the frame.
  case badPart = "bad_part", tooLarge = "too_large", incomplete, inconsistent
  case unknownVersion = "unknown_version", unknownKind = "unknown_kind", malformed
  case trailingData = "trailing_data"
  // The vault the other phone described is not the one these two keys agreed to pair for.
  case planMismatch = "plan_mismatch"
  // The book's refusals.
  case ownedFull = "owned_full", guardingFull = "guarding_full", alreadyPaired = "already_paired"
  case selfGuarding = "self_guarding", noMatchingKey = "no_matching_key", keysExhausted = "keys_exhausted"
  case notPaired = "not_paired"
  // Too many guardian replacements were signed for one Safe step and none has run.
  case attemptsExhausted = "attempts_exhausted"
  // The wallet list has no room for the owner wallet a recovered vault needs.
  case walletsFull = "wallets_full"

  var wire: String { rawValue }
}

struct PairFailure: Error, Equatable { let code: PairFailureCode }

enum PairedRole: String {
  case main, guardian

  var wire: String { rawValue }
}

/// What both phones build the vault with. The salt arrives later, in the vault plan frame.
struct PairingSettings: Equatable {
  let chainId: UInt64
  let cooldownSecs: UInt32
  let expirationSecs: UInt32
}

/// A vault the core may recognise when it decides what this slot is allowed to sign. The zero address stands for
/// no guardian, which the core matches against nothing.
struct VaultPin: Equatable {
  static let noGuardian = "0x0000000000000000000000000000000000000000"

  let role: VaultRole
  let chainId: UInt64
  let safe: String
  let delay: String
  let canceller: String
  let guardian: String
  let owner: String

  var key: VaultKey { VaultKey(chainId: chainId, safe: safe) }
}

/// A confirmed pairing: what both phones agreed on and the book with it added, to store together.
struct Confirmed {
  let record: PairingRecord
  let book: Data
}

/// One exchange in progress, as plain Swift types. Closing it drops the nonces and the session.
protocol CorePairing: AnyObject {
  /// The text parts to show next; the same ones again while that step lasts.
  func frames() throws -> [String]
  /// Takes every part of the other phone's next frame. Throws `PairFailure`.
  func accept(_ parts: [String]) throws
  /// Six digits, once the other phone's frames have checked out.
  func code() throws -> String
  /// The user's answer to "do the codes match?". Only `true` yields the agreement, with `book` as it is once the
  /// pairing is added. A peer that holds a key of this phone's words is refused. Throws `PairFailure`.
  func confirm(_ matches: Bool, book: Data) throws -> Confirmed?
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

  func pin(role: VaultRole) -> VaultPin {
    VaultPin(role: role, chainId: chainId, safe: safe, delay: delay, canceller: canceller, guardian: guardian, owner: owner)
  }
}

enum PairingRules {
  /// The guardian replacement this phone may sign, on either side of it. The vault, its owners and its modules
  /// come from the pin and the pairing in the book, so the app can only name the new guardian and the order the
  /// Safe lists owners and modules in, which the book cannot know. A pin that has not passed the chain check is
  /// not a vault to change. Which side this phone is decides how the replacement is built: the owner builds its
  /// own, the guardian only accepts the one it was sent.
  static func replaceable(_ replace: ReplaceGuardianData, chainId: UInt64, view: BookView) throws -> ReplaceGuardianData {
    guard let vault = view.vault(VaultKey(chainId: chainId, safe: replace.config.safe)), vault.state == .checked else {
      throw PairFailure(code: .planMismatch)
    }
    guard let pairing = view.pairing(vault.pairing) else { throw PairFailure(code: .notAvailable) }
    guard (vault.role == .guardian) == (replace.proposed != nil) else { throw PairFailure(code: .planMismatch) }
    let pin = vault.pin
    let newOne = replace.newGuardian.lowercased()
    let fresh =
      newOne != pin.guardian.lowercased() && newOne != pin.owner.lowercased() && newOne != VaultPin.noGuardian
    guard fresh, pin.guardian.lowercased() != VaultPin.noGuardian else { throw PairFailure(code: .planMismatch) }
    if vault.role == .owner {
      // The new guardian must be one this owner paired with for this vault's terms.
      let paired = view.pairings.contains {
        $0.role == .owner && $0.peer.lowercased() == newOne && $0.own.lowercased() == pin.owner.lowercased()
          && $0.settings == pairing.settings
      }
      guard paired else { throw PairFailure(code: .notAvailable) }
    }
    let owners = try inOrderOf(replace.owners, stored: [pin.owner, pin.guardian])
    let modules = try inOrderOf(replace.modules, stored: [pin.delay, pin.canceller])
    let settings = pairing.settings
    let config = VaultConfigData(
      safe: pin.safe, delay: pin.delay, canceller: pin.canceller, owner: pin.owner, guardian: pin.guardian,
      cooldownSecs: settings.cooldownSecs, expirationSecs: settings.expirationSecs)
    return ReplaceGuardianData(
      config: config, owners: owners, modules: modules, newGuardian: replace.newGuardian,
      safeNonce: replace.safeNonce, proposed: replace.proposed, own: replace.own)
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

extension BookFailure {
  /// A book refusal as a pairing failure, so the app sees one list of reasons.
  func asPairFailure() -> PairFailure {
    let mapped: PairFailureCode
    switch code {
    case .ownedFull: mapped = .ownedFull
    case .guardingFull: mapped = .guardingFull
    case .alreadyPaired: mapped = .alreadyPaired
    case .selfGuarding: mapped = .selfGuarding
    case .noMatchingKey: mapped = .noMatchingKey
    case .keysExhausted: mapped = .keysExhausted
    case .notPaired: mapped = .notPaired
    case .attemptsExhausted: mapped = .attemptsExhausted
    case .mismatch: mapped = .planMismatch
    case .malformed: mapped = .malformed
    case .wrongState, .unreadable: mapped = .notAvailable
    case .internal: mapped = .internal
    }
    return PairFailure(code: mapped)
  }
}

extension Data {
  var hexString: String { map { String(format: "%02x", $0) }.joined() }
}
