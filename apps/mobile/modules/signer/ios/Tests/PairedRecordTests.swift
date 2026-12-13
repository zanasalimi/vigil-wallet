import XCTest

@testable import VigilSigner

private let vault = VaultPin(
  chainId: 84532, safe: "0x52908400098527886E0F7030069857D2E4169EE7",
  delay: "0x8617E340B3D01FA5F11F306F4090FD50E238070D",
  canceller: "0xde709f2102306220921060314715629080e2fb77",
  guardian: "0x27b1fdb04752bbc536007a920d24acb045561c26", owner: "0x3c9229289a6125f7fdf1885a77bb12c37a8d3b4a")

private let peer = PairedPeer(
  role: .guardian, own: "0x27b1fdb04752bbc536007a920d24acb045561c26",
  peer: "0x3c9229289a6125f7fdf1885a77bb12c37a8d3b4a", peerLabel: "Pixel 8", chainId: 84532,
  cooldownSecs: 86_400, expirationSecs: 604_800, createdAt: 1_765_000_000, account: 0,
  peerPubkey: "02" + String(repeating: "11", count: 32), transcript: String(repeating: "ab", count: 32))

private func text(_ data: Data) -> String { String(decoding: data, as: UTF8.self) }

private func entry(_ chain: String = "1", safe: String = vault.safe) -> String {
  #"{"chainId":"\#(chain)","safe":"\#(safe)","delay":"\#(vault.delay)","canceller":"\#(vault.canceller)","guardian":"\#(vault.guardian)","owner":"\#(vault.owner)"}"#
}

private extension VaultPin {
  func with(
    chainId: UInt64? = nil, safe: String? = nil, canceller: String? = nil, guardian: String? = nil,
    owner: String? = nil
  ) -> VaultPin {
    VaultPin(
      chainId: chainId ?? self.chainId, safe: safe ?? self.safe, delay: delay, canceller: canceller ?? self.canceller,
      guardian: guardian ?? self.guardian, owner: owner ?? self.owner)
  }
}

private extension PairedPeer {
  func with(
    role: PairedRole? = nil, own: String? = nil, peer: String? = nil, label: String? = nil, account: UInt32? = nil,
    pubkey: String? = nil, transcript: String? = nil
  ) -> PairedPeer {
    PairedPeer(
      role: role ?? self.role, own: own ?? self.own, peer: peer ?? self.peer, peerLabel: label ?? peerLabel,
      chainId: chainId, cooldownSecs: cooldownSecs, expirationSecs: expirationSecs, createdAt: createdAt,
      account: account ?? self.account, peerPubkey: pubkey ?? peerPubkey, transcript: transcript ?? self.transcript)
  }
}

