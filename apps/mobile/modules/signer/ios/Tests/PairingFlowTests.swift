import XCTest

@testable import VigilSigner

private let mainAddress = "0x3c9229289a6125f7fdf1885a77bb12c37a8d3b4a"
private let guardianAddress = "0x27b1fdb04752bbc536007a920d24acb045561c26"

private func peerFor(_ role: PairedRole) -> PairedPeer {
  PairedPeer(
    role: role, own: role == .guardian ? guardianAddress : mainAddress,
    peer: role == .guardian ? mainAddress : guardianAddress, peerLabel: "iPhone 15", chainId: 84532,
    cooldownSecs: 86_400, expirationSecs: 604_800, createdAt: 1_765_000_000, account: 0,
    peerPubkey: "02" + String(repeating: "11", count: 32), transcript: String(repeating: "ab", count: 32),
    planSalt: role == .main ? String(repeating: "00", count: 32) : "")
}

private func plan(
  owner: String = mainAddress, guardian: String = guardianAddress, chainId: UInt64 = 84532,
  cooldown: UInt32 = 86_400
) -> PlannedVault {
  PlannedVault(
    chainId: chainId, owner: owner, guardian: guardian, cooldownSecs: cooldown, expirationSecs: 604_800,
    safe: "0x52908400098527886E0F7030069857D2E4169EE7",
    delay: "0x8617E340B3D01FA5F11F306F4090FD50E238070D",
    canceller: "0xde709f2102306220921060314715629080e2fb77")
}

private final class MemoryStore: PairedStore {
  var record: PairedRecord
  init(_ record: PairedRecord = .empty) { self.record = record }
  func read() throws -> PairedRecord { record }
  func write(_ record: PairedRecord) throws { self.record = record }
}

private final class UnreadableStore: PairedStore {
  var writes = 0
  func read() throws -> PairedRecord { throw PairFailure(code: .internal) }
  func write(_ record: PairedRecord) throws { writes += 1 }
}

private let newGuardianAddress = "0x1111111111111111111111111111111111111111"

private func successorPeer() -> PairedPeer {
  PairedPeer(
    role: .main, own: mainAddress, peer: newGuardianAddress, peerLabel: "Pixel 9", chainId: 84532,
    cooldownSecs: 86_400, expirationSecs: 604_800, createdAt: 1_765_000_000, account: 0,
    peerPubkey: "02" + String(repeating: "11", count: 32), transcript: String(repeating: "cd", count: 32),
    planSalt: String(repeating: "00", count: 32))
}

private final class FakePairing: CorePairing {
  let role: PairedRole
  let fail: PairFailureCode?
  let confirmed: PairedPeer
  var closed = false

  init(_ role: PairedRole, fail: PairFailureCode? = nil, confirmed: PairedPeer? = nil) {
    self.role = role
    self.fail = fail
    self.confirmed = confirmed ?? peerFor(role)
  }

  func frames() throws -> [String] { ["vgp1:1/1:abc"] }
  func accept(_ parts: [String]) throws { if let fail { throw PairFailure(code: fail) } }
  func code() throws -> String { "042917" }
  func confirm(_ matches: Bool) throws -> PairedPeer? { matches ? confirmed : nil }
  func close() { closed = true }
}

private final class Made {
  var all: [FakePairing] = []
  var began: [(PairedRole, UInt32, PairingSettings?)] = []
  var pins: [VaultPin] = []
}

final class PairingFlowTests: XCTestCase {
  private let settings = PairingSettings(chainId: 84532, cooldownSecs: 86_400, expirationSecs: 604_800)

  private func flow(
    _ store: MemoryStore, made: Made = Made(), fail: PairFailureCode? = nil, planned: PlannedVault = plan(),
    confirmed: PairedPeer? = nil
  ) -> PairingFlow {
    PairingFlow(
      begin: { role, account, _, settings in
        made.began.append((role, account, settings))
        let pairing = FakePairing(role, fail: fail, confirmed: confirmed)
        made.all.append(pairing)
        return pairing
      }, store: store, plan: { _, _ in planned },
      signPlan: { _, salt in ["vgp1:1/1:SIGNED\(salt.count)"] })
  }

  private func code(_ body: () throws -> Void) -> PairFailureCode? {
    do {
      try body()
      return nil
    } catch let failure as PairFailure { return failure.code } catch { return nil }
  }

