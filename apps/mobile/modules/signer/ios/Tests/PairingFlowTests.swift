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
private let newCanceller = "0x2222222222222222222222222222222222222222"

private extension PlannedVault {
  func movedTo(safe: String) -> PlannedVault {
    PlannedVault(
      chainId: chainId, owner: owner, guardian: guardian, cooldownSecs: cooldownSecs, expirationSecs: expirationSecs,
      safe: safe, delay: delay, canceller: canceller)
  }
}

private extension VaultPin {
  func moved(
    chainId: UInt64? = nil, safe: String? = nil, canceller: String? = nil, guardian: String? = nil
  ) -> VaultPin {
    VaultPin(
      chainId: chainId ?? self.chainId, safe: safe ?? self.safe, delay: delay, canceller: canceller ?? self.canceller,
      guardian: guardian ?? self.guardian, owner: owner)
  }
}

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
  var checked: [(UInt64, VaultConfigData)] = []
}

final class PairingFlowTests: XCTestCase {
  private let settings = PairingSettings(chainId: 84532, cooldownSecs: 86_400, expirationSecs: 604_800)

  private let reads = [Data([1])]

  private func flow(
    _ store: MemoryStore, made: Made = Made(), fail: PairFailureCode? = nil, planned: PlannedVault = plan(),
    confirmed: PairedPeer? = nil, holds: Bool = true, holdsFor: ((VaultConfigData) -> Bool)? = nil
  ) -> PairingFlow {
    PairingFlow(
      begin: { role, account, _, settings in
        made.began.append((role, account, settings))
        let pairing = FakePairing(role, fail: fail, confirmed: confirmed)
        made.all.append(pairing)
        return pairing
      }, store: store, plan: { _, _ in planned },
      signPlan: { _, salt in ["vgp1:1/1:SIGNED\(salt.count)"] },
      holds: { chain, config, _ in
        made.checked.append((chain, config))
        return holdsFor?(config) ?? holds
      }, ownerOf: { _ in mainAddress })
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
    plan().pin.moved(safe: "0x" + String(repeating: "12", count: 20))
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
    XCTAssertEqual(store.record.provisional, [extra().key])
  }

  func testACheckedVaultKeepsItsPinWhenTheNextAttemptStarts() throws {
    let store = MemoryStore(PairedRecord(peer: peerFor(.main), vaults: []))
    let flow = flow(store)
    try flow.pinOwn(plan())
    try flow.verified(chainId: 84532, safe: plan().safe, snapshot: reads)
    try flow.pinOwn(plannedLike(extra()))
    XCTAssertEqual(store.record.vaults, [plan().pin, extra()])
    XCTAssertEqual(store.record.provisional, [extra().key])
  }

  func testAVerifiedVaultIsPromotedAndItsPlanSaltIsSpent() throws {
    let store = MemoryStore(PairedRecord(peer: peerFor(.main), vaults: []))
    let flow = flow(store)
    try flow.pinOwn(plan())
    try flow.verified(chainId: 84532, safe: plan().safe.lowercased(), snapshot: reads)
    XCTAssertEqual(store.record.provisional, [])
    XCTAssertEqual(store.record.peer?.planSalt, "")
    XCTAssertEqual(store.record.vaults, [plan().pin])
  }

  func testVerifyingAVaultThatWasNeverPinnedIsRefusedAndChangesNothing() {
    let store = MemoryStore(PairedRecord(peer: peerFor(.main), vaults: []))
    let before = store.record
    XCTAssertEqual(code { try flow(store).verified(chainId: 84532, safe: plan().safe, snapshot: reads) }, .planMismatch)
    XCTAssertEqual(store.record, before)
  }

  func testAVaultIsPromotedOnlyWhenTheCoreAcceptsTheReadsAsThePinnedVault() throws {
    let store = MemoryStore(PairedRecord(peer: peerFor(.main), vaults: []))
    let made = Made()
    let flow = flow(store, made: made, holds: false)
    try flow.pinOwn(plan())
    XCTAssertEqual(code { try flow.verified(chainId: 84532, safe: plan().safe, snapshot: reads) }, .planMismatch)
    XCTAssertEqual(store.record.provisional, [plan().pin.key])
    XCTAssertEqual(store.record.peer?.planSalt, String(repeating: "00", count: 32))
    // What the core is asked is the pin this phone stored and the settings it paired with, never what the app says.
    XCTAssertEqual(made.checked.count, 1)
    XCTAssertEqual(made.checked.first?.0, 84532)
    XCTAssertEqual(
      made.checked.first?.1,
      VaultConfigData(
        safe: plan().safe, delay: plan().delay, canceller: plan().canceller, owner: mainAddress,
        guardian: guardianAddress, cooldownSecs: 86_400, expirationSecs: 604_800))
  }

