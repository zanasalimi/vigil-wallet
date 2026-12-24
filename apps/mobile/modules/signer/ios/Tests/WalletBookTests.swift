import XCTest

@testable import VigilSigner

private func listOf(_ tag: UInt8) -> Data { Data(repeating: tag, count: BookSection.walletListBytes) }

private func derived(_ id: UInt32, _ index: UInt32, _ name: String? = nil) -> WalletEntryData {
  WalletEntryData(id: id, kind: .derived(index: index), name: name ?? "Wallet \(id)", address: "0x\(id)", canSign: true)
}

private let main = derived(0, 0, "Main")

private struct NoDevice: Error {}

private final class NoHardware: HardwareDevice {
  func derive(slot: SlotLetter, input: Data) throws -> Data { throw NoDevice() }
}

/// The core's list as a fake sees it: the tag byte names a set of entries.
private struct FakeCore: WalletCore {
  var entries: [UInt8: [WalletEntryData]]

  func maxWallets() -> Int { 8 }

  func view(_ list: Data) throws -> WalletListViewData {
    guard let found = entries[list[0]] else { throw WalletFailure(code: .unreadable) }
    return WalletListViewData(
      entries: found, firstIndex: 0, nextIndex: 1, full: false, keysExhausted: false, discoveryPending: false,
      backupStale: false)
  }

  func nameCheck(_ list: Data, name: String, renaming: UInt32?) throws -> String {
    name.trimmingCharacters(in: .whitespaces)
  }

  func rename(_ list: Data, id: UInt32, name: String) throws -> Data { listOf(9) }
  func markBackedUp(_ list: Data) throws -> Data { listOf(8) }
  func padAddress(position: Int) -> String { "pad\(position)" }
}

private final class FakeStorage: WalletStorage {
  struct Write { let list: Data; let book: Data?; let slotBlob: Data? }

  var stored: BookSection.StoredWallets
  var bookFails = false
  var writes: [Write] = []

  init(_ stored: BookSection.StoredWallets) { self.stored = stored }

  func read() throws -> BookSection.StoredWallets { stored }

  func book() throws -> Data {
    if bookFails { throw WalletFailure(code: .unreadable) }
    return Data([7])
  }

  func write(list: Data, book: Data?, slotBlob: Data?) throws { writes.append(Write(list: list, book: book, slotBlob: slotBlob)) }
}

private final class FakeSession: WalletSession {
  var reconciled: (Data) -> WalletReconciledData = { WalletReconciledData(list: $0, changes: [], unlisted: 0) }
  var created = WalletReconciledData(list: listOf(1), changes: [], unlisted: 0)
  var refuse: WalletFailureCode?

  private func guardRefusal() throws { if let refuse { throw WalletFailure(code: refuse) } }

  var createdCalls = 0
  var fallbackCalls = 0
  func walletListCreate(book: Data, restored: Data?) throws -> WalletReconciledData {
    createdCalls += 1
    return created
  }
  func walletListFallback() throws -> Data {
    fallbackCalls += 1
    return listOf(1)
  }
  func walletListReconcile(list: Data, book: Data) throws -> WalletReconciledData { reconciled(list) }
  func walletListAddOwner(list: Data, index: UInt32) throws -> WalletChangeSetData {
    WalletChangeSetData(list: listOf(4), added: [])
  }
  func ownerAccountAddresses() throws -> [String] { (0..<64).map { "owner\($0)" } }
  func firstWalletIndex() throws -> UInt32 { 0 }
  func walletAddresses(list: Data) throws -> [String] { (0..<8).map { "addr\(list[0])-\($0)" } }
  func walletAddDerived(list: Data, name: String) throws -> WalletChangeData {
    try guardRefusal()
    return WalletChangeData(list: listOf(2), entry: derived(1, 1, name))
  }
  func walletAddWatch(list: Data, address: String, name: String) throws -> WalletChangeData {
    try guardRefusal()
    return WalletChangeData(
      list: listOf(2),
      entry: WalletEntryData(id: 1, kind: .watch, name: name, address: address, canSign: false))
  }
  func walletImportPreview(list: Data, privateKey: Data) throws -> String { "0xpreview" }
  func walletImport(list: Data, privateKey: Data, name: String) throws -> WalletImportedData {
    try guardRefusal()
    return WalletImportedData(
      list: listOf(3),
      entry: WalletEntryData(id: 2, kind: .imported(slot: 0), name: name, address: "0ximp", canSign: true),
      slotBlob: Data([5, 5]))
  }
  func walletRemove(list: Data, book: Data, id: UInt32, password: Data?, hardware: HardwareDevice) throws
    -> WalletRemovedData
  {
    try guardRefusal()
    return WalletRemovedData(
      reconciled: WalletReconciledData(list: listOf(6), changes: [], unlisted: 1), slotBlob: Data([9]))
  }
  func walletDiscoveryAddresses(list: Data) throws -> [String] { (0..<16).map { "disc\($0)" } }
  func walletDiscover(list: Data, book: Data, activity: [Bool]) throws -> WalletChangeSetData {
    WalletChangeSetData(list: listOf(5), added: [derived(3, 3)])
  }
}