  func testAConfirmedPairingStoresTheAgreementAndNothingElse() async throws {
    let store = MemoryStore()
    let flow = flow(store)
    try flow.begin(role: .guardian, account: 0, label: "Pixel 8", settings: nil)
    var shown: String?
    let peer = try await flow.compare { digits in
      shown = digits
      return true
    }
    XCTAssertEqual(shown, "042917")
    XCTAssertEqual(peer, peerFor(.guardian))
    XCTAssertEqual(store.record, PairedRecord(peer: peerFor(.guardian), vaults: []))
  }

  private func codeAsync(_ body: () async throws -> Void) async -> PairFailureCode? {
    do {
      try await body()
      return nil
    } catch let failure as PairFailure { return failure.code } catch { return nil }
  }

  func testCodesThatDifferStoreNothingAndEndTheSession() async throws {
    let store = MemoryStore()
    let made = Made()
    let flow = flow(store, made: made)
    try flow.begin(role: .guardian, account: 0, label: "Pixel 8", settings: nil)
    let peer = try await flow.compare { _ in false }
    XCTAssertNil(peer)
    XCTAssertEqual(store.record, .empty)
    XCTAssertTrue(made.all[0].closed)
    let again = await codeAsync { _ = try await flow.compare { _ in true } }
    XCTAssertEqual(again, .notAvailable)
  }

  func testAFailedStepEndsTheSession() throws {
    let made = Made()
    let flow = flow(MemoryStore(), made: made, fail: .commitMismatch)
    try flow.begin(role: .main, account: 0, label: "iPhone 15", settings: settings)
    XCTAssertEqual(code { try flow.accept(["x"]) }, .commitMismatch)
    XCTAssertTrue(made.all[0].closed)
    XCTAssertEqual(code { _ = try flow.frames() }, .notAvailable)
  }

  func testStartingAgainClosesTheSessionBeforeIt() throws {
    let made = Made()
    let flow = flow(MemoryStore(), made: made)
    try flow.begin(role: .main, account: 0, label: "A", settings: settings)
    try flow.begin(role: .main, account: 0, label: "B", settings: settings)
    XCTAssertTrue(made.all[0].closed)
    XCTAssertFalse(made.all[1].closed)
  }

  func testAGuardianPinsTheVaultItsPairedMainPhoneDescribed() throws {
    let store = MemoryStore(PairedRecord(peer: peerFor(.guardian), vaults: []))
    let pin = try flow(store).join(["vgp1:1/1:plan"])
    XCTAssertEqual(store.record.vaults, [pin])
    XCTAssertEqual(store.record.peer, peerFor(.guardian))
  }

  func testAPlanThatDoesNotVerifyAgainstThePairingPinsNothing() {
    let store = MemoryStore(PairedRecord(peer: peerFor(.guardian), vaults: []))
    let flow = PairingFlow(
      begin: { role, _, _, _ in FakePairing(role) }, store: store,
      plan: { _, _ in throw PairFailure(code: .badSignature) }, signPlan: { _, _ in [] })
    XCTAssertEqual(code { _ = try flow.join(["p"]) }, .badSignature)
    XCTAssertTrue(store.record.vaults.isEmpty)
  }

  func testThePlanIsReadAgainstTheStoredPeerWhichCarriesTheKeyAndTranscriptToCheckItWith() throws {
    var seen: [PairedPeer] = []
    let stored = peerFor(.guardian)
    let flow = PairingFlow(
      begin: { role, _, _, _ in FakePairing(role) }, store: MemoryStore(PairedRecord(peer: stored, vaults: [])),
      plan: { peer, _ in
        seen.append(peer)
        return plan()
      }, signPlan: { _, _ in [] })
    _ = try flow.join(["p"])
    XCTAssertEqual(seen, [stored])
  }

  func testTheMainPhoneSignsAPlanForItsStoredPairingAndOnlyTheSaltComesFromTheApp() throws {
    var signed: [(PairedPeer, Int)] = []
    let stored = peerFor(.main)
    let flow = PairingFlow(
      begin: { role, _, _, _ in FakePairing(role) }, store: MemoryStore(PairedRecord(peer: stored, vaults: [])),
      plan: { _, _ in plan() },
      signPlan: { peer, salt in
        signed.append((peer, salt.count))
        return ["vgp1:1/1:SIGNED"]
      })
    XCTAssertEqual(try flow.plan(salt: Data(count: 32)), ["vgp1:1/1:SIGNED"])
    XCTAssertEqual(signed.count, 1)
    XCTAssertEqual(signed.first?.0, stored)
    XCTAssertEqual(signed.first?.1, 32)
  }

