import XCTest

@testable import VigilSigner

private let mainAddress = "0x3c9229289a6125f7fdf1885a77bb12c37a8d3b4a"
private let guardianAddress = "0x27b1fdb04752bbc536007a920d24acb045561c26"
private let safe = "0x52908400098527886E0F7030069857D2E4169EE7"
private let otherSafe = "0x00000000000000000000000000000000000000a1"
private let chain: UInt64 = 84532

private func peerFor(_ role: PairedRole) -> PairedPeer {
  PairedPeer(
    role: role, own: role == .guardian ? guardianAddress : mainAddress,
    peer: role == .guardian ? mainAddress : guardianAddress, peerLabel: "Pixel 8", chainId: chain,
    cooldownSecs: 86_400, expirationSecs: 604_800, createdAt: 1_765_000_000, account: 0,
    peerPubkey: "02" + String(repeating: "11", count: 32), transcript: String(repeating: "ab", count: 32),
    planSalt: "")
}

private func pin(
  _ safe: String = safe, guardian: String = guardianAddress, chainId: UInt64 = chain, owner: String = mainAddress
) -> VaultPin {
  VaultPin(
    chainId: chainId, safe: safe, delay: "0x8617E340B3D01FA5F11F306F4090FD50E238070D",
    canceller: "0xde709f2102306220921060314715629080e2fb77", guardian: guardian, owner: owner)
}

private func tx(_ safe: String = safe) -> SafeTxData {
  SafeTxData(
    safe: safe, to: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8", value: "1", data: Data(), operation: .call,
    nonce: "4")
}

private final class MemoryStore: PairedStore {
  var record: PairedRecord
  init(_ record: PairedRecord) { self.record = record }
  func read() throws -> PairedRecord { record }
  func write(_ record: PairedRecord) throws { self.record = record }
}

private final class FakeCore: ReleaseCore {
  var calls: [String] = []
  var vaultsSeen: [VaultPin] = []
  var readChain: UInt64 = chain

  func signRelease(peer: PairedPeer, chainId: UInt64, tx: SafeTxData, ownerSignature: Data) throws -> [String] {
    calls.append("sign")
    return ["vgp1:1/1:REQUEST"]
  }

  func readRelease(peer: PairedPeer, _ parts: [String], vaults: [VaultPin]) throws -> ReleasedRequest {
    calls.append("read")
    vaultsSeen = vaults
    return ReleasedRequest(chainId: readChain, tx: tx(), hash: Data(count: 32))
  }

  func answerRelease(peer: PairedPeer, chainId: UInt64, tx: SafeTxData, signature: Data) throws -> [String] {
    calls.append("answer")
    return ["vgp1:1/1:ANSWER"]
  }

  func readAnswer(peer: PairedPeer, chainId: UInt64, tx: SafeTxData, _ parts: [String]) throws -> Data {
    calls.append("accept")
    return Data(count: 65)
  }
}

final class ReleaseFlowTests: XCTestCase {
  private func flow(
    _ role: PairedRole?, vaults: [VaultPin] = [pin()], provisional: [String] = [], core: FakeCore = FakeCore()
  ) -> (ReleaseFlow, FakeCore) {
    let record = PairedRecord(peer: role.map(peerFor), vaults: vaults, provisional: provisional)
    return (ReleaseFlow(store: MemoryStore(record), core: core), core)
  }

  private func code(_ body: () throws -> Void) -> PairFailureCode? {
    do {
      try body()
      return nil
    } catch let failure as PairFailure { return failure.code } catch { return nil }
  }

  func testTheMainPhoneBuildsARequestForAVaultItRecognises() throws {
    let (flow, core) = flow(.main)
    XCTAssertEqual(try flow.request(chainId: chain, tx: tx(), ownerSignature: Data(count: 65)), ["vgp1:1/1:REQUEST"])
    XCTAssertEqual(core.calls, ["sign"])
  }

  func testNothingIsBuiltOrReadWithoutAPairing() {
    let (flow, core) = flow(nil)
    XCTAssertEqual(code { _ = try flow.request(chainId: chain, tx: tx(), ownerSignature: Data(count: 65)) }, .notAvailable)
    XCTAssertEqual(code { _ = try flow.read(["x"]) }, .notAvailable)
    XCTAssertEqual(code { _ = try flow.answer(chainId: chain, tx: tx(), signature: Data(count: 65)) }, .notAvailable)
    XCTAssertEqual(code { _ = try flow.accept(chainId: chain, tx: tx(), ["x"]) }, .notAvailable)
    XCTAssertTrue(core.calls.isEmpty)
  }