  func testAGuardianChecksTheVaultAgainstTheOwnerItsPinRecords() throws {
    let store = MemoryStore(PairedRecord(peer: peerFor(.guardian), vaults: []))
    let made = Made()
    let flow = flow(store, made: made)
    _ = try flow.join(["vgp1:1/1:plan"])
    try flow.verified(chainId: 84532, safe: plan().safe, snapshot: reads)
    XCTAssertEqual(made.checked.first?.1.owner, mainAddress)
    XCTAssertEqual(made.checked.first?.1.guardian, guardianAddress)
    XCTAssertEqual(store.record.provisional, [])
  }

  func testALaterPlanDoesNotTakeThePlaceOfAGuardiansUncheckedPin() throws {
    let store = MemoryStore(PairedRecord(peer: peerFor(.guardian), vaults: []))
    var next = 0
    let flow = PairingFlow(
      begin: { role, _, _, _ in FakePairing(role) }, store: store,
      plan: { _, _ in
        next += 1
        return plan().movedTo(safe: "0x" + String(format: "%040x", 0x1000 + next))
      }, signPlan: { _, _ in [] })
    _ = try flow.join(["p"])
    _ = try flow.join(["p"])
    XCTAssertEqual(store.record.vaults.count, 2)
    XCTAssertEqual(store.record.provisional, store.record.vaults.map(\.key))
  }

  private func afterOf(_ pin: VaultPin) -> VaultPin { pin.moved(canceller: newCanceller, guardian: newGuardianAddress) }

  func testAReplacementSignedHereIsStagedAndThePinChangesOnlyOnceTheOldGuardianSignedAndTheCoreAcceptsTheReads()
    throws
  {
    let checked = plan().pin
    let store = MemoryStore(PairedRecord(peer: peerFor(.main), vaults: [checked]).withSuccessor(successorPeer()))
    let made = Made()
    let flow = flow(store, made: made)
    try flow.stageReplacement(afterOf(checked), nonce: "7")
    XCTAssertEqual(store.record.vaults, [checked])
    store.record = store.record.withCosigned(checked.key)
    try flow.replaced(chainId: 84532, safe: checked.safe.lowercased(), snapshot: reads)
    XCTAssertEqual(store.record.vaults, [afterOf(checked)])
    XCTAssertNil(store.record.replacement)
    // The reads are held against the staged pin, so the app cannot name another guardian or canceller.
    XCTAssertEqual(made.checked.first?.1.guardian, newGuardianAddress)
    XCTAssertEqual(made.checked.first?.1.canceller, newCanceller)
  }

  func testTheAppSayingTheChainShowsAReplacementIsNotEnoughWithoutTheOldGuardiansSignature() throws {
    let checked = plan().pin
    let store = MemoryStore(PairedRecord(peer: peerFor(.main), vaults: [checked]).withSuccessor(successorPeer()))
    let flow = flow(store)
    try flow.stageReplacement(afterOf(checked), nonce: "7")
    XCTAssertEqual(code { try flow.replaced(chainId: 84532, safe: checked.safe, snapshot: reads) }, .planMismatch)
    XCTAssertEqual(store.record.vaults, [checked])
    XCTAssertEqual(store.record.peer, peerFor(.main))
  }

  func testAReplacementTheCoreDoesNotRecogniseOnTheChainLeavesTheOldPin() throws {
    let checked = plan().pin
    let store = MemoryStore(PairedRecord(peer: peerFor(.main), vaults: [checked]).withSuccessor(successorPeer()))
    let flow = flow(store, holds: false)
    try flow.stageReplacement(afterOf(checked), nonce: "7")
    store.record = store.record.withCosigned(checked.key)
    XCTAssertEqual(code { try flow.replaced(chainId: 84532, safe: checked.safe, snapshot: reads) }, .planMismatch)
    XCTAssertEqual(store.record.vaults, [checked])
    XCTAssertEqual(store.record.peer?.peer, guardianAddress)
  }