  func testAPlanIsSignedOnlyOnTheMainPhoneAndOnlyAfterAPairing() {
    let guardianStore = MemoryStore(PairedRecord(peer: peerFor(.guardian), vaults: []))
    XCTAssertEqual(code { _ = try flow(guardianStore).plan(salt: Data(count: 32)) }, .notAvailable)
    XCTAssertEqual(code { _ = try flow(MemoryStore()).plan(salt: Data(count: 32)) }, .notAvailable)
  }

  func testAPlanFromAnyoneButThePairedOwnerIsRefusedAndPinsNothing() {
    let stranger = "0x1111111111111111111111111111111111111111"
    for bad in [plan(owner: stranger), plan(guardian: stranger), plan(chainId: 1), plan(cooldown: 172_800)] {
      let store = MemoryStore(PairedRecord(peer: peerFor(.guardian), vaults: []))
      XCTAssertEqual(code { _ = try flow(store, planned: bad).join(["p"]) }, .planMismatch)
      XCTAssertTrue(store.record.vaults.isEmpty)
    }
  }

  func testAPlanWithNoPairingBehindItIsRefused() {
    XCTAssertEqual(code { _ = try flow(MemoryStore()).join(["p"]) }, .notAvailable)
  }

  func testTheMainPhoneCannotJoinAVaultAsAGuardian() {
    let store = MemoryStore(PairedRecord(peer: peerFor(.main), vaults: []))
    XCTAssertEqual(code { _ = try flow(store).join(["p"]) }, .notAvailable)
  }

  func testAVaultCreatedByThisPhoneIsPinnedOnce() throws {
    let store = MemoryStore()
    let flow = flow(store)
    try flow.pinOwn(plan())
    try flow.pinOwn(plan())
    XCTAssertEqual(store.record.vaults, [plan().pin])
  }

  private func extra() -> VaultPin {
    VaultPin(chainId: 84532, safe: "0x" + String(repeating: "12", count: 20), delay: plan().delay, canceller: plan().canceller)
  }

  private func plannedLike(_ pin: VaultPin) -> PlannedVault {
    PlannedVault(
      chainId: pin.chainId, owner: mainAddress, guardian: guardianAddress, cooldownSecs: 86_400, expirationSecs: 604_800,
      safe: pin.safe, delay: pin.delay, canceller: pin.canceller)
  }

  func testANewAttemptTakesThePlaceOfThePinThatWasNeverChecked() throws {
    let store = MemoryStore()
    let flow = flow(store)
    try flow.pinOwn(plan())
    try flow.pinOwn(plannedLike(extra()))
    XCTAssertEqual(store.record.vaults, [extra()])
    XCTAssertEqual(store.record.provisional, extra().key)
  }

  func testACheckedVaultKeepsItsPinWhenTheNextAttemptStarts() throws {
    let store = MemoryStore()
    let flow = flow(store)
    try flow.pinOwn(plan())
    try flow.verified(chainId: 84532, safe: plan().safe)
    try flow.pinOwn(plannedLike(extra()))
    XCTAssertEqual(store.record.vaults, [plan().pin, extra()])
    XCTAssertEqual(store.record.provisional, extra().key)
  }

  func testAVerifiedVaultIsPromotedAndItsPlanSaltIsSpent() throws {
    let store = MemoryStore(PairedRecord(peer: peerFor(.main), vaults: []))
    let flow = flow(store)
    try flow.pinOwn(plan())
    try flow.verified(chainId: 84532, safe: plan().safe.lowercased())
    XCTAssertEqual(store.record.provisional, "")
    XCTAssertEqual(store.record.peer?.planSalt, "")
    XCTAssertEqual(store.record.vaults, [plan().pin])
  }

  func testVerifyingAVaultThatWasNeverPinnedChangesNothing() throws {
    let store = MemoryStore(PairedRecord(peer: peerFor(.main), vaults: []))
    let before = store.record
    try flow(store).verified(chainId: 84532, safe: plan().safe)
    XCTAssertEqual(store.record, before)
  }