final class WalletBookTests: XCTestCase {
  private let core = FakeCore(entries: [
    1: [main], 2: [main, derived(1, 1)], 3: [main], 4: [main], 5: [main], 6: [main], 8: [main], 9: [main],
  ])
  private let session = FakeSession()
  private let storage = FakeStorage(.absent)
  private var events: [[DroppedWallet]] = []
  private var owned: Set<UInt32> = []

  private func makeBook(_ stored: BookSection.StoredWallets = .list(listOf(1))) throws -> WalletBook {
    storage.stored = stored
    let book = WalletBook(
      core: core, session: session, storage: storage, owners: { [unowned self] in owned },
      onChanged: { [unowned self] in events.append($0) })
    try book.open()
    return book
  }

  private func overview(_ book: WalletBook) throws -> WalletsOverview {
    guard case let .ok(overview) = book.result() else { throw WalletFailure(code: .internal) }
    return overview
  }

  func testAnAbsentListIsMadeAndStoredOnce() throws {
    let book = try makeBook(.absent)
    XCTAssertEqual(storage.writes.count, 1)
    XCTAssertEqual(storage.writes[0].list, listOf(1))
    XCTAssertEqual(try overview(book).wallets.map(\.entry.name), ["Main"])
  }

  func testAListTheKeysAgreeWithIsNotWrittenAgain() throws {
    let book = try makeBook()
    XCTAssertTrue(storage.writes.isEmpty)
    XCTAssertTrue(events.isEmpty)
    XCTAssertEqual(try book.addressesForRefresh().count, 8)
  }

  func testAReconciledListIsStoredAndAWalletThatBecameTheGuardianKeyIsReported() throws {
    session.reconciled = { _ in
      WalletReconciledData(list: listOf(2), changes: [.becameGuardian(id: 0, name: "Main")], unlisted: 2)
    }
    let book = try makeBook()
    XCTAssertEqual(storage.writes.map(\.list), [listOf(2)])
    XCTAssertEqual(events, [[DroppedWallet(id: 0, name: "Main")]])
    XCTAssertEqual(try overview(book).unlisted, 2)
  }

  func testAListThatCannotBeReadIsNeverWrittenAndSigningGoesThroughAListInMemory() throws {
    let book = try makeBook(.unreadable)
    XCTAssertTrue(storage.writes.isEmpty)
    guard case let .unreadable(first) = book.result() else { return XCTFail("expected unreadable") }
    XCTAssertEqual(first.entry.name, "Main")
    XCTAssertEqual(try book.signingList(), listOf(1))
    XCTAssertThrowsError(try book.add("Savings")) { XCTAssertEqual($0 as? WalletFailure, WalletFailure(code: .unreadable)) }
    XCTAssertThrowsError(try book.rename(0, name: "x"))
    XCTAssertEqual(try book.addressesForRefresh(), (0..<8).map { "pad\($0)" })
    XCTAssertTrue(storage.writes.isEmpty)
  }

  func testAnUnreadableStoredListIsReplacedByTheCoreFallback() throws {
    _ = try makeBook(.unreadable)
    XCTAssertEqual(session.fallbackCalls, 1)
    XCTAssertEqual(session.createdCalls, 0)
  }

  func testABackupIsNotMadeFromTheFallbackList() throws {
    let book = try makeBook(.unreadable)
    XCTAssertThrowsError(try book.backupList()) { XCTAssertEqual($0 as? WalletFailure, WalletFailure(code: .unreadable)) }
    XCTAssertEqual(try makeBook().backupList(), listOf(1))
  }

  func testBytesThatDecodeToNothingAreTreatedAsAnUnreadableList() throws {
    let book = try makeBook(.list(listOf(77)))
    guard case .unreadable = book.result() else { return XCTFail("expected unreadable") }
    XCTAssertTrue(storage.writes.isEmpty)
  }

  func testABookThatCannotBeReadLeavesTheListAlone() throws {
    storage.bookFails = true
    let book = try makeBook()
    guard case .unreadable = book.result() else { return XCTFail("expected unreadable") }
    XCTAssertTrue(storage.writes.isEmpty)
  }

