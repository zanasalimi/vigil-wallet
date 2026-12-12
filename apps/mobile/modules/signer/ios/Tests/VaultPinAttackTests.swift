import XCTest

@testable import VigilSigner

private let owner = "0x3c9229289a6125f7fdf1885a77bb12c37a8d3b4a"
private let guardian = "0x27b1fdb04752bbc536007a920d24acb045561c26"

private func peer(_ role: PairedRole) -> PairedPeer {
  PairedPeer(
    role: role, own: role == .main ? owner : guardian, peer: role == .main ? guardian : owner, peerLabel: "Other phone",
    chainId: 84532, cooldownSecs: 86_400, expirationSecs: 604_800, createdAt: 1_765_000_000, account: 0,
    peerPubkey: "02" + String(repeating: "11", count: 32), transcript: String(repeating: "ab", count: 32))
}

private final class SaltStore: PairedStore {
  var record: PairedRecord
  init(_ record: PairedRecord) { self.record = record }
  func read() throws -> PairedRecord { record }
  func write(_ record: PairedRecord) throws { self.record = record }
}

private func create(salt: Data) -> VaultCreateData {
  VaultCreateData(
    owner: owner, guardian: guardian, cooldownSecs: 86_400, salt: salt, nonce: 0, maxFeePerGas: "1000000000",
    maxPriorityFeePerGas: "1000000")
}

private func planned(_ index: Int) -> PlannedVault {
  PlannedVault(
    chainId: 84532, owner: owner, guardian: guardian, cooldownSecs: 86_400, expirationSecs: 604_800,
    safe: "0x" + String(format: "%040x", 0x1000 + index), delay: "0x" + String(format: "%040x", 0x2000 + index),
    canceller: "0x" + String(format: "%040x", 0x3000 + index))
}

private func pairing(_ store: SaltStore, plan: @escaping () -> PlannedVault = { planned(0) }) -> PairingFlow {
  PairingFlow(
    begin: { _, _, _, _ in throw PairFailure(code: .notAvailable) }, store: store, plan: { _, _ in plan() },
    signPlan: { _, salt in ["vgp1:1/1:\(salt.count)"] })
}

/// The salt decides the Safe, Delay and canceller addresses. The guardian pins the vault named by the plan frame the
/// main phone signed; if the main phone then signs a creation with another salt, the deployed vault is one the
/// guardian does not recognise, so the guardian cannot cancel a withdrawal from it while the main phone shows it as
/// protected. Native code must hold the salt it signed into the plan and refuse a creation with any other.
final class VaultSaltAttackTests: XCTestCase {
  func testACreationWithASaltOtherThanTheOneTheGuardianJoinedIsRefused() throws {
    let store = SaltStore(PairedRecord(peer: peer(.main), vaults: []))
    _ = try pairing(store).plan(salt: Data(repeating: 0x11, count: 32))
    XCTAssertThrowsError(
      try PairingRules.creatable(create(salt: Data(repeating: 0x22, count: 32)), chainId: 84532, peer: store.record.peer)
    ) { XCTAssertEqual($0 as? PairFailure, PairFailure(code: .planMismatch)) }
  }

  func testACreationBeforeAnyPlanWasShownToTheGuardianIsRefused() {
    let store = SaltStore(PairedRecord(peer: peer(.main), vaults: []))
    XCTAssertThrowsError(
      try PairingRules.creatable(create(salt: Data(repeating: 0x33, count: 32)), chainId: 84532, peer: store.record.peer)
    ) { XCTAssertEqual($0 as? PairFailure, PairFailure(code: .planMismatch)) }
  }
}

/// Every setup attempt pins a vault on both phones before anything is deployed. A creation that reverts leaves its pin
/// behind and the app asks for a new salt. The guardian keeps every pin it was given, because any of them may be a
/// vault that did get deployed, but a few abandoned attempts must not lock it out of the next plan either: once the
/// list is full the oldest unchecked pin makes room, and a checked pin never does.
final class StalePinAttackTests: XCTestCase {
  func testAbandonedSetupsDoNotLockTheGuardianOutOfTheNextVault() throws {
    let store = SaltStore(PairedRecord(peer: peer(.guardian), vaults: []))
    var next = 0
    let flow = pairing(store) {
      defer { next += 1 }
      return planned(next)
    }
    for _ in 0..<PairedRecord.maxVaults { _ = try flow.join(["vgp1:1/1:plan"]) }
    // None of them was ever deployed; the next plan is the one the user is finishing now.
    _ = try flow.join(["vgp1:1/1:plan"])
    XCTAssertEqual(store.record.vaults.last, planned(PairedRecord.maxVaults).pin)
    XCTAssertEqual(store.record.vaults.count, PairedRecord.maxVaults)
  }

  func testAVaultThatWasDeployedBeforeTheNextPlanArrivedIsStillOneTheGuardianCanCancelFor() throws {
    let store = SaltStore(PairedRecord(peer: peer(.guardian), vaults: []))
    var next = 0
    let flow = pairing(store) {
      defer { next += 1 }
      return planned(next)
    }
    // The guardian never opened its vault screen between the two plans, so the first was never marked checked.
    _ = try flow.join(["vgp1:1/1:plan"])
    _ = try flow.join(["vgp1:1/1:plan"])
    XCTAssertEqual(store.record.vaults, [planned(0).pin, planned(1).pin])
  }