  func testAReplacementSignedHereIsStagedAndOnlyTheChainCheckMakesItThePin() throws {
    let checked = plan().pin
    let store = MemoryStore(PairedRecord(peer: peerFor(.main), vaults: [checked]).withSuccessor(successorPeer()))
    let flow = flow(store)
    let after = VaultPin(
      chainId: checked.chainId, safe: checked.safe, delay: checked.delay,
      canceller: "0x2222222222222222222222222222222222222222",
      guardian: "0x1111111111111111111111111111111111111111")
    try flow.stageReplacement(after)
    XCTAssertEqual(store.record.vaults, [checked])
    try flow.replaced(chainId: 84532, safe: checked.safe.lowercased(), guardian: after.guardian, canceller: after.canceller)
    XCTAssertEqual(store.record.vaults, [after])
    XCTAssertNil(store.record.replacement)
  }

  func testAReplacementTheChainDidNotConfirmLeavesTheOldPin() throws {
    let checked = plan().pin
    let store = MemoryStore(PairedRecord(peer: peerFor(.main), vaults: [checked]).withSuccessor(successorPeer()))
    let flow = flow(store)
    let after = VaultPin(
      chainId: checked.chainId, safe: checked.safe, delay: checked.delay, canceller: checked.canceller,
      guardian: "0x1111111111111111111111111111111111111111")
    try flow.stageReplacement(after)
    XCTAssertThrowsError(
      try flow.replaced(
        chainId: 84532, safe: checked.safe, guardian: "0x4444444444444444444444444444444444444444",
        canceller: after.canceller)
    ) { XCTAssertEqual($0 as? PairFailure, PairFailure(code: .planMismatch)) }
    XCTAssertEqual(store.record.vaults, [checked])
  }

  func testConfirmingAReplacementAgainAfterItWasAppliedIsNotAnError() throws {
    let checked = plan().pin
    let store = MemoryStore(PairedRecord(peer: peerFor(.main), vaults: [checked]).withSuccessor(successorPeer()))
    let flow = flow(store)
    let after = VaultPin(
      chainId: checked.chainId, safe: checked.safe, delay: checked.delay,
      canceller: "0x2222222222222222222222222222222222222222",
      guardian: "0x1111111111111111111111111111111111111111")
    try flow.stageReplacement(after)
    try flow.replaced(chainId: 84532, safe: checked.safe, guardian: after.guardian, canceller: after.canceller)
    try flow.replaced(chainId: 84532, safe: checked.safe, guardian: after.guardian, canceller: after.canceller)
    XCTAssertEqual(store.record.vaults, [after])
  }

  func testAbandoningDropsTheUncheckedPinAndThePlanSaltButNeverACheckedPin() throws {
    let checked = VaultPin(chainId: 1, safe: plan().safe, delay: plan().delay, canceller: plan().canceller)
    let store = MemoryStore(PairedRecord(peer: peerFor(.main), vaults: [checked]).withSuccessor(successorPeer()))
    let flow = flow(store)
    try flow.pinOwn(plan())
    try flow.abandon()
    XCTAssertEqual(store.record.vaults, [checked])
    XCTAssertEqual(store.record.provisional, "")
    XCTAssertEqual(store.record.peer?.planSalt, "")
  }

  func testThePlanSaltIsKeptWithThePairingForTheCreationToMatch() throws {
    let store = MemoryStore(PairedRecord(peer: peerFor(.main).withPlanSalt(""), vaults: []))
    _ = try flow(store).plan(salt: Data(repeating: 0x11, count: 32))
    XCTAssertEqual(store.record.peer?.planSalt, String(repeating: "11", count: 32))
  }

  func testARefusedPlanStoresNoSalt() {
    let store = MemoryStore(PairedRecord(peer: peerFor(.guardian), vaults: []))
    XCTAssertEqual(code { _ = try flow(store).plan(salt: Data(repeating: 0x11, count: 32)) }, .notAvailable)
    XCTAssertEqual(store.record.peer?.planSalt, "")
  }

  func testACreationWithAnotherSaltOrWithNoneOutstandingIsRefused() {
    for stored in [peerFor(.main).withPlanSalt(String(repeating: "11", count: 32)), peerFor(.main).withPlanSalt("")] {
      XCTAssertEqual(code { _ = try PairingRules.creatable(create(), chainId: 84532, peer: stored) }, .planMismatch)
    }
  }

  private func replace(
    safe: String = plan().safe, owners: [String] = [guardianAddress, mainAddress],
    modules: [String] = [plan().canceller, plan().delay], newGuardian: String = newGuardianAddress
  ) -> ReplaceGuardianData {
    ReplaceGuardianData(
      config: VaultConfigData(
        safe: safe, delay: "0x" + String(repeating: "aa", count: 20), canceller: "0x" + String(repeating: "bb", count: 20),
        owner: "0x" + String(repeating: "cc", count: 20), guardian: "0x" + String(repeating: "dd", count: 20),
        cooldownSecs: 1, expirationSecs: 1),
      owners: owners, modules: modules, newGuardian: newGuardian, safeNonce: "7")
  }

