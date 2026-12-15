import XCTest

@testable import VigilSigner

private let owner = "0x00000000000000000000000000000000000000a1"
private let guardianAddress = "0x00000000000000000000000000000000000000b2"
private let next = "0x00000000000000000000000000000000000000b3"
private let safe = "0x00000000000000000000000000000000000000c3"
private let delay = "0x00000000000000000000000000000000000000d4"
private let canceller = "0x00000000000000000000000000000000000000e5"
private let chain: UInt64 = 11_155_111
private let ownId = Data(repeating: 3, count: 32)
private let peerId = Data(repeating: 5, count: 32)
private let terms = PairingSettings(chainId: chain, cooldownSecs: 86_400, expirationSecs: 604_800)

private func pin(guardian: String = guardianAddress) -> VaultPin {
  VaultPin(role: .owner, chainId: chain, safe: safe, delay: delay, canceller: canceller, guardian: guardian, owner: owner)
}

private func pairing(
  _ id: Data, _ role: VaultRole, peer: String, settings: PairingSettings = terms
) -> BookPairing {
  BookPairing(
    id: id, role: role, key: .account(index: 2), own: owner, peer: peer, peerLabel: "Other phone", ownerName: "Sam",
    settings: settings, createdAt: 1, restored: false)
}

private func view(
  role: VaultRole = .owner, state: PinStatus = .checked, guardian: String = guardianAddress,
  extra: [BookPairing]? = nil
) -> BookView {
  let others = extra ?? [pairing(peerId, .owner, peer: next)]
  return BookView(
    pairings: [pairing(ownId, role, peer: guardian)] + others,
    vaults: [BookVault(pairing: ownId, role: role, state: state, pin: pin(guardian: guardian), legacyKey: false)],
    successors: [])
}

private let proposed = SafeTxData(safe: safe, to: delay, value: "0", data: Data(), operation: .delegateCall, nonce: "7")

private func request(
  newGuardian: String = next, owners: [String] = [owner, guardianAddress], modules: [String] = [delay, canceller],
  proposed: SafeTxData? = nil, own: OwnReplacement? = nil
) -> ReplaceGuardianData {
  ReplaceGuardianData(
    config: VaultConfigData(
      safe: safe, delay: delay, canceller: canceller, owner: owner, guardian: guardianAddress, cooldownSecs: 1,
      expirationSecs: 1),
    owners: owners, modules: modules, newGuardian: newGuardian, safeNonce: "7", proposed: proposed, own: own)
}

private func code(_ body: () throws -> Void) -> PairFailureCode? {
  do {
    try body()
    return nil
  } catch let failure as PairFailure {
    return failure.code
  } catch {
    return nil
  }
}

final class PairingRulesTests: XCTestCase {
  private func rebuilt(_ replace: ReplaceGuardianData = request(), _ shown: BookView = view()) throws
    -> ReplaceGuardianData
  {
    try PairingRules.replaceable(replace, chainId: chain, view: shown)
  }

  func testAnOwnerReplacementTakesTheVaultTermsFromThePinAndPairingNeverFromTheRequest() throws {
    let built = try rebuilt(
      ReplaceGuardianData(
        config: VaultConfigData(
          safe: safe, delay: "0x1", canceller: "0x2", owner: "0x3", guardian: "0x4", cooldownSecs: 9, expirationSecs: 9),
        owners: [owner, guardianAddress], modules: [delay, canceller], newGuardian: next, safeNonce: "7"))
    XCTAssertEqual(built.config.guardian, guardianAddress)
    XCTAssertEqual(built.config.canceller, canceller)
    XCTAssertEqual(built.config.delay, delay)
    XCTAssertEqual(built.config.cooldownSecs, 86_400)
    XCTAssertEqual(built.config.expirationSecs, 604_800)
    XCTAssertEqual(built.newGuardian, next)
    XCTAssertNil(built.proposed)
  }

  func testOwnersAndModulesKeepTheOrderTheSafeListsThemInSpelledAsStored() throws {
    let built = try rebuilt(
      request(owners: [guardianAddress.uppercased().replacingOccurrences(of: "0X", with: "0x"), owner], modules: [canceller, delay]))
    XCTAssertEqual(built.owners, [guardianAddress, owner])
    XCTAssertEqual(built.modules, [canceller, delay])
  }

  func testAListThatIsNotTheStoredSetIsRefused() {
    XCTAssertEqual(code { _ = try rebuilt(request(owners: [owner, owner])) }, .planMismatch)
    XCTAssertEqual(code { _ = try rebuilt(request(owners: [owner])) }, .planMismatch)
    XCTAssertEqual(code { _ = try rebuilt(request(modules: [delay, next])) }, .planMismatch)
  }

  func testAVaultThatIsNotCheckedOrNotInTheBookIsRefused() {
    XCTAssertEqual(code { _ = try rebuilt(request(), view(state: .provisional)) }, .planMismatch)
    XCTAssertEqual(code { _ = try rebuilt(request(), view(state: .inactive(successor: "0x1"))) }, .planMismatch)
    XCTAssertEqual(
      code { _ = try PairingRules.replaceable(request(), chainId: chain + 1, view: view()) }, .planMismatch)
  }

  func testANewGuardianThatIsTheCurrentGuardianTheOwnerOrTheZeroAddressIsRefused() {
    for bad in [guardianAddress, owner, VaultPin.noGuardian] {
      XCTAssertEqual(code { _ = try rebuilt(request(newGuardian: bad)) }, .planMismatch)
    }
  }

  func testAVaultWithNoGuardianToReplaceIsRefused() {
    XCTAssertEqual(code { _ = try rebuilt(request(), view(guardian: VaultPin.noGuardian)) }, .planMismatch)
  }

  func testAnOwnerMayOnlyNameAGuardianItPairedWithForThisVaultsTerms() {
    XCTAssertEqual(code { _ = try rebuilt(request(), view(extra: [])) }, .notAvailable)
    let otherTerms = pairing(
      peerId, .owner, peer: next, settings: PairingSettings(chainId: chain, cooldownSecs: 172_800, expirationSecs: 604_800))
    XCTAssertEqual(code { _ = try rebuilt(request(), view(extra: [otherTerms])) }, .notAvailable)
    XCTAssertEqual(code { _ = try rebuilt(request(), view(extra: [pairing(peerId, .guardian, peer: next)])) }, .notAvailable)
  }

  func testAnOwnerMayNotBringATransactionToMatchAndAGuardianMust() {
    XCTAssertEqual(code { _ = try rebuilt(request(proposed: proposed)) }, .planMismatch)
    XCTAssertEqual(code { _ = try rebuilt(request(), view(role: .guardian, extra: [])) }, .planMismatch)
  }

  func testAGuardianReplacementKeepsTheOwnersTransactionAndNeedsNoPairingWithTheNewGuardian() throws {
    let built = try rebuilt(request(proposed: proposed), view(role: .guardian, extra: []))
    XCTAssertEqual(built.proposed, proposed)
    XCTAssertEqual(built.newGuardian, next)
  }

  func testTheBooksOwnReplacementTravelsOnWithTheRebuiltRequest() throws {
    let record = PairingRecord(
      role: .main, own: owner, peer: next, peerPubkey: Data(count: 33), peerLabel: "Other phone", ownerName: "Sam",
      settings: terms, createdAt: 1, transcript: peerId)
    let built = try rebuilt(request(own: OwnReplacement(book: Data([1]), successor: record)))
    XCTAssertEqual(built.own?.book, Data([1]))
    XCTAssertEqual(built.own?.successor, record)
  }
}