  func testACheckedPinIsNeverGivenUpToMakeRoomForAPlan() throws {
    let checked = (0..<PairedRecord.maxVaults).map { planned($0).pin }
    var record = PairedRecord(peer: peer(.guardian), vaults: [])
    for pin in checked { record = try record.withVault(pin) }
    let store = SaltStore(record)
    let flow = pairing(store) { planned(99) }
    XCTAssertThrowsError(try flow.join(["vgp1:1/1:plan"])) {
      XCTAssertEqual($0 as? PairFailure, PairFailure(code: .vaultsFull))
    }
    XCTAssertEqual(store.record.vaults, checked)
  }
}

/// Native pin changes rest on what native code holds and what the core accepts, never on what the app claims.
final class PinTransitionAttackTests: XCTestCase {
  private func record(_ role: PairedRole) throws -> PairedRecord {
    try PairedRecord(peer: peer(role), vaults: []).withVault(planned(0).pin)
  }

  func testAPairingWithAnotherPhoneIsRefusedWhileAVaultDependsOnTheOneInForce() async throws {
    let held = try record(.main)
    let store = SaltStore(held)
    let stranger = PairedPeer(
      role: .main, own: owner, peer: "0x" + String(repeating: "77", count: 20), peerLabel: "Other phone", chainId: 84532,
      cooldownSecs: 86_400, expirationSecs: 604_800, createdAt: 1_765_000_000, account: 0,
      peerPubkey: "02" + String(repeating: "22", count: 32), transcript: String(repeating: "cd", count: 32))
    let flow = PairingFlow(
      begin: { _, _, _, _ in PinFake(stranger) }, store: store, plan: { _, _ in planned(0) }, signPlan: { _, _ in [] })
    try flow.begin(
      role: .main, account: 0, label: "Other phone",
      settings: PairingSettings(chainId: 84532, cooldownSecs: 86_400, expirationSecs: 604_800))
    do {
      _ = try await flow.compare { _ in true }
      XCTFail("a pairing that strands a checked vault must be refused")
    } catch let failure as PairFailure {
      XCTAssertEqual(failure, PairFailure(code: .notAvailable))
    }
    XCTAssertEqual(store.record, held)
  }

  func testAGuardianNeverDropsAVaultBecauseTheAppClaimsItWasReplaced() throws {
    let held = try record(.guardian)
    let store = SaltStore(held)
    let flow = PairingFlow(
      begin: { _, _, _, _ in throw PairFailure(code: .notAvailable) }, store: store, plan: { _, _ in planned(0) },
      signPlan: { _, _ in [] }, holds: { _, _, _ in true })
    XCTAssertThrowsError(try flow.replaced(chainId: 84532, safe: planned(0).safe, snapshot: [Data([1])])) {
      XCTAssertEqual($0 as? PairFailure, PairFailure(code: .planMismatch))
    }
    XCTAssertEqual(store.record, held)
  }

  func testAVaultIsNotPromotedOnReadsTheCoreRejects() throws {
    let store = SaltStore(PairedRecord(peer: peer(.main), vaults: []))
    let flow = PairingFlow(
      begin: { _, _, _, _ in throw PairFailure(code: .notAvailable) }, store: store, plan: { _, _ in planned(0) },
      signPlan: { _, _ in [] }, holds: { _, _, _ in false })
    try flow.pinOwn(planned(0))
    XCTAssertThrowsError(try flow.verified(chainId: 84532, safe: planned(0).safe, snapshot: [Data([1])]))
    XCTAssertEqual(store.record.provisional, [planned(0).pin.key])
  }

  func testAGuardianRefusesAVaultWhoseOwnerIsNotThePhoneItIsPairedWith() throws {
    let stranger = "0x" + String(repeating: "66", count: 20)
    var foreign = planned(0).pin
    foreign.owner = stranger
    let guardian = try PairedRecord(peer: peer(.guardian), vaults: []).withVault(foreign)
    let flow = ReleaseFlow(store: SaltStore(guardian), core: NoCore())
    XCTAssertThrowsError(try flow.answer(chainId: 84532, tx: tx(), signature: Data(count: 65))) {
      XCTAssertEqual($0 as? PairFailure, PairFailure(code: .planMismatch))
    }
  }

  private func tx() -> SafeTxData {
    SafeTxData(
      safe: planned(0).safe, to: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8", value: "1", data: Data(),
      operation: .call, nonce: "4")
  }
}

private final class PinFake: CorePairing {
  let confirmed: PairedPeer
  init(_ confirmed: PairedPeer) { self.confirmed = confirmed }
  func frames() throws -> [String] { [] }
  func accept(_ parts: [String]) throws {}
  func code() throws -> String { "000000" }
  func confirm(_ matches: Bool) throws -> PairedPeer? { matches ? confirmed : nil }
  func close() {}
}

private final class NoCore: ReleaseCore {
  func signRelease(peer: PairedPeer, chainId: UInt64, tx: SafeTxData, ownerSignature: Data) throws -> [String] { [] }
  func readRelease(peer: PairedPeer, _ parts: [String], vaults: [VaultPin]) throws -> ReleasedRequest {
    throw PairFailure(code: .notAvailable)
  }
  func answerRelease(peer: PairedPeer, chainId: UInt64, tx: SafeTxData, signature: Data) throws -> [String] { [] }
  func readAnswer(peer: PairedPeer, chainId: UInt64, tx: SafeTxData, _ parts: [String]) throws -> Data { Data() }
}