  /// A main phone that paired the new guardian first: the old guardian is still the pairing in force.
  private func checkedRecord() -> PairedRecord {
    PairedRecord(peer: peerFor(.main), vaults: [plan().pin]).withSuccessor(successorPeer())
  }

  private func refused(_ expected: PairFailureCode, _ request: ReplaceGuardianData, _ record: PairedRecord, chainId: UInt64 = 84532) {
    XCTAssertEqual(code { _ = try PairingRules.replaceable(request, chainId: chainId, record: record) }, expected)
  }

  func testAGuardianReplacementIsRebuiltFromTheStoredVaultAndPairings() throws {
    let rebuilt = try PairingRules.replaceable(replace(), chainId: 84532, record: checkedRecord())
    XCTAssertEqual(
      rebuilt.config,
      VaultConfigData(
        safe: plan().safe, delay: plan().delay, canceller: plan().canceller, owner: mainAddress, guardian: guardianAddress,
        cooldownSecs: 86_400, expirationSecs: 604_800))
    XCTAssertEqual(rebuilt.owners, [guardianAddress, mainAddress])
    XCTAssertEqual(rebuilt.modules, [plan().canceller, plan().delay])
    XCTAssertEqual(rebuilt.newGuardian, newGuardianAddress)
  }

  func testTheOldOwnerSetComesFromTheRecordedGuardianEvenAfterTheNewOnePairedFirst() {
    let record = checkedRecord()
    XCTAssertEqual(record.peer?.peer, guardianAddress)
    refused(.planMismatch, replace(owners: [newGuardianAddress, mainAddress]), record)
    refused(.planMismatch, replace(owners: [guardianAddress, newGuardianAddress]), record)
  }

  func testAReplacementNamesOnlyTheGuardianThatPairedForIt() {
    refused(.planMismatch, replace(newGuardian: "0x3333333333333333333333333333333333333333"), checkedRecord())
    refused(.planMismatch, replace(newGuardian: guardianAddress), checkedRecord())
    refused(.planMismatch, replace(newGuardian: mainAddress.uppercased().replacingOccurrences(of: "0X", with: "0x")), checkedRecord())
  }

  func testAReplacementBeforeTheNewGuardianPairedIsNotAvailable() {
    refused(.notAvailable, replace(), PairedRecord(peer: peerFor(.main), vaults: [plan().pin]))
  }

  func testAPairingForAnotherAccountOrOtherSettingsIsNotOneToReplaceWith() {
    let record = PairedRecord(peer: peerFor(.main), vaults: [plan().pin])
    func variant(account: UInt32 = 0, own: String = mainAddress, cooldown: UInt32 = 86_400, role: PairedRole = .main) -> PairedPeer {
      PairedPeer(
        role: role, own: own, peer: newGuardianAddress, peerLabel: "Pixel 9", chainId: 84532, cooldownSecs: cooldown,
        expirationSecs: 604_800, createdAt: 1_765_000_000, account: account,
        peerPubkey: "02" + String(repeating: "11", count: 32), transcript: String(repeating: "cd", count: 32))
    }
    refused(.planMismatch, replace(), record.withSuccessor(variant(account: 1)))
    refused(.planMismatch, replace(), record.withSuccessor(variant(own: "0x" + String(repeating: "44", count: 20))))
    refused(.planMismatch, replace(), record.withSuccessor(variant(cooldown: 172_800)))
    refused(.planMismatch, replace(), record.withSuccessor(variant(role: .guardian)))
  }

  func testAPinThatDoesNotRecordTheGuardianInForceIsNotOneToReplace() {
    let unrecorded = VaultPin(
      chainId: 84532, safe: plan().safe, delay: plan().delay, canceller: plan().canceller, guardian: VaultPin.noGuardian)
    refused(.planMismatch, replace(), PairedRecord(peer: peerFor(.main), vaults: [unrecorded]).withSuccessor(successorPeer()))
    let fifty = "0x" + String(repeating: "55", count: 20)
    let other = VaultPin(chainId: 84532, safe: plan().safe, delay: plan().delay, canceller: plan().canceller, guardian: fifty)
    refused(
      .planMismatch, replace(owners: [fifty, mainAddress]),
      PairedRecord(peer: peerFor(.main), vaults: [other]).withSuccessor(successorPeer()))
  }