private func failure(_ code: PairFailureCode, _ call: () throws -> Any, _ line: UInt = #line) {
  XCTAssertThrowsError(try call(), line: line) { XCTAssertEqual($0 as? PairFailure, PairFailure(code: code), line: line) }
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
    XCTAssertEqual(PairedRecord.read(Data(#"{"native":{"vaults":[\#(entry(safe: "0x12"))]}}"#.utf8)), .empty)
    XCTAssertEqual(PairedRecord.read(Data(#"{"native":{"vaults":[\#(entry("1.5"))]}}"#.utf8)), .empty)
    for sign in ["+1", "-1"] {
      XCTAssertEqual(PairedRecord.read(Data(#"{"native":{"vaults":[\#(entry(sign))]}}"#.utf8)), .empty)
    }
  }

  func testOneBadEntryDiscardsTheWholeListRatherThanPinningTheRest() {
    let good = entry("84532")
    let bad = entry("84532", safe: "nope")
    XCTAssertTrue(PairedRecord.read(Data(#"{"native":{"vaults":[\#(good),\#(bad)]}}"#.utf8)).vaults.isEmpty)
  }

  func testAnOverFullListReadsAsNothingForSigningButIsAnErrorForAWrite() {
    let entries = (1...PairedRecord.maxVaults + 1).map { entry(String($0)) }.joined(separator: ",")
    let document = Data(#"{"native":{"vaults":[\#(entries)]}}"#.utf8)
    XCTAssertThrowsError(try PairedRecord.readStrict(document))
    XCTAssertThrowsError(try PairedRecord.readStrict(Data(#"{"native":"x"}"#.utf8)))
    XCTAssertEqual(PairedRecord.read(document), .empty)
  }

  func testADocumentWithNoNativeSectionIsNobodyPairedNotAnError() throws {
    XCTAssertEqual(try PairedRecord.readStrict(nil), .empty)
    XCTAssertEqual(try PairedRecord.readStrict(Data(#"{"v":1}"#.utf8)), .empty)
  }

  func testAFullListTakesNoFurtherPinAndKeepsThePeer() throws {
    var full = PairedRecord(peer: peer, vaults: [])
    for id in 1...PairedRecord.maxVaults { full = try full.withVault(vault.with(chainId: UInt64(id))) }
    XCTAssertEqual(full.vaults.count, PairedRecord.maxVaults)
    failure(.vaultsFull) { try full.withVault(vault.with(chainId: 99)) }
    XCTAssertEqual(try full.withVault(vault.with(chainId: 3)), full)
  }

  func testTheSameVaultIsNotPinnedTwice() throws {
    let once = try PairedRecord.empty.withVault(vault)
    XCTAssertEqual(once, try once.withVault(vault.with(safe: vault.safe.lowercased())))
    XCTAssertEqual(once.vaults.count, 1)
  }

  func testPinningKeepsThePeerAndASecondChainAddsAnEntry() throws {
    let record = try PairedRecord(peer: peer, vaults: [vault]).withVault(vault.with(chainId: 1))
    XCTAssertEqual(record.vaults.count, 2)
    XCTAssertEqual(record.peer, peer)
    XCTAssertNil(PairedRecord.empty.peer)
  }

  func testAWriteFromTheAppCannotReplaceWhatTheNativeSideStored() throws {
    let stored = PairedRecord.write(Data(#"{"v":1}"#.utf8), PairedRecord(peer: peer, vaults: [vault]))
    let forged = #"{"v":1,"persona":{"x":2},"native":{"vaults":[\#(entry())]}}"#
    let merged = try PairedRecord.carryOver(stored: stored, incoming: Data(forged.utf8))
    XCTAssertEqual(PairedRecord.read(merged), PairedRecord(peer: peer, vaults: [vault]))
    XCTAssertTrue(text(merged).contains(#""persona":{"x":2}"#))
  }

  func testAForgedRecordIsDroppedWhenNothingWasStored() throws {
    let forged = #"{"v":1,"native":{"vaults":[\#(entry())]}}"#
    let merged = try PairedRecord.carryOver(stored: nil, incoming: Data(forged.utf8))
    XCTAssertEqual(PairedRecord.read(merged), .empty)
  }

  func testAnIncomingDocumentThatIsNotAJsonObjectIsRefusedSoTheNativeSectionSurvives() {
    let stored = PairedRecord.write(Data(#"{"v":1}"#.utf8), PairedRecord(peer: peer, vaults: [vault]))
    for junk in ["{{", "", "[1]", "42", #""text""#].map({ Data($0.utf8) }) + [Data([0xA0])] {
      XCTAssertThrowsError(try PairedRecord.carryOver(stored: stored, incoming: junk))
    }
  }

  func testTheFilterInsertsSurviveAWriteAndAReadWithTheRestOfTheRecord() {
    let record = PairedRecord(peer: peer, vaults: [vault], filterInserts: "aW5zZXJ0cw==")
    let document = PairedRecord.write(Data(#"{"v":1}"#.utf8), record)
    XCTAssertEqual(PairedRecord.read(document), record)
    XCTAssertEqual(PairedRecord.read(document).filterInserts, "aW5zZXJ0cw==")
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

  func testAStoreFromBeforeTheInsertsMovedHereHandsOverNothing() {
    let old = Data(#"{"v":1,"persona":{"filterInserts":"bGVnYWN5"}}"#.utf8)
    XCTAssertEqual(PairedRecord.previousInserts(old), "")
    XCTAssertEqual(PairedRecord.previousInserts(nil), "")
  }

  func testAPeerWithAKeyOrTranscriptOfTheWrongShapeMakesTheSectionUnreadable() {
    let written = text(PairedRecord.write(nil, PairedRecord(peer: peer, vaults: [])))
    for broken in [
      written.replacingOccurrences(of: peer.peerPubkey, with: "02zz"),
      written.replacingOccurrences(of: peer.transcript, with: "ab"),
      written.replacingOccurrences(of: #""account":"0""#, with: #""account":"2147483648""#),
    ] {
      XCTAssertThrowsError(try PairedRecord.readStrict(Data(broken.utf8)))
    }
  }

  func testTheAccountKeyAndTranscriptSurviveAWriteAndARead() {
    let record = PairedRecord(peer: peer.with(account: 3), vaults: [])
    XCTAssertEqual(PairedRecord.read(PairedRecord.write(nil, record)), record)
  }

  func testTheProvisionalPinAndThePlanSaltSurviveAWriteAndARead() throws {
    let record = try PairedRecord(peer: peer.withPlanSalt(String(repeating: "11", count: 32)), vaults: [])
      .withProvisional(vault)
    XCTAssertEqual(record.provisional, [vault.key])
    XCTAssertEqual(PairedRecord.read(PairedRecord.write(nil, record)), record)
  }

  func testAProvisionalMarkWithNoSuchPinOrAMalformedSaltReadsAsNothingPaired() {
    XCTAssertEqual(PairedRecord.read(Data(#"{"native":{"vaults":[],"provisional":["1:0xabc"]}}"#.utf8)), .empty)
    let written = text(PairedRecord.write(nil, PairedRecord(peer: peer, vaults: [])))
    let badSalt = written.replacingOccurrences(of: #""transcript":"#, with: #""planSalt":"zz","transcript":"#)
    XCTAssertEqual(PairedRecord.read(Data(badSalt.utf8)), .empty)
  }

  private let newGuardian = "0x1111111111111111111111111111111111111111"
  private var after: VaultPin {
    vault.with(canceller: "0x2222222222222222222222222222222222222222", guardian: newGuardian)
  }
  private var main: PairedPeer { peer.with(role: .main, own: peer.peer, peer: peer.own, label: "iPhone 15") }
  private var successor: PairedPeer {
    main.with(
      peer: newGuardian, label: "Pixel 9", pubkey: "03" + String(repeating: "22", count: 32),
      transcript: String(repeating: "cd", count: 32))
  }
  private func staged() throws -> PairedRecord {
    try PairedRecord(peer: main, vaults: [vault]).withSuccessor(successor).withReplacement(after, nonce: "7")
  }

  func testAStagedReplacementLeavesTheRecordedPinAsItIsUntilTheChainHasConfirmedIt() throws {
    let record = try staged()
    XCTAssertEqual(record.vaults, [vault])
    XCTAssertEqual(record.replacement, after)
  }

  func testAConfirmedReplacementSwapsTheGuardianAndTheCancellerAndClearsTheStage() throws {
    let record = try staged().withCosigned(vault.key).replaced(vault.key)
    XCTAssertEqual(record.vaults, [after])
    XCTAssertNil(record.replacement)
    XCTAssertFalse(record.cosigned)
  }

  func testAReplacementIsNotAppliedBeforeTheOldGuardiansSignatureArrived() throws {
    let staged = try staged()
    XCTAssertEqual(staged.replaced(vault.key), staged)
  }

  func testASignatureForAnotherVaultDoesNotCountAndNeitherDoesAConfirmationForAnotherVault() throws {
    let staged = try staged()
    XCTAssertEqual(staged.withCosigned(vault.with(chainId: 1).key), staged)
    let signed = staged.withCosigned(vault.key)
    XCTAssertEqual(signed.replaced(vault.with(chainId: 1).key), signed)
    let none = PairedRecord(peer: peer, vaults: [vault])
    XCTAssertEqual(none.withCosigned(vault.key), none)
    XCTAssertEqual(none.replaced(vault.key), none)
  }

  func testStagingAgainStartsOverBecauseTheSignatureWasForTheEarlierReplacement() throws {
    let signed = try staged().withCosigned(vault.key)
    XCTAssertTrue(signed.cosigned)
    XCTAssertFalse(try signed.withReplacement(after, nonce: "7").cosigned)
  }

  func testAReplacementIsStagedOnlyForAVaultThatPassedTheChainCheckAndKeepsItsOwner() throws {
    failure(.planMismatch) { try PairedRecord(peer: peer, vaults: []).withReplacement(after, nonce: "7") }
    let unchecked = try PairedRecord(peer: peer, vaults: []).withProvisional(vault)
    failure(.planMismatch) { try unchecked.withReplacement(after, nonce: "7") }
    let other = PairedRecord(peer: peer, vaults: [vault])
    failure(.planMismatch) { try other.withReplacement(after.with(owner: newGuardian), nonce: "7") }
  }

  func testAStagedReplacementSurvivesAWriteAndAReadAndOneForNoVaultReadsAsNothingPaired() throws {
    let record = try staged().withCosigned(vault.key)
    XCTAssertEqual(PairedRecord.read(PairedRecord.write(nil, record)), record)
    let written = text(PairedRecord.write(nil, PairedRecord(peer: peer, vaults: [])))
    let orphan = written.replacingOccurrences(
      of: #""vaults":[]"#,
      with:
        #""vaults":[],"replacement":{"chainId":"1","safe":"\#(vault.safe)","delay":"\#(vault.delay)","canceller":"\#(vault.canceller)","guardian":"\#(newGuardian)","owner":"\#(vault.owner)"}"#
    )
    XCTAssertEqual(PairedRecord.read(Data(orphan.utf8)), .empty)
    let loose = written.replacingOccurrences(of: #""vaults":[]"#, with: #""vaults":[],"cosigned":true"#)
    XCTAssertEqual(PairedRecord.read(Data(loose.utf8)), .empty)
  }

  func testAProvisionalPinSurvivesTakingAnotherPin() throws {
    let provisional = try PairedRecord(peer: peer, vaults: []).withProvisional(vault)
    XCTAssertEqual(try provisional.withVault(vault.with(chainId: 1)).provisional, [vault.key])
  }

  func testTheMainPhonesNewAttemptFreesThePlaceOfTheOneBeforeIt() throws {
    var full = PairedRecord(peer: main, vaults: [])
    for id in 1..<PairedRecord.maxVaults { full = try full.withVault(vault.with(chainId: UInt64(id))) }
    let first = try full.withProvisional(vault.with(chainId: 50))
    let second = try first.withProvisional(vault.with(chainId: 51))
    XCTAssertEqual(second.vaults.count, PairedRecord.maxVaults)
    XCTAssertEqual(second.vaults.last, vault.with(chainId: 51))
    XCTAssertEqual(second.provisional, [vault.with(chainId: 51).key])
    failure(.vaultsFull) { try second.promoted(vault.with(chainId: 51).key).withProvisional(vault.with(chainId: 52)) }
  }

  func testAGuardianKeepsAnUncheckedPinWhenTheNextPlanArrives() throws {
    let next = vault.with(chainId: 2)
    let record = try PairedRecord(peer: peer, vaults: []).withProvisional(vault).withProvisional(next)
    XCTAssertEqual(record.vaults, [vault, next])
    XCTAssertEqual(record.provisional, [vault.key, next.key])
  }

  func testAFullGuardianListGivesUpItsOldestUncheckedPinOnlyToMakeRoom() throws {
    let pins = (1...PairedRecord.maxVaults).map { vault.with(chainId: UInt64($0)) }
    var full = PairedRecord(peer: peer, vaults: [])
    for pin in pins { full = try full.withProvisional(pin) }
    let extra = vault.with(chainId: 99)
    let next = try full.withProvisional(extra)
    XCTAssertEqual(next.vaults, Array(pins.dropFirst()) + [extra])
    XCTAssertEqual(next.provisional, next.vaults.map(\.key))
    var checked = PairedRecord(peer: peer, vaults: [])
    for pin in pins { checked = try checked.withVault(pin) }
    failure(.vaultsFull) { try checked.withProvisional(extra) }
  }

  func testAGuardiansAbandonCallLeavesItsUncheckedPinsAlone() throws {
    let record = try PairedRecord(peer: peer, vaults: []).withProvisional(vault)
    XCTAssertEqual(record.abandoned(), record)
  }

  func testAPairingMadeForAReplacementIsKeptBesideTheOneInForce() {
    let record = PairedRecord(peer: main, vaults: [vault]).withSuccessor(successor)
    XCTAssertEqual(record.peer, main)
    XCTAssertEqual(record.successor, successor)
    XCTAssertEqual(PairedRecord.read(PairedRecord.write(nil, record)), record)
  }

  func testANewerReplacementPairingTakesThePlaceOfAnOlderOne() {
    let other = successor.with(peer: "0x3333333333333333333333333333333333333333")
    XCTAssertEqual(PairedRecord(peer: main, vaults: [vault]).withSuccessor(successor).withSuccessor(other).successor, other)
  }

  func testAConfirmedReplacementMakesTheNewGuardiansPairingTheOneInForce() throws {
    let record = try staged().withCosigned(vault.key).replaced(vault.key)
    XCTAssertEqual(record.peer, successor)
    XCTAssertNil(record.successor)
    XCTAssertEqual(record.vaults, [after])
  }

  func testAReplacementWithNoPairingForThatGuardianLeavesTheOldPairingAndPin() throws {
    let unpaired = try PairedRecord(peer: main, vaults: [vault]).withReplacement(after, nonce: "7").withCosigned(vault.key)
    XCTAssertEqual(unpaired.replaced(vault.key), unpaired)
    let elsewhere = successor.with(peer: "0x3333333333333333333333333333333333333333")
    let other = try PairedRecord(peer: main, vaults: [vault]).withSuccessor(elsewhere).withReplacement(after, nonce: "7")
      .withCosigned(vault.key)
    XCTAssertEqual(other.replaced(vault.key), other)
  }

  func testTheGuardianThatWasReplacedKeepsTheVaultNowNamingTheNewGuardianSoItCanNoLongerSignForIt() throws {
    let record = try PairedRecord(peer: peer, vaults: [vault]).withReplacement(after, nonce: "7")
    let gone = record.handedOver(vault.key)
    XCTAssertEqual(gone.vaults, [after])
    XCTAssertNil(gone.replacement)
    XCTAssertEqual(record.handedOver(vault.with(chainId: 1).key), record)
    let plain = PairedRecord(peer: peer, vaults: [vault])
    XCTAssertEqual(plain.handedOver(vault.key), plain)
  }

  func testASuccessorThatCannotBeReadMakesTheWholeRecordReadAsNothingPaired() {
    let written = text(PairedRecord.write(nil, PairedRecord(peer: main, vaults: [vault]).withSuccessor(successor)))
    let bad = written.replacingOccurrences(of: String(repeating: "cd", count: 32), with: "zz")
    XCTAssertEqual(PairedRecord.read(Data(bad.utf8)), .empty)
  }

  func testAPinWithoutItsGuardianOrOwnerIsNotAPin() {
    let written = text(PairedRecord.write(nil, PairedRecord(peer: peer, vaults: [vault])))
    for field in ["guardian", "owner"] {
      let value = field == "guardian" ? vault.guardian : vault.owner
      let broken = written.replacingOccurrences(of: #","\#(field)":"\#(value)""#, with: "")
      XCTAssertEqual(PairedRecord.read(Data(broken.utf8)), .empty, field)
    }
  }

  func testAValueOfTheWrongTypeIsUnreadableNeverCoerced() {
    let written = text(PairedRecord.write(nil, PairedRecord(peer: peer, vaults: [vault])))
    for broken in [
      written.replacingOccurrences(of: #""cooldownSecs":"86400""#, with: #""cooldownSecs":86400"#),
      written.replacingOccurrences(of: #""cooldownSecs":"86400""#, with: #""cooldownSecs":"4294967296""#),
      written.replacingOccurrences(of: #""cooldownSecs":"86400""#, with: #""cooldownSecs":"+86400""#),
      written.replacingOccurrences(of: #""role":"guardian""#, with: #""role":"stranger""#),
      written.replacingOccurrences(of: #""vaults":["#, with: #""vaults":5,"x":["#),
      written.replacingOccurrences(of: #""peer":{"#, with: #""peer":[],"x":{"#),
    ] {
      XCTAssertThrowsError(try PairedRecord.readStrict(Data(broken.utf8)))
    }
  }
}