  func testConfirmingAReplacementAgainAfterItWasAppliedIsNotAnError() throws {
    let checked = plan().pin
    let store = MemoryStore(PairedRecord(peer: peerFor(.main), vaults: [checked]).withSuccessor(successorPeer()))
    let flow = flow(store)
    try flow.stageReplacement(afterOf(checked), nonce: "7")
    store.record = store.record.withCosigned(checked.key)
    try flow.replaced(chainId: 84532, safe: checked.safe, snapshot: reads)
    try flow.replaced(chainId: 84532, safe: checked.safe, snapshot: reads)
    XCTAssertEqual(store.record.vaults, [afterOf(checked)])
  }

  func testReadsOfTheOldVaultDoNotConfirmAReplacementThatWasStaged() throws {
    let checked = plan().pin
    let store = MemoryStore(PairedRecord(peer: peerFor(.main), vaults: [checked]).withSuccessor(successorPeer()))
    let flow = PairingFlow(
      begin: { role, _, _, _ in FakePairing(role) }, store: store, plan: { _, _ in plan() }, signPlan: { _, _ in [] },
      holds: { _, config, _ in config.guardian == checked.guardian })
    try flow.stageReplacement(afterOf(checked), nonce: "7")
    store.record = store.record.withCosigned(checked.key)
    XCTAssertNotNil(code { try flow.replaced(chainId: 84532, safe: checked.safe, snapshot: reads) })
  }

  func testAbandoningDropsTheUncheckedPinAndThePlanSaltButNeverACheckedPin() throws {
    let checked = plan().pin.moved(chainId: 1)
    let store = MemoryStore(PairedRecord(peer: peerFor(.main), vaults: [checked]).withSuccessor(successorPeer()))
    let flow = flow(store)
    try flow.pinOwn(plan())
    try flow.abandon()
    XCTAssertEqual(store.record.vaults, [checked])
    XCTAssertEqual(store.record.provisional, [])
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
    modules: [String] = [plan().canceller, plan().delay], newGuardian: String = newGuardianAddress,
    proposed: SafeTxData? = nil
  ) -> ReplaceGuardianData {
    ReplaceGuardianData(
      config: VaultConfigData(
        safe: safe, delay: "0x" + String(repeating: "aa", count: 20), canceller: "0x" + String(repeating: "bb", count: 20),
        owner: "0x" + String(repeating: "cc", count: 20), guardian: "0x" + String(repeating: "dd", count: 20),
        cooldownSecs: 1, expirationSecs: 1),
      owners: owners, modules: modules, newGuardian: newGuardian, safeNonce: "7", proposed: proposed)
  }

  /// What the guardian is sent: the owner's transaction, which its signer will only sign if the core rebuilds it.
  private let ownersTx = SafeTxData(
    safe: "0x" + String(repeating: "11", count: 20), to: "0x" + String(repeating: "22", count: 20), value: "0",
    data: Data([1]), operation: .delegateCall, nonce: "7")

  /// A main phone that paired the new guardian first: the old guardian is still the pairing in force.
  private func checkedRecord() -> PairedRecord {
    PairedRecord(peer: peerFor(.main), vaults: [plan().pin]).withSuccessor(successorPeer())
  }

  private func refused(_ expected: PairFailureCode, _ request: ReplaceGuardianData, _ record: PairedRecord, chainId: UInt64 = 84532) {
    XCTAssertEqual(code { _ = try PairingRules.replaceable(request, chainId: chainId, record: record) }, expected)
  }

  func testAGuardianRefusesAReplacementWithoutTheOwnersTransactionAndTheOwnerRefusesOneWithIt() {
    refused(.planMismatch, replace(), guardianRecord())
    refused(.planMismatch, replace(proposed: ownersTx), checkedRecord())
  }