  func testAReplacementCannotNameAVaultThatIsNotPinned() {
    refused(.planMismatch, replace(safe: "0x" + String(repeating: "99", count: 20)), checkedRecord())
  }

  func testAReplacementWithOtherOwnersOrModulesThanTheStoredOnesIsRefused() {
    let stranger = newGuardianAddress
    let requests = [
      replace(owners: [stranger, mainAddress]), replace(owners: [mainAddress]), replace(owners: [mainAddress, mainAddress]),
      replace(owners: [guardianAddress, mainAddress, stranger]), replace(modules: [plan().delay, stranger]),
    ]
    for request in requests { refused(.planMismatch, request, checkedRecord()) }
  }

  func testAVaultWhosePinWasNeverCheckedIsNotOneToReplaceAGuardianIn() throws {
    let record = try checkedRecord().withProvisional(extra())
    refused(.planMismatch, replace(safe: extra().safe), record)
  }

  func testAReplacementNeedsAPairedPhoneOnThePairedNetwork() {
    refused(.notAvailable, replace(), checkedRecord(), chainId: 1)
    refused(.notAvailable, replace(), .empty)
  }

  private func guardianRecord() -> PairedRecord { PairedRecord(peer: peerFor(.guardian), vaults: [plan().pin]) }

  func testTheGuardianBeingReplacedRebuildsTheSameRequestFromItsOwnPinAndPairing() throws {
    let rebuilt = try PairingRules.replaceable(replace(), chainId: 84532, record: guardianRecord())
    XCTAssertEqual(
      rebuilt.config,
      VaultConfigData(
        safe: plan().safe, delay: plan().delay, canceller: plan().canceller, owner: mainAddress, guardian: guardianAddress,
        cooldownSecs: 86_400, expirationSecs: 604_800))
    XCTAssertEqual(rebuilt.owners, [guardianAddress, mainAddress])
    XCTAssertEqual(rebuilt.newGuardian, newGuardianAddress)
  }

  func testAGuardianWillNotApproveAReplacementThatKeepsItselfOrNamesTheOwner() {
    refused(.planMismatch, replace(newGuardian: guardianAddress), guardianRecord())
    refused(.planMismatch, replace(newGuardian: mainAddress), guardianRecord())
    refused(.planMismatch, replace(newGuardian: VaultPin.noGuardian), guardianRecord())
  }

  func testAGuardianThatIsNotTheRecordedOneForTheVaultRefusesToReplaceIt() {
    let other = VaultPin(
      chainId: 84532, safe: plan().safe, delay: plan().delay, canceller: plan().canceller,
      guardian: "0x" + String(repeating: "55", count: 20))
    refused(.planMismatch, replace(), PairedRecord(peer: peerFor(.guardian), vaults: [other]))
    refused(.planMismatch, replace(owners: [newGuardianAddress, mainAddress]), guardianRecord())
    refused(.planMismatch, replace(safe: "0x" + String(repeating: "99", count: 20)), guardianRecord())
  }

  func testAReplacementPairingIsKeptBesideThePairingInForce() async throws {
    let store = MemoryStore(PairedRecord(peer: peerFor(.main), vaults: [plan().pin]))
    let made = Made()
    let flow = flow(store, made: made, confirmed: successorPeer())
    try flow.beginReplacement(label: "iPhone 15")
    _ = try await flow.compare { _ in true }
    XCTAssertEqual(made.began.count, 1)
    XCTAssertEqual(made.began.first?.0, .main)
    XCTAssertEqual(made.began.first?.1, 0)
    XCTAssertEqual(made.began.first?.2, settings)
    XCTAssertEqual(store.record.peer?.peer, guardianAddress)
    XCTAssertEqual(store.record.successor, successorPeer())
  }

  func testAReplacementPairingTakesItsAccountAndSettingsFromThePairingInForce() throws {
    let inForce = PairedPeer(
      role: .main, own: mainAddress, peer: guardianAddress, peerLabel: "iPhone 15", chainId: 84532, cooldownSecs: 172_800,
      expirationSecs: 604_800, createdAt: 1_765_000_000, account: 3, peerPubkey: "02" + String(repeating: "11", count: 32),
      transcript: String(repeating: "ab", count: 32))
    let made = Made()
    try flow(MemoryStore(PairedRecord(peer: inForce, vaults: [plan().pin])), made: made).beginReplacement(label: "iPhone 15")
    XCTAssertEqual(made.began.first?.1, 3)
    XCTAssertEqual(made.began.first?.2, PairingSettings(chainId: 84532, cooldownSecs: 172_800, expirationSecs: 604_800))
  }