  func testNothingIsAvailableBeforeTheSessionOpensAndAfterItCloses() throws {
    let book = WalletBook(core: core, session: session, storage: storage, owners: { [] }, onChanged: { _ in })
    XCTAssertEqual(book.result(), .locked)
    XCTAssertThrowsError(try book.signingList()) { XCTAssertEqual($0 as? WalletFailure, WalletFailure(code: .locked)) }
    let opened = try makeBook()
    opened.close()
    XCTAssertEqual(opened.result(), .locked)
    XCTAssertThrowsError(try opened.addressesForRefresh())
  }

  func testAddingAWalletStoresTheListTheCoreReturnedInOneWrite() throws {
    let book = try makeBook()
    XCTAssertEqual(try book.add("Savings").entry.name, "Savings")
    XCTAssertEqual(storage.writes.map(\.list), [listOf(2)])
    XCTAssertEqual(events.count, 1)
    XCTAssertEqual(try overview(book).wallets.count, 2)
  }

  func testARefusedAddStoresNothingAndSaysNothing() throws {
    let book = try makeBook()
    session.refuse = .full
    XCTAssertThrowsError(try book.add("Savings")) { XCTAssertEqual($0 as? WalletFailure, WalletFailure(code: .full)) }
    XCTAssertTrue(storage.writes.isEmpty)
    XCTAssertTrue(events.isEmpty)
  }

  func testAnImportedKeyGoesIntoTheSameWriteAsItsList() throws {
    let book = try makeBook()
    let imported = try book.import(Data(repeating: 1, count: 32), name: "Old")
    XCTAssertEqual(imported.entry.name, "Old")
    XCTAssertEqual(storage.writes.count, 1)
    XCTAssertEqual(storage.writes[0].list, listOf(3))
    XCTAssertEqual(storage.writes[0].slotBlob, Data([5, 5]))
  }

  func testARefusedImportStoresNothing() throws {
    let book = try makeBook()
    session.refuse = .keyHeld
    XCTAssertThrowsError(try book.import(Data(count: 32), name: "Old"))
    XCTAssertTrue(storage.writes.isEmpty)
  }

  func testRemovingStoresTheReconciledListWithTheDeletedKeysSlot() throws {
    let book = try makeBook()
    try book.remove(1, password: nil, hardware: NoHardware())
    XCTAssertEqual(storage.writes.count, 1)
    XCTAssertEqual(storage.writes[0].list, listOf(6))
    XCTAssertEqual(storage.writes[0].slotBlob, Data([9]))
    XCTAssertEqual(try overview(book).unlisted, 1)
  }

  func testARenameStoresTheRenamedList() throws {
    let book = try makeBook()
    try book.rename(0, name: "Everyday")
    XCTAssertEqual(storage.writes.map(\.list), [listOf(9)])
  }

  func testDiscoveryStoresWhatItFinds() throws {
    let book = try makeBook()
    XCTAssertNil(try book.discoveryAddresses())
    let addresses = (0..<16).map { "disc\($0)" }
    XCTAssertEqual(
      try book.discover(addresses: addresses, activity: Array(repeating: false, count: 16)).map(\.entry.id), [3])
    XCTAssertEqual(storage.writes.map(\.list), [listOf(5)])
  }

  func testAnswersReadForAnotherPersonasAddressesAreRefusedAndNothingIsStored() throws {
    let book = try makeBook()
    let others = (0..<16).map { "other\($0)" }

    XCTAssertThrowsError(try book.discover(addresses: others, activity: Array(repeating: true, count: 16))) {
      XCTAssertEqual(($0 as? WalletFailure)?.code, .locked)
    }
    XCTAssertTrue(storage.writes.isEmpty)
  }

  func testARecoveredOwnerIsStoredWithTheBookInOneWrite() throws {
    let book = try makeBook()
    try book.recovered(book: Data([1, 2, 3]), ownerIndex: 5, slotBlob: nil)
    XCTAssertEqual(storage.writes.count, 1)
    XCTAssertEqual(storage.writes[0].book, Data([1, 2, 3]))
  }

  func testABackupMarksTheListBackedUp() throws {
    let book = try makeBook()
    try book.markBackedUp()
    XCTAssertEqual(storage.writes.map(\.list), [listOf(8)])
  }

  func testAWalletThatKeysAnOwnerPairingIsMarked() throws {
    owned = [0]
    let book = try makeBook()
    XCTAssertEqual(try overview(book).wallets.map(\.ownsVault), [true])
    XCTAssertEqual(book.walletOfAccount(0), 0)
    XCTAssertNil(book.walletOfAccount(4))
  }

  func testNamesAreCheckedAgainstTheStoredList() throws {
    let book = try makeBook()
    XCTAssertEqual(try book.checkName(" Hi ", renaming: nil), "Hi")
  }
}