  func testEachSideTakesOnlyItsOwnPart() {
    let (main, mainCore) = flow(.main)
    XCTAssertEqual(code { _ = try main.read(["x"]) }, .notAvailable)
    XCTAssertEqual(code { _ = try main.answer(chainId: chain, tx: tx(), signature: Data(count: 65)) }, .notAvailable)
    let (guardian, guardianCore) = flow(.guardian)
    XCTAssertEqual(code { _ = try guardian.request(chainId: chain, tx: tx(), ownerSignature: Data(count: 65)) }, .notAvailable)
    XCTAssertEqual(code { _ = try guardian.accept(chainId: chain, tx: tx(), ["x"]) }, .notAvailable)
    XCTAssertTrue(mainCore.calls.isEmpty && guardianCore.calls.isEmpty)
  }

  func testATransactionForAnUnrecognisedVaultNeverReachesTheCore() {
    let (main, core) = flow(.main)
    XCTAssertEqual(code { _ = try main.request(chainId: chain, tx: tx(otherSafe), ownerSignature: Data(count: 65)) }, .planMismatch)
    XCTAssertEqual(code { _ = try main.accept(chainId: chain, tx: tx(otherSafe), ["x"]) }, .planMismatch)
    // The same Safe address on another network is another vault.
    XCTAssertEqual(code { _ = try main.request(chainId: 1, tx: tx(), ownerSignature: Data(count: 65)) }, .planMismatch)
    let (guardian, guardianCore) = flow(.guardian)
    XCTAssertEqual(code { _ = try guardian.answer(chainId: chain, tx: tx(otherSafe), signature: Data(count: 65)) }, .planMismatch)
    XCTAssertTrue(core.calls.isEmpty && guardianCore.calls.isEmpty)
  }

  func testAVaultThatHasNotPassedTheChainCheckIsNotOneToReleaseFrom() {
    let (main, core) = flow(.main, provisional: [pin().key])
    XCTAssertEqual(code { _ = try main.request(chainId: chain, tx: tx(), ownerSignature: Data(count: 65)) }, .planMismatch)
    let (guardian, guardianCore) = flow(.guardian, provisional: [pin().key])
    XCTAssertEqual(code { _ = try guardian.answer(chainId: chain, tx: tx(), signature: Data(count: 65)) }, .planMismatch)
    XCTAssertTrue(core.calls.isEmpty && guardianCore.calls.isEmpty)
  }

  func testTheGuardianAnswersOnlyForAVaultThatRecordsThisPhone() {
    let (guardian, core) = flow(.guardian, vaults: [pin(guardian: "0x0000000000000000000000000000000000000001")])
    XCTAssertEqual(code { _ = try guardian.answer(chainId: chain, tx: tx(), signature: Data(count: 65)) }, .planMismatch)
    XCTAssertTrue(core.calls.isEmpty)
  }

  func testAVaultOfAnotherOwnerIsNotReleasedFromOnEitherPhone() throws {
    let stranger = "0x1111111111111111111111111111111111111111"
    let (guardian, guardianCore) = flow(.guardian, vaults: [pin(owner: stranger)])
    XCTAssertEqual(code { _ = try guardian.answer(chainId: chain, tx: tx(), signature: Data(count: 65)) }, .planMismatch)
    _ = try guardian.read(["x"])
    XCTAssertEqual(guardianCore.vaultsSeen, [])
    let (main, mainCore) = flow(.main, vaults: [pin(owner: stranger)])
    XCTAssertEqual(code { _ = try main.request(chainId: chain, tx: tx(), ownerSignature: Data(count: 65)) }, .planMismatch)
    XCTAssertEqual(code { _ = try main.accept(chainId: chain, tx: tx(), ["x"]) }, .planMismatch)
    XCTAssertEqual(mainCore.calls + guardianCore.calls.filter { $0 != "read" }, [])
  }

  func testTheGuardiansSignatureForTheVaultWhoseReplacementIsStagedIsRemembered() throws {
    let after = pin(guardian: "0x1111111111111111111111111111111111111111")
    let staged = try PairedRecord(peer: peerFor(.main), vaults: [pin()]).withReplacement(after, nonce: "7")
    let store = MemoryStore(staged)
    _ = try ReleaseFlow(store: store, core: FakeCore()).accept(chainId: chain, tx: tx(), ["x"])
    XCTAssertTrue(store.record.cosigned)
    let plain = MemoryStore(PairedRecord(peer: peerFor(.main), vaults: [pin()]))
    _ = try ReleaseFlow(store: plain, core: FakeCore()).accept(chainId: chain, tx: tx(), ["x"])
    XCTAssertFalse(plain.record.cosigned)
  }

  func testTheCoreIsToldAboutThePinnedVaultsOnly() throws {
    let unchecked = pin(otherSafe)
    let (guardian, core) = flow(.guardian, vaults: [pin(), unchecked], provisional: [unchecked.key])
    _ = try guardian.read(["x"])
    XCTAssertEqual(core.vaultsSeen, [pin()])
  }

  func testARequestReadByAGuardianIsForTheNetworkItPairedOn() {
    let core = FakeCore()
    core.readChain = 1
    let (guardian, _) = flow(.guardian, core: core)
    XCTAssertEqual(code { _ = try guardian.read(["x"]) }, .planMismatch)
  }
}
