import XCTest

@testable import VigilSigner

private let vault = VaultPin(
  chainId: 84532, safe: "0x52908400098527886E0F7030069857D2E4169EE7",
  delay: "0x8617E340B3D01FA5F11F306F4090FD50E238070D",
  canceller: "0xde709f2102306220921060314715629080e2fb77")

private let peer = PairedPeer(
  role: .guardian, own: "0x27b1fdb04752bbc536007a920d24acb045561c26",
  peer: "0x3c9229289a6125f7fdf1885a77bb12c37a8d3b4a", peerLabel: "Pixel 8", chainId: 84532,
  cooldownSecs: 86_400, expirationSecs: 604_800, createdAt: 1_765_000_000, account: 0,
  peerPubkey: "02" + String(repeating: "11", count: 32), transcript: String(repeating: "ab", count: 32))

private func text(_ data: Data) -> String { String(decoding: data, as: UTF8.self) }

private func entry(_ chain: String, _ safe: String, _ delay: String, _ canceller: String) -> String {
  #"{"chainId":"\#(chain)","safe":"\#(safe)","delay":"\#(delay)","canceller":"\#(canceller)"}"#
}

final class PairedRecordTests: XCTestCase {
  func testADocumentNobodyWroteToReadsAsNothingPaired() {
    XCTAssertEqual(PairedRecord.read(nil), .empty)
    XCTAssertEqual(PairedRecord.read(Data()), .empty)
    XCTAssertEqual(PairedRecord.read(Data([0xA0])), .empty)
    XCTAssertEqual(PairedRecord.read(Data(#"{"v":1,"persona":{}}"#.utf8)), .empty)
  }

  func testARecordSurvivesAWriteAndARead() {
    let record = PairedRecord(peer: peer, vaults: [vault])
    let document = PairedRecord.write(Data(#"{"v":1,"persona":{"a":1}}"#.utf8), record)
    XCTAssertEqual(PairedRecord.read(document), record)
    XCTAssertTrue(text(document).contains(#""persona":{"a":1}"#))
  }

  func testWritingIntoAnEmptyStoreProducesADocumentTheAppCanOpen() {
    for empty in [nil, Data(), Data([0xA0])] {
      let document = PairedRecord.write(empty, PairedRecord(peer: nil, vaults: [vault]))
      XCTAssertTrue(text(document).contains(#""v":1"#))
      XCTAssertEqual(PairedRecord.read(document).vaults, [vault])
    }
  }

  func testAMalformedDocumentReadsAsNothingPaired() {
    XCTAssertEqual(PairedRecord.read(Data("not json".utf8)), .empty)
    XCTAssertEqual(PairedRecord.read(Data(#"{"native":"x"}"#.utf8)), .empty)
    let badAddress = #"{"native":{"vaults":[\#(entry("1", "0x12", vault.delay, vault.canceller))]}}"#
    XCTAssertEqual(PairedRecord.read(Data(badAddress.utf8)), .empty)
    let badChain = #"{"native":{"vaults":[\#(entry("1.5", vault.safe, vault.delay, vault.canceller))]}}"#
    XCTAssertEqual(PairedRecord.read(Data(badChain.utf8)), .empty)
  }

  func testOneBadEntryDiscardsTheWholeList() {
    let good = entry("84532", vault.safe, vault.delay, vault.canceller)
    let bad = entry("84532", "nope", vault.delay, vault.canceller)
    XCTAssertTrue(PairedRecord.read(Data(#"{"native":{"vaults":[\#(good),\#(bad)]}}"#.utf8)).vaults.isEmpty)
  }

  func testMoreVaultsThanAPersonaCanHaveAreRefused() {
    let entries = (1...9).map { entry(String($0), vault.safe, vault.delay, vault.canceller) }.joined(separator: ",")
    XCTAssertTrue(PairedRecord.read(Data(#"{"native":{"vaults":[\#(entries)]}}"#.utf8)).vaults.isEmpty)
  }

  func testAWriteFromTheAppCannotReplaceWhatTheNativeSideStored() throws {
    let stored = PairedRecord.write(Data(#"{"v":1}"#.utf8), PairedRecord(peer: peer, vaults: [vault]))
    let forged =
      #"{"v":1,"persona":{"x":2},"native":{"vaults":[\#(entry("1", vault.safe, vault.safe, vault.safe))]}}"#
    let merged = try PairedRecord.carryOver(stored: stored, incoming: Data(forged.utf8))
    XCTAssertEqual(PairedRecord.read(merged), PairedRecord(peer: peer, vaults: [vault]))
    XCTAssertTrue(text(merged).contains(#""persona":{"x":2}"#))
  }

  func testAForgedRecordIsDroppedWhenNothingWasStored() throws {
    let forged = #"{"v":1,"native":{"vaults":[\#(entry("1", vault.safe, vault.safe, vault.safe))]}}"#
    let merged = try PairedRecord.carryOver(stored: nil, incoming: Data(forged.utf8))
    XCTAssertEqual(PairedRecord.read(merged), .empty)
  }

  func testAnIncomingDocumentThatIsNotAJsonObjectIsRefused() {
    let stored = PairedRecord.write(Data(#"{"v":1}"#.utf8), PairedRecord(peer: peer, vaults: [vault]))
    for junk in ["{{", "", "[1]", "42", #""text""#].map({ Data($0.utf8) }) + [Data([0xA0])] {
      XCTAssertThrowsError(try PairedRecord.carryOver(stored: stored, incoming: junk))
    }
  }

  func testAnOverFullListIsAnErrorForAWriteAndNothingForSigning() {
    let entries = (1...9).map { entry(String($0), vault.safe, vault.delay, vault.canceller) }.joined(separator: ",")
    let document = Data(#"{"native":{"vaults":[\#(entries)]}}"#.utf8)
    XCTAssertThrowsError(try PairedRecord.readStrict(document))
    XCTAssertThrowsError(try PairedRecord.readStrict(Data(#"{"native":"x"}"#.utf8)))
    XCTAssertEqual(PairedRecord.read(document), .empty)
  }

  func testADocumentWithNoNativeSectionIsNobodyPairedNotAnError() throws {
    XCTAssertEqual(try PairedRecord.readStrict(nil), .empty)
    XCTAssertEqual(try PairedRecord.readStrict(Data(#"{"v":1}"#.utf8)), .empty)
  }

  func testAFullListTakesNoNinthPinAndKeepsThePeer() throws {
    var full = PairedRecord(peer: peer, vaults: [])
    for id in 1...8 {
      full = try full.withVault(VaultPin(chainId: UInt64(id), safe: vault.safe, delay: vault.delay, canceller: vault.canceller))
    }
    XCTAssertEqual(full.vaults.count, 8)
    let ninth = VaultPin(chainId: 99, safe: vault.safe, delay: vault.delay, canceller: vault.canceller)
    XCTAssertThrowsError(try full.withVault(ninth)) { XCTAssertEqual($0 as? PairFailure, PairFailure(code: .vaultsFull)) }
    let known = VaultPin(chainId: 3, safe: vault.safe, delay: vault.delay, canceller: vault.canceller)
    XCTAssertEqual(try full.withVault(known), full)
  }

  func testTheProvisionalPinAndThePlanSaltSurviveAWriteAndARead() throws {
    let record = try PairedRecord(peer: peer.withPlanSalt(String(repeating: "11", count: 32)), vaults: []).withProvisional(vault)
    XCTAssertEqual(record.provisional, vault.key)
    XCTAssertEqual(PairedRecord.read(PairedRecord.write(nil, record)), record)
  }

  func testAProvisionalMarkWithNoSuchPinOrAMalformedSaltReadsAsNothingPaired() {
    XCTAssertEqual(PairedRecord.read(Data(#"{"native":{"vaults":[],"provisional":"1:0xabc"}}"#.utf8)), .empty)
    let written = String(decoding: PairedRecord.write(nil, PairedRecord(peer: peer, vaults: [])), as: UTF8.self)
    let badSalt = written.replacingOccurrences(of: #""transcript":"#, with: #""planSalt":"zz","transcript":"#)
    XCTAssertEqual(PairedRecord.read(Data(badSalt.utf8)), .empty)
  }

  private let newGuardian = "0x1111111111111111111111111111111111111111"
  private var main: PairedPeer {
    PairedPeer(
      role: .main, own: peer.peer, peer: peer.own, peerLabel: "iPhone 15", chainId: peer.chainId,
      cooldownSecs: peer.cooldownSecs, expirationSecs: peer.expirationSecs, createdAt: peer.createdAt, account: 0,
      peerPubkey: peer.peerPubkey, transcript: peer.transcript)
  }
  private var successor: PairedPeer {
    PairedPeer(
      role: .main, own: main.own, peer: newGuardian, peerLabel: "Pixel 9", chainId: main.chainId,
      cooldownSecs: main.cooldownSecs, expirationSecs: main.expirationSecs, createdAt: main.createdAt, account: 0,
      peerPubkey: "03" + String(repeating: "22", count: 32), transcript: String(repeating: "cd", count: 32))
  }
  private func staged() throws -> PairedRecord {
    try PairedRecord(peer: main, vaults: [vault]).withSuccessor(successor).withReplacement(after)
  }
  private var after: VaultPin {
    VaultPin(
      chainId: vault.chainId, safe: vault.safe, delay: vault.delay,
      canceller: "0x2222222222222222222222222222222222222222", guardian: newGuardian)
  }

  func testAStagedReplacementLeavesTheRecordedPinAsItIsUntilTheChainHasConfirmedIt() throws {
    let record = try staged()
    XCTAssertEqual(record.vaults, [vault])
    XCTAssertEqual(record.replacement, after)
  }

  func testAConfirmedReplacementSwapsTheGuardianAndTheCancellerAndClearsTheStage() throws {
    let record = try staged().replaced(vault.key, guardian: newGuardian, canceller: after.canceller)
    XCTAssertEqual(record.vaults, [after])
    XCTAssertNil(record.replacement)
  }

  func testAConfirmationForAnotherGuardianCancellerOrVaultChangesNothing() throws {
    let staged = try staged()
    let other = "0x3333333333333333333333333333333333333333"
    XCTAssertEqual(staged.replaced(vault.key, guardian: other, canceller: after.canceller), staged)
    XCTAssertEqual(staged.replaced(vault.key, guardian: newGuardian, canceller: vault.canceller), staged)
    XCTAssertEqual(staged.replaced("1:0xabc", guardian: newGuardian, canceller: after.canceller), staged)
    let none = PairedRecord(peer: peer, vaults: [vault])
    XCTAssertEqual(none.replaced(vault.key, guardian: newGuardian, canceller: after.canceller), none)
  }

  func testAReplacementIsStagedOnlyForAVaultThatPassedTheChainCheck() throws {
    XCTAssertThrowsError(try PairedRecord(peer: peer, vaults: []).withReplacement(after)) {
      XCTAssertEqual($0 as? PairFailure, PairFailure(code: .planMismatch))
    }
    let unchecked = try PairedRecord(peer: peer, vaults: []).withProvisional(vault)
    XCTAssertThrowsError(try unchecked.withReplacement(after)) {
      XCTAssertEqual($0 as? PairFailure, PairFailure(code: .planMismatch))
    }
  }

  func testAStagedReplacementSurvivesAWriteAndARead() throws {
    let record = try staged()
    XCTAssertEqual(PairedRecord.read(PairedRecord.write(nil, record)), record)
  }

  func testAReplacementForNoVaultReadsAsNothingPaired() {
    let orphan =
      #"{"native":{"vaults":[],"replacement":{"chainId":"1","safe":"\#(vault.safe)","delay":"\#(vault.delay)","canceller":"\#(vault.canceller)","guardian":"\#(newGuardian)"}}}"#
    XCTAssertEqual(PairedRecord.read(Data(orphan.utf8)), .empty)
  }

  func testAProvisionalPinSurvivesTakingAnotherPin() throws {
    let provisional = try PairedRecord(peer: peer, vaults: []).withProvisional(vault)
    let other = VaultPin(chainId: 1, safe: vault.safe, delay: vault.delay, canceller: vault.canceller)
    XCTAssertEqual(try provisional.withVault(other).provisional, vault.key)
  }

  func testReplacingTheProvisionalPinFreesItsPlaceInAFullList() throws {
    func pin(_ id: UInt64) -> VaultPin { VaultPin(chainId: id, safe: vault.safe, delay: vault.delay, canceller: vault.canceller) }
    var full = PairedRecord(peer: peer, vaults: [])
    for id in 1...7 { full = try full.withVault(pin(UInt64(id))) }
    let second = try full.withProvisional(pin(50)).withProvisional(pin(51))
    XCTAssertEqual(second.vaults.count, 8)
    XCTAssertEqual(second.vaults.last, pin(51))
    XCTAssertThrowsError(try second.promoted(pin(51).key).withProvisional(pin(52))) {
      XCTAssertEqual($0 as? PairFailure, PairFailure(code: .vaultsFull))
    }
  }

  func testTheSameVaultIsNotPinnedTwice() throws {
    let once = try PairedRecord.empty.withVault(vault)
    let lower = VaultPin(chainId: vault.chainId, safe: vault.safe.lowercased(), delay: vault.delay, canceller: vault.canceller)
    XCTAssertEqual(once, try once.withVault(lower))
    XCTAssertEqual(once.vaults.count, 1)
  }

  func testPinningKeepsThePeerAndASecondChainAddsAnEntry() throws {
    let other = VaultPin(chainId: 1, safe: vault.safe, delay: vault.delay, canceller: vault.canceller)
    let record = try PairedRecord(peer: peer, vaults: [vault]).withVault(other)
    XCTAssertEqual(record.vaults.count, 2)
    XCTAssertEqual(record.peer, peer)
  }

  func testTheFilterInsertsSurviveAWriteAndARead() {
    let record = PairedRecord(peer: peer, vaults: [vault], filterInserts: "aW5zZXJ0cw==")
    let document = PairedRecord.write(Data(#"{"v":1}"#.utf8), record)
    XCTAssertEqual(PairedRecord.read(document), record)
    XCTAssertEqual(PairedRecord.empty.filterInserts, "")
  }

  func testInsertsThatAreNotBase64OrAreFarTooLongMakeTheSectionUnreadable() {
    let tooLong = String(repeating: "A", count: PairedRecord.maxInsertsChars + 4)
    for bad in ["not base64!", tooLong] {
      let document = Data(#"{"native":{"vaults":[],"filterInserts":"\#(bad)"}}"#.utf8)
      XCTAssertThrowsError(try PairedRecord.readStrict(document))
    }
  }

  func testTheInsertsToTakeOutComeFromTheSealedSectionNeverFromWhatTheAppSends() {
    let sealed = PairedRecord.write(
      Data(#"{"v":1,"persona":{"filterInserts":"bGVnYWN5"}}"#.utf8),
      PairedRecord(peer: nil, vaults: [], filterInserts: "c2VhbGVk"))
    XCTAssertEqual(PairedRecord.previousInserts(sealed), "c2VhbGVk")
  }

  func testAStoreFromBeforeTheMoveHandsOverTheAppsOldInsertsOnce() {
    XCTAssertEqual(PairedRecord.previousInserts(Data(#"{"v":1,"persona":{"filterInserts":"bGVnYWN5"}}"#.utf8)), "bGVnYWN5")
    XCTAssertEqual(PairedRecord.previousInserts(Data(#"{"v":1,"persona":{"filterInserts":""}}"#.utf8)), "")
    XCTAssertEqual(PairedRecord.previousInserts(nil), "")
    XCTAssertEqual(PairedRecord.previousInserts(Data(#"{"v":1,"persona":{"filterInserts":"not base64!"}}"#.utf8)), "")
  }

  func testAPeerWithAKeyOrTranscriptOfTheWrongShapeMakesTheSectionUnreadable() throws {
    let written = String(decoding: PairedRecord.write(nil, PairedRecord(peer: peer, vaults: [])), as: UTF8.self)
    for broken in [
      written.replacingOccurrences(of: peer.peerPubkey, with: "02zz"),
      written.replacingOccurrences(of: peer.transcript, with: "ab"),
      written.replacingOccurrences(of: #""account":"0""#, with: #""account":"2147483648""#),
    ] {
      XCTAssertThrowsError(try PairedRecord.readStrict(Data(broken.utf8)))
    }
  }

  func testTheAccountKeyAndTranscriptSurviveAWriteAndARead() {
    let other = PairedPeer(
      role: peer.role, own: peer.own, peer: peer.peer, peerLabel: peer.peerLabel, chainId: peer.chainId,
      cooldownSecs: peer.cooldownSecs, expirationSecs: peer.expirationSecs, createdAt: peer.createdAt, account: 3,
      peerPubkey: peer.peerPubkey, transcript: peer.transcript)
    let record = PairedRecord(peer: other, vaults: [])
    XCTAssertEqual(PairedRecord.read(PairedRecord.write(nil, record)), record)
  }

  func testAPairingMadeForAReplacementIsKeptBesideTheOneInForce() {
    let record = PairedRecord(peer: main, vaults: [vault]).withSuccessor(successor)
    XCTAssertEqual(record.peer, main)
    XCTAssertEqual(record.successor, successor)
    XCTAssertEqual(PairedRecord.read(PairedRecord.write(nil, record)), record)
  }

  func testANewerReplacementPairingTakesThePlaceOfAnOlderOne() {
    let other = PairedPeer(
      role: .main, own: successor.own, peer: "0x3333333333333333333333333333333333333333", peerLabel: "Pixel 9",
      chainId: successor.chainId, cooldownSecs: successor.cooldownSecs, expirationSecs: successor.expirationSecs,
      createdAt: successor.createdAt, account: 0, peerPubkey: successor.peerPubkey, transcript: successor.transcript)
    XCTAssertEqual(PairedRecord(peer: main, vaults: [vault]).withSuccessor(successor).withSuccessor(other).successor, other)
  }

  func testAConfirmedReplacementMakesTheNewGuardiansPairingTheOneInForce() throws {
    let record = try staged().replaced(vault.key, guardian: newGuardian, canceller: after.canceller)
    XCTAssertEqual(record.peer, successor)
    XCTAssertNil(record.successor)
    XCTAssertEqual(record.vaults, [after])
  }

  func testAReplacementWithNoPairingForThatGuardianLeavesTheOldPairingAndPin() throws {
    let unpaired = try PairedRecord(peer: main, vaults: [vault]).withReplacement(after)
    XCTAssertEqual(unpaired.replaced(vault.key, guardian: newGuardian, canceller: after.canceller), unpaired)
    let otherSuccessor = PairedPeer(
      role: .main, own: successor.own, peer: "0x3333333333333333333333333333333333333333", peerLabel: "Pixel 9",
      chainId: successor.chainId, cooldownSecs: successor.cooldownSecs, expirationSecs: successor.expirationSecs,
      createdAt: successor.createdAt, account: 0, peerPubkey: successor.peerPubkey, transcript: successor.transcript)
    let other = try PairedRecord(peer: main, vaults: [vault]).withSuccessor(otherSuccessor).withReplacement(after)
    XCTAssertEqual(other.replaced(vault.key, guardian: newGuardian, canceller: after.canceller), other)
  }

  func testTheGuardianThatWasReplacedForgetsTheVaultOnceTheChainShowsTheNewOne() throws {
    let record = try PairedRecord(peer: peer, vaults: [vault]).withReplacement(after)
    let gone = record.handedOver(vault.key, guardian: newGuardian, canceller: after.canceller)
    XCTAssertEqual(gone.vaults, [])
    XCTAssertNil(gone.replacement)
    let other = "0x3333333333333333333333333333333333333333"
    XCTAssertEqual(record.handedOver(vault.key, guardian: other, canceller: after.canceller), record)
    XCTAssertEqual(record.handedOver(vault.key, guardian: newGuardian, canceller: vault.canceller), record)
  }

  func testASuccessorThatCannotBeReadMakesTheWholeRecordReadAsNothingPaired() {
    let written = text(PairedRecord.write(nil, PairedRecord(peer: main, vaults: [vault]).withSuccessor(successor)))
    let bad = written.replacingOccurrences(of: String(repeating: "cd", count: 32), with: "zz")
    XCTAssertEqual(PairedRecord.read(Data(bad.utf8)), .empty)
  }
}