  func testAReplacementPairingIsRefusedWithoutAMainPairingAndACheckedVault() throws {
    let records = [
      PairedRecord.empty,
      PairedRecord(peer: peerFor(.guardian), vaults: [plan().pin]),
      PairedRecord(peer: peerFor(.main), vaults: []),
      try PairedRecord(peer: peerFor(.main), vaults: []).withProvisional(plan().pin),
    ]
    for record in records {
      let flow = flow(MemoryStore(record))
      XCTAssertEqual(code { try flow.beginReplacement(label: "iPhone 15") }, .notAvailable)
    }
  }

  func testPairingAgainWithTheGuardianAlreadyInForceIsNotAReplacement() async throws {
    let store = MemoryStore(PairedRecord(peer: peerFor(.main), vaults: [plan().pin]))
    let flow = flow(store)
    try flow.beginReplacement(label: "iPhone 15")
    let failure = await codeAsync { _ = try await flow.compare { _ in true } }
    XCTAssertEqual(failure, .sameKey)
    XCTAssertNil(store.record.successor)
  }

  func testAReplacementPairingWhoseCodesDifferStoresNothing() async throws {
    let store = MemoryStore(PairedRecord(peer: peerFor(.main), vaults: [plan().pin]))
    let flow = flow(store, confirmed: successorPeer())
    try flow.beginReplacement(label: "iPhone 15")
    let peer = try await flow.compare { _ in false }
    XCTAssertNil(peer)
    XCTAssertNil(store.record.successor)
  }

  func testAPlainPairingAfterAReplacementPairingIsAPlainPairing() async throws {
    let store = MemoryStore(PairedRecord(peer: peerFor(.main), vaults: [plan().pin]))
    let flow = flow(store, confirmed: successorPeer())
    try flow.beginReplacement(label: "iPhone 15")
    flow.cancel()
    try flow.begin(role: .main, account: 0, label: "iPhone 15", settings: settings)
    _ = try await flow.compare { _ in true }
    XCTAssertEqual(store.record.peer?.peer, newGuardianAddress)
    XCTAssertNil(store.record.successor)
  }

  func testTheGuardianThatWasReplacedForgetsTheVaultAndTheMainPhoneTakesTheNewPairing() throws {
    let canceller = "0x2222222222222222222222222222222222222222"
    let after = VaultPin(
      chainId: 84532, safe: plan().safe, delay: plan().delay, canceller: canceller, guardian: newGuardianAddress)
    let guardian = MemoryStore(guardianRecord())
    let guardianFlow = flow(guardian)
    try guardianFlow.stageReplacement(after)
    try guardianFlow.replaced(chainId: 84532, safe: plan().safe, guardian: newGuardianAddress, canceller: canceller)
    XCTAssertEqual(guardian.record.vaults, [])

    let main = MemoryStore(checkedRecord())
    let mainFlow = flow(main)
    try mainFlow.stageReplacement(after)
    try mainFlow.replaced(chainId: 84532, safe: plan().safe, guardian: newGuardianAddress, canceller: canceller)
    XCTAssertEqual(main.record.peer?.peer, newGuardianAddress)
    XCTAssertNil(main.record.successor)
  }

  func testAnUnreadableRecordIsNeverWrittenOver() async throws {
    let store = UnreadableStore()
    let flow = PairingFlow(
      begin: { role, _, _, _ in FakePairing(role) }, store: store, plan: { _, _ in plan() }, signPlan: { _, _ in [] })
    try flow.begin(role: .guardian, account: 0, label: "Pixel 8", settings: nil)
    let failure = await codeAsync { _ = try await flow.compare { _ in true } }
    XCTAssertEqual(failure, .internal)
    XCTAssertEqual(store.writes, 0)
  }

  func testAVaultIsRefusedWhenTheListIsFullAndNothingIsWritten() throws {
    var full = PairedRecord(peer: peerFor(.guardian), vaults: [])
    for id in 1...8 {
      let pin = VaultPin(chainId: UInt64(1000 + id), safe: plan().safe, delay: plan().delay, canceller: plan().canceller)
      full = try full.withVault(pin)
    }
    let store = MemoryStore(full)
    XCTAssertEqual(code { _ = try flow(store).join(["p"]) }, .vaultsFull)
    XCTAssertEqual(store.record, full)
  }