  func testAnEarlierAttemptThatRunsAfterARetryIsThePinThatApplies() throws {
    let checked = plan().pin
    let store = MemoryStore(PairedRecord(peer: peerFor(.main), vaults: [checked]).withSuccessor(successorPeer()))
    let flow = flow(store, holdsFor: { $0.canceller == newCanceller })
    try flow.stageReplacement(afterOf(checked), nonce: "7")
    store.record = store.record.withCosigned(checked.key)
    try flow.stageReplacement(
      afterOf(checked).moved(canceller: "0x3333333333333333333333333333333333333333"), nonce: "7")
    XCTAssertFalse(store.record.cosigned)
    try flow.replaced(chainId: 84532, safe: checked.safe.lowercased(), snapshot: reads)
    XCTAssertEqual(store.record.vaults, [afterOf(checked)])
    XCTAssertNil(store.record.replacement)
    XCTAssertEqual(store.record.superseded, [])
  }

  func testTheNinthAttemptForOneStepIsRefusedAndALaterStepStartsAfresh() throws {
    let checked = plan().pin
    let store = MemoryStore(PairedRecord(peer: peerFor(.main), vaults: [checked]).withSuccessor(successorPeer()))
    let flow = flow(store)
    for attempt in 0..<PairedRecord.maxAttempts {
      try flow.stageReplacement(afterOf(checked).moved(canceller: String(format: "0x%040x", 0x5000 + attempt)), nonce: "7")
    }
    XCTAssertEqual(store.record.superseded.count, PairedRecord.maxAttempts - 1)
    XCTAssertThrowsError(try flow.stageReplacement(afterOf(checked), nonce: "7")) {
      XCTAssertEqual(($0 as? PairFailure)?.code, .attemptsExhausted)
    }
    try flow.stageReplacement(afterOf(checked), nonce: "8")
    XCTAssertEqual(store.record.superseded, [])
    XCTAssertEqual(store.record.stagedNonce, "8")
  }

  func testTheOwnersProposedTransactionIsCarriedThroughTheRebuildUntouched() throws {
    let proposed = SafeTxData(
      safe: plan().safe, to: mainAddress, value: "0", data: Data([1, 2]), operation: .delegateCall, nonce: "7")
    var sent = replace()
    sent.proposed = proposed
    let rebuilt = try PairingRules.replaceable(sent, chainId: 84532, record: guardianRecord())
    XCTAssertEqual(rebuilt.proposed, proposed)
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
    let unrecorded = plan().pin.moved(guardian: VaultPin.noGuardian)
    refused(.planMismatch, replace(), PairedRecord(peer: peerFor(.main), vaults: [unrecorded]).withSuccessor(successorPeer()))
    let fifty = "0x" + String(repeating: "55", count: 20)
    let other = plan().pin.moved(guardian: fifty)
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
    let rebuilt = try PairingRules.replaceable(replace(proposed: ownersTx), chainId: 84532, record: guardianRecord())
    XCTAssertEqual(
      rebuilt.config,
      VaultConfigData(
        safe: plan().safe, delay: plan().delay, canceller: plan().canceller, owner: mainAddress, guardian: guardianAddress,
        cooldownSecs: 86_400, expirationSecs: 604_800))
    XCTAssertEqual(rebuilt.owners, [guardianAddress, mainAddress])
    XCTAssertEqual(rebuilt.newGuardian, newGuardianAddress)
  }

  func testAGuardianWillNotApproveAReplacementThatKeepsItselfOrNamesTheOwner() {
    refused(.planMismatch, replace(newGuardian: guardianAddress, proposed: ownersTx), guardianRecord())
    refused(.planMismatch, replace(newGuardian: mainAddress, proposed: ownersTx), guardianRecord())
    refused(.planMismatch, replace(newGuardian: VaultPin.noGuardian, proposed: ownersTx), guardianRecord())
  }