  private func create(
    owner: String = mainAddress, guardian: String = guardianAddress, cooldown: UInt32 = 86_400
  ) -> VaultCreateData {
    VaultCreateData(
      owner: owner, guardian: guardian, cooldownSecs: cooldown, salt: Data(count: 32), nonce: 0,
      maxFeePerGas: "1", maxPriorityFeePerGas: "1")
  }

  private func moved(_ record: PairedRecord, _ signed: Made = Made()) -> PairingFlow {
    PairingFlow(
      begin: { role, _, _, _ in FakePairing(role) }, store: MemoryStore(record), plan: { _, _ in plan() },
      signPlan: { _, _ in [] },
      signMove: { _, pin in
        signed.pins.append(pin)
        return ["vgp1:1/1:MOVED"]
      })
  }

  private func afterReplacement() -> PairedRecord {
    var pin = plan().pin
    pin.guardian = newGuardianAddress
    let peer = PairedPeer(
      role: .main, own: mainAddress, peer: newGuardianAddress, peerLabel: "Pixel 9", chainId: 84532,
      cooldownSecs: 86_400, expirationSecs: 604_800, createdAt: 1_765_000_000, account: 0,
      peerPubkey: "02" + String(repeating: "11", count: 32), transcript: String(repeating: "ab", count: 32))
    return PairedRecord(peer: peer, vaults: [pin])
  }

  func testTheVaultIsHandedToTheGuardianThePinAndThePairingBothName() throws {
    let signed = Made()
    XCTAssertEqual(try moved(afterReplacement(), signed).moveFrame(chainId: 84532, safe: plan().safe.lowercased()), ["vgp1:1/1:MOVED"])
    XCTAssertEqual(signed.pins, [afterReplacement().vaults[0]])
  }

  func testAVaultIsNotHandedOverWhileItsPinStillNamesAnotherGuardian() {
    let signed = Made()
    var before = afterReplacement()
    before.vaults = [plan().pin]
    XCTAssertEqual(code { _ = try moved(before, signed).moveFrame(chainId: 84532, safe: plan().safe) }, .planMismatch)
    XCTAssertTrue(signed.pins.isEmpty)
  }

  func testOnlyTheMainPhoneHandsOverAVaultItHasCheckedOnItsOwnNetwork() {
    var unchecked = afterReplacement()
    unchecked.provisional = plan().pin.key
    let other = "0x" + String(repeating: "99", count: 20)
    let cases: [(PairedRecord, UInt64, String)] = [
      (PairedRecord(peer: peerFor(.guardian), vaults: [plan().pin]), 84532, plan().safe),
      (afterReplacement(), 1, plan().safe), (afterReplacement(), 84532, other), (unchecked, 84532, plan().safe),
      (PairedRecord(peer: nil, vaults: []), 84532, plan().safe),
    ]
    for (record, chain, safe) in cases {
      let signed = Made()
      XCTAssertNotNil(code { _ = try moved(record, signed).moveFrame(chainId: chain, safe: safe) })
      XCTAssertTrue(signed.pins.isEmpty)
    }
  }

  func testTheMainPhoneCreatesOnlyTheVaultItsPairingAgreedOnInAnyLetterCase() throws {
    let peer = peerFor(.main)
    XCTAssertEqual(try PairingRules.creatable(create(), chainId: 84532, peer: peer), peer)
    let upper = create(owner: mainAddress.uppercased().replacingOccurrences(of: "0X", with: "0x"))
    XCTAssertEqual(try PairingRules.creatable(upper, chainId: 84532, peer: peer), peer)
  }

  func testAVaultForAnotherGuardianOwnerChainOrDelayIsRefused() {
    let stranger = "0x1111111111111111111111111111111111111111"
    let peer = peerFor(.main)
    let cases: [(VaultCreateData, UInt64)] = [
      (create(guardian: stranger), 84532), (create(owner: stranger), 84532), (create(), 1),
      (create(cooldown: 172_800), 84532),
    ]
    for (request, chain) in cases {
      XCTAssertEqual(code { _ = try PairingRules.creatable(request, chainId: chain, peer: peer) }, .planMismatch)
    }
  }

  func testAVaultIsRefusedWhenNothingIsPairedOrThisPhoneIsTheGuardian() {
    for peer in [nil, peerFor(.guardian)] {
      XCTAssertEqual(code { _ = try PairingRules.creatable(create(), chainId: 84532, peer: peer) }, .notAvailable)
    }
  }
}