  func testAGuardianThatIsNotTheRecordedOneForTheVaultRefusesToReplaceIt() {
    let other = plan().pin.moved(guardian: "0x" + String(repeating: "55", count: 20))
    refused(.planMismatch, replace(), PairedRecord(peer: peerFor(.guardian), vaults: [other]))
    refused(.planMismatch, replace(owners: [newGuardianAddress, mainAddress], proposed: ownersTx), guardianRecord())
    refused(.planMismatch, replace(safe: "0x" + String(repeating: "99", count: 20), proposed: ownersTx), guardianRecord())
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

  func testAPlainPairingAfterACancelledReplacementPairingIsAPlainPairing() async throws {
    let store = MemoryStore(PairedRecord(peer: peerFor(.main), vaults: [plan().pin]))
    let flow = flow(store)
    try flow.beginReplacement(label: "iPhone 15")
    flow.cancel()
    try flow.begin(role: .main, account: 0, label: "iPhone 15", settings: settings)
    _ = try await flow.compare { _ in true }
    XCTAssertEqual(store.record.peer?.peer, guardianAddress)
    XCTAssertNil(store.record.successor)
  }

  func testAPairingWithSomeoneElseIsRefusedWhileACheckedVaultDependsOnTheOneInForce() async throws {
    for role in [PairedRole.main, .guardian] {
      let record = PairedRecord(peer: peerFor(role), vaults: [plan().pin])
      let store = MemoryStore(record)
      let other = PairedPeer(
        role: role, own: peerFor(role).own, peer: "0x" + String(repeating: "77", count: 20), peerLabel: "Other phone",
        chainId: 84532, cooldownSecs: 86_400, expirationSecs: 604_800, createdAt: 1_765_000_000, account: 0,
        peerPubkey: "03" + String(repeating: "33", count: 32), transcript: String(repeating: "ab", count: 32))
      let flow = flow(store, confirmed: other)
      try flow.begin(role: role, account: 0, label: "Other phone", settings: role == .main ? settings : nil)
      let refused = await codeAsync { _ = try await flow.compare { _ in true } }
      XCTAssertEqual(refused, .notAvailable)
      XCTAssertEqual(store.record, record)
    }
  }

  func testPairingAgainWithTheSamePhoneIsFineAndSoIsAFirstPairingChangeBeforeAnyVaultIsChecked() async throws {
    let checked = MemoryStore(PairedRecord(peer: peerFor(.guardian), vaults: [plan().pin]))
    let again = PairedPeer(
      role: .guardian, own: guardianAddress, peer: mainAddress, peerLabel: "iPhone 15", chainId: 84532,
      cooldownSecs: 86_400, expirationSecs: 604_800, createdAt: 1_765_000_000, account: 0,
      peerPubkey: "03" + String(repeating: "44", count: 32), transcript: String(repeating: "ef", count: 32))
    let first = flow(checked, confirmed: again)
    try first.begin(role: .guardian, account: 0, label: "iPhone 15", settings: nil)
    _ = try await first.compare { _ in true }
    XCTAssertEqual(checked.record.peer, again)
    XCTAssertEqual(checked.record.vaults, [plan().pin])

    let none = MemoryStore(try PairedRecord(peer: peerFor(.main), vaults: []).withProvisional(plan().pin))
    let second = flow(none, confirmed: successorPeer())
    try second.begin(role: .main, account: 0, label: "iPhone 15", settings: settings)
    _ = try await second.compare { _ in true }
    XCTAssertEqual(none.record.peer?.peer, newGuardianAddress)
  }

  func testTheGuardianThatWasReplacedKeepsTheVaultNamingTheNewGuardianAndTheMainPhoneTakesTheNewPairing() throws {
    let guardian = MemoryStore(guardianRecord())
    let guardianFlow = flow(guardian)
    try guardianFlow.stageReplacement(afterOf(plan().pin), nonce: "7")
    try guardianFlow.replaced(chainId: 84532, safe: plan().safe, snapshot: reads)
    XCTAssertEqual(guardian.record.vaults, [afterOf(plan().pin)])
    XCTAssertNil(guardian.record.replacement)

    let main = MemoryStore(checkedRecord())
    let mainFlow = flow(main)
    try mainFlow.stageReplacement(afterOf(plan().pin), nonce: "7")
    main.record = main.record.withCosigned(plan().pin.key)
    try mainFlow.replaced(chainId: 84532, safe: plan().safe, snapshot: reads)
    XCTAssertEqual(main.record.peer?.peer, newGuardianAddress)
    XCTAssertNil(main.record.successor)
  }

  func testAGuardianClaimedToBeReplacedWithoutHavingSignedAReplacementKeepsItsPin() {
    let guardian = MemoryStore(guardianRecord())
    XCTAssertEqual(code { try flow(guardian).replaced(chainId: 84532, safe: plan().safe, snapshot: reads) }, .planMismatch)
    XCTAssertEqual(guardian.record.vaults, [plan().pin])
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
    for id in 1...PairedRecord.maxVaults { full = try full.withVault(plan().pin.moved(chainId: UInt64(1000 + id))) }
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
    unchecked.provisional = [plan().pin.key]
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

  // A vault found again from the seed ------------------------------------------------------

  private func recover(
    _ store: MemoryStore, made: Made = Made(), guardian: String = guardianAddress, holds: Bool = true,
    answer: Bool = true, asked: Asked = Asked()
  ) async throws -> VaultPin? {
    try await flow(store, made: made, holds: holds).recovered(
      chainId: 84532, account: 0, safe: plan().safe, delay: plan().delay, canceller: plan().canceller,
      guardian: guardian, cooldownSecs: 86_400, snapshot: reads
    ) { address in
      asked.addresses.append(address)
      return answer
    }
  }

  private final class Asked { var addresses: [String] = [] }

  func testARecoveredVaultIsPinnedNativelyOnceTheUserVouchesForItsGuardian() async throws {
    let store = MemoryStore()
    let asked = Asked()
    let pin = try await recover(store, asked: asked)
    XCTAssertEqual(pin, plan().pin)
    XCTAssertEqual(store.record.vaults, [plan().pin])
    XCTAssertEqual(store.record.provisional, [])
    XCTAssertEqual(asked.addresses, [guardianAddress])
  }

  func testARecoveredVaultIsCheckedAgainstTheOwnerThisPhoneDerivesNotOneTheAppNames() async throws {
    let made = Made()
    _ = try await recover(MemoryStore(), made: made)
    XCTAssertEqual(
      made.checked.first?.1,
      VaultConfigData(
        safe: plan().safe, delay: plan().delay, canceller: plan().canceller, owner: mainAddress,
        guardian: guardianAddress, cooldownSecs: 86_400, expirationSecs: 604_800))
  }

  func testARecoveredVaultTheUserDoesNotVouchForIsNotPinned() async throws {
    let store = MemoryStore()
    let pin = try await recover(store, answer: false)
    XCTAssertNil(pin)
    XCTAssertEqual(store.record, .empty)
  }

  func testARecoveredVaultTheCoreDoesNotAcceptIsRefusedBeforeTheUserIsAsked() async {
    let store = MemoryStore()
    let asked = Asked()
    let refused = await codeAsync { _ = try await self.recover(store, holds: false, asked: asked) }
    XCTAssertEqual(refused, .planMismatch)
    XCTAssertEqual(asked.addresses, [])
    XCTAssertEqual(store.record, .empty)
  }

  func testARecoveredVaultWithTheGuardianThisPhoneIsPairedWithNeedsNoQuestion() async throws {
    let store = MemoryStore(PairedRecord(peer: peerFor(.main), vaults: []))
    let asked = Asked()
    let pin = try await recover(store, asked: asked)
    XCTAssertEqual(pin, plan().pin)
    XCTAssertEqual(asked.addresses, [])
  }

  func testARecoveredVaultIsNotTakenByAGuardianInstall() async {
    let store = MemoryStore(PairedRecord(peer: peerFor(.guardian), vaults: []))
    let refused = await codeAsync { _ = try await self.recover(store) }
    XCTAssertEqual(refused, .notAvailable)
  }

  func testAVaultThatIsAlreadyPinnedWithAnotherGuardianIsNotOverwrittenByARecovery() async {
    let pinned = plan().pin.moved(guardian: "0x" + String(repeating: "55", count: 20))
    let store = MemoryStore(PairedRecord(peer: nil, vaults: [pinned]))
    let refused = await codeAsync { _ = try await self.recover(store) }
    XCTAssertEqual(refused, .planMismatch)
    XCTAssertEqual(store.record.vaults, [pinned])
  }

  // A guardian restored from its words ------------------------------------------------------

  // In these tests this phone's derived account is the main address and the chain's other owner is the guardian one.
  private func recoverGuardian(
    _ store: MemoryStore, made: Made = Made(), owner: String = guardianAddress, holds: Bool = true,
    answer: Bool = true, asked: Asked = Asked()
  ) async throws -> VaultPin? {
    try await flow(store, made: made, holds: holds).recoveredAsGuardian(
      chainId: 84532, safe: plan().safe, delay: plan().delay, canceller: plan().canceller, owner: owner,
      cooldownSecs: 86_400, snapshot: reads
    ) { address in
      asked.addresses.append(address)
      return answer
    }
  }

  private var restoredPin: VaultPin {
    VaultPin(
      chainId: 84532, safe: plan().safe, delay: plan().delay, canceller: plan().canceller, guardian: mainAddress,
      owner: guardianAddress)
  }

  func testARestoredGuardianPinsTheVaultOnceTheUserVouchesForTheOwner() async throws {
    let store = MemoryStore()
    let asked = Asked()
    let made = Made()
    let pin = try await recoverGuardian(store, made: made, asked: asked)
    XCTAssertEqual(pin, restoredPin)
    XCTAssertEqual(store.record.vaults, [restoredPin])
    XCTAssertEqual(store.record.provisional, [])
    XCTAssertEqual(asked.addresses, [guardianAddress])
    XCTAssertEqual(
      made.checked.first?.1,
      VaultConfigData(
        safe: plan().safe, delay: plan().delay, canceller: plan().canceller, owner: guardianAddress,
        guardian: mainAddress, cooldownSecs: 86_400, expirationSecs: 604_800))
  }

  func testARestoredGuardianHoldsAPairingThatNoSignatureCanBeCheckedAgainst() async throws {
    let store = MemoryStore()
    _ = try await recoverGuardian(store)
    let peer = store.record.peer
    XCTAssertEqual(peer?.role, .guardian)
    XCTAssertEqual(peer?.own, mainAddress)
    XCTAssertEqual(peer?.peer, guardianAddress)
    XCTAssertEqual(peer?.cooldownSecs, 86_400)
    XCTAssertEqual(peer?.expirationSecs, 604_800)
    XCTAssertEqual(peer?.peerPubkey, PairedPeer.restoredPubkey)
    XCTAssertEqual(peer?.transcript, PairedPeer.restoredTranscript)
  }

  func testARestoredGuardianIsNotPinnedWhenTheUserDoesNotVouch() async throws {
    let store = MemoryStore()
    let pin = try await recoverGuardian(store, answer: false)
    XCTAssertNil(pin)
    XCTAssertEqual(store.record, .empty)
  }

  func testARestoredGuardianIsRefusedBeforeTheQuestionWhenTheCoreDoesNotAcceptTheReads() async {
    let store = MemoryStore()
    let asked = Asked()
    let refused = await codeAsync { _ = try await self.recoverGuardian(store, holds: false, asked: asked) }
    XCTAssertEqual(refused, .planMismatch)
    XCTAssertEqual(asked.addresses, [])
    XCTAssertEqual(store.record, .empty)
  }

  func testARestoredGuardianRefusesAnOwnerThatIsThisPhoneItself() async {
    let refused = await codeAsync { _ = try await self.recoverGuardian(MemoryStore(), owner: mainAddress) }
    XCTAssertEqual(refused, .planMismatch)
  }

  func testAMainPhoneDoesNotTakeARestoredGuardianRole() async {
    let store = MemoryStore(PairedRecord(peer: peerFor(.main), vaults: []))
    let refused = await codeAsync { _ = try await self.recoverGuardian(store) }
    XCTAssertEqual(refused, .notAvailable)
  }

  func testARestoredGuardianKeepsThePairingItHasAndAsksNothingForAVaultItKnows() async throws {
    let paired = PairedPeer(
      role: .guardian, own: mainAddress, peer: guardianAddress, peerLabel: "iPhone 15", chainId: 84532,
      cooldownSecs: 86_400, expirationSecs: 604_800, createdAt: 1_765_000_000, account: 0,
      peerPubkey: "02" + String(repeating: "11", count: 32), transcript: String(repeating: "ab", count: 32))
    let store = MemoryStore(PairedRecord(peer: paired, vaults: [restoredPin]))
    let asked = Asked()
    let pin = try await recoverGuardian(store, asked: asked)
    XCTAssertEqual(pin, restoredPin)
    XCTAssertEqual(asked.addresses, [])
    XCTAssertEqual(store.record.peer, paired)
  }

  func testARestoredGuardianDoesNotReplaceThePairingItHoldsWithAnotherMainPhone() async {
    let other = PairedPeer(
      role: .guardian, own: mainAddress, peer: newGuardianAddress, peerLabel: "iPhone 15", chainId: 84532,
      cooldownSecs: 86_400, expirationSecs: 604_800, createdAt: 1_765_000_000, account: 0,
      peerPubkey: "02" + String(repeating: "11", count: 32), transcript: String(repeating: "ab", count: 32))
    let store = MemoryStore(PairedRecord(peer: other, vaults: []))
    let refused = await codeAsync { _ = try await self.recoverGuardian(store) }
    XCTAssertEqual(refused, .planMismatch)
    XCTAssertEqual(store.record.peer, other)
  }

  // Forgetting a vault ---------------------------------------------------------------------

  private final class Steps {
    var names: [String] = []
    var asked: [Bool] = []
  }

  private func forget(
    _ store: MemoryStore, confirmed: Bool = true, authorized: Bool = true, steps: Steps = Steps()
  ) async throws -> Bool {
    try await flow(store).forgotten(
      chainId: 84532, safe: plan().safe,
      confirm: { stillGuarding in
        steps.asked.append(stillGuarding)
        steps.names.append("confirm")
        return confirmed
      },
      authorize: {
        steps.names.append("authorize")
        return authorized
      })
  }

  private func guarding() -> PairedRecord { PairedRecord(peer: peerFor(.guardian), vaults: [plan().pin]) }

  func testForgettingAVaultThisPhoneStillGuardsNeedsTheDialogAndThenThePin() async throws {
    let store = MemoryStore(guarding())
    let steps = Steps()
    let done = try await forget(store, steps: steps)
    XCTAssertTrue(done)
    XCTAssertEqual(steps.names, ["confirm", "authorize"])
    XCTAssertEqual(store.record.vaults, [])
    XCTAssertEqual(store.record.peer?.role, .guardian)
  }

  func testAVaultIsKeptWhenTheDialogIsDeclinedOrThePinFails() async throws {
    for (confirmed, authorized) in [(false, true), (true, false)] {
      let store = MemoryStore(guarding())
      let done = try await forget(store, confirmed: confirmed, authorized: authorized)
      XCTAssertFalse(done)
      XCTAssertEqual(store.record, guarding())
    }
  }

  func testThePinIsNotAskedWhenTheDialogIsDeclined() async throws {
    let steps = Steps()
    _ = try await forget(MemoryStore(guarding()), confirmed: false, steps: steps)
    XCTAssertEqual(steps.names, ["confirm"])
  }

  func testAVaultHandedToANewGuardianIsForgottenWithoutThePin() async throws {
    let handed = plan().pin.moved(guardian: newGuardianAddress)
    let store = MemoryStore(PairedRecord(peer: peerFor(.guardian), vaults: [handed]))
    let steps = Steps()
    let done = try await forget(store, steps: steps)
    XCTAssertTrue(done)
    XCTAssertEqual(steps.names, ["confirm"])
    XCTAssertEqual(store.record.vaults, [])
  }

  func testTheDialogIsToldWhetherThisPhoneStillGuardsTheVault() async throws {
    let steps = Steps()
    _ = try await forget(MemoryStore(guarding()), steps: steps)
    let handed = plan().pin.moved(guardian: newGuardianAddress)
    _ = try await forget(MemoryStore(PairedRecord(peer: peerFor(.guardian), vaults: [handed])), steps: steps)
    XCTAssertEqual(steps.asked, [true, false])
  }

  func testForgettingClearsTheUncheckedMarkAndAStagedReplacementOfThatVault() async throws {
    let pin = plan().pin
    var record = PairedRecord(peer: peerFor(.guardian), vaults: [pin])
    record.provisional = [pin.key]
    record.replacement = pin.moved(guardian: newGuardianAddress)
    let store = MemoryStore(record)
    let done = try await forget(store)
    XCTAssertTrue(done)
    XCTAssertEqual(store.record.provisional, [])
    XCTAssertNil(store.record.replacement)
  }

  func testAVaultThisPhoneDoesNotRecogniseCannotBeForgotten() async {
    let store = MemoryStore(PairedRecord(peer: peerFor(.guardian), vaults: []))
    let refused = await codeAsync { _ = try await self.forget(store) }
    XCTAssertEqual(refused, .notAvailable)
  }
}
