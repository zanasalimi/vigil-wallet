import XCTest

@testable import VigilSigner

private final class MemoryStorage: InstallAlertStorage {
  var flags: Data? = Data()
  var salt = Data(repeating: 5, count: 32)
  var filter = Data(repeating: 6, count: 128)
  var filterWrites = 0

  func readFlags() throws -> Data? { flags }
  func writeFlags(_ payload: Data) throws { flags = payload }
  func readSalt() throws -> Data { salt }
  func readFilter() throws -> Data { filter }
  func writeFilter(_ filter: Data) throws {
    self.filter = filter
    filterWrites += 1
  }
}

private final class FakeWake: WakeCore {
  var calls: [(FeedPage, Data, Data)] = []
  let verdict: (FeedPage) throws -> Bool

  init(_ verdict: @escaping (FeedPage) throws -> Bool) { self.verdict = verdict }

  func wakeMatches(_ page: FeedPage, installSalt: Data, filter: Data) throws -> Bool {
    calls.append((page, installSalt, filter))
    return try verdict(page)
  }
}

private final class FakeSession: FilterSession {
  var seen: (Data, Data, Data, [FilterEntry])?
  let result: FilterUpdate?

  init(_ result: FilterUpdate?) { self.result = result }

  func updateFilter(installSalt: Data, filter: Data, previousInserts: Data, own: [FilterEntry]) throws
    -> FilterUpdate
  {
    seen = (installSalt, filter, previousInserts, own)
    guard let result else { throw KeyFailure(code: .internal) }
    return result
  }

  func decoyAddress(_ index: UInt32) throws -> String { throw KeyFailure(code: .internal) }
}

private func page(_ tag: UInt8) -> FeedPage {
  FeedPage(envelope: Data(repeating: tag, count: 3), requestHash: Data(repeating: tag, count: 32))
}

final class InstallAlertsTests: XCTestCase {
  func testTheCacheIsTextThatComesBackAsItWent() throws {
    let alerts = InstallAlerts(storage: MemoryStorage(), core: FakeWake { _ in false })
    XCTAssertEqual(try alerts.loadFlags(), "")
    try alerts.saveFlags(#"{"v":1,"note":"é"}"#)
    XCTAssertEqual(try alerts.loadFlags(), #"{"v":1,"note":"é"}"#)
  }

  func testAnInstallWithNoCacheFileReadsAsNone() throws {
    let storage = MemoryStorage()
    storage.flags = nil
    XCTAssertNil(try InstallAlerts(storage: storage, core: FakeWake { _ in false }).loadFlags())
  }

  func testAWakeIsTestedAgainstTheInstallSaltAndFilter() throws {
    let core = FakeWake { _ in true }
    let storage = MemoryStorage()
    XCTAssertTrue(try InstallAlerts(storage: storage, core: core).wakeMatches([page(1)]))
    XCTAssertEqual(core.calls[0].1, storage.salt)
    XCTAssertEqual(core.calls[0].2, storage.filter)
  }

  func testAnyMatchingPageIsEnoughAndLaterPagesAreNotRead() throws {
    let core = FakeWake { $0.envelope.first == 2 }
    XCTAssertTrue(
      try InstallAlerts(storage: MemoryStorage(), core: core).wakeMatches([page(1), page(2), page(3)]))
    XCTAssertEqual(core.calls.count, 2)
  }

  func testNoMatchingPageSaysNo() throws {
    let alerts = InstallAlerts(storage: MemoryStorage(), core: FakeWake { _ in false })
    XCTAssertFalse(try alerts.wakeMatches([page(1), page(2)]))
    XCTAssertFalse(try alerts.wakeMatches([]))
  }

  func testAPageThatDoesNotVerifyCountsAsNothing() throws {
    let core = FakeWake { page in
      if page.envelope.first == 1 { throw KeyFailure(code: .internal) }
      return true
    }
    XCTAssertTrue(try InstallAlerts(storage: MemoryStorage(), core: core).wakeMatches([page(1), page(2)]))
    let none = FakeWake { _ in throw KeyFailure(code: .internal) }
    XCTAssertFalse(try InstallAlerts(storage: MemoryStorage(), core: none).wakeMatches([page(1)]))
  }

  func testAFilterUpdateStoresTheNewFilterAndReturnsTheInserts() throws {
    let storage = MemoryStorage()
    let updated = FilterUpdate(filter: Data(repeating: 9, count: 128), inserts: Data(repeating: 3, count: 64))
    let session = FakeSession(updated)
    let entries = [FilterEntry(chainId: "1", address: "0xabc")]
    let inserts = try InstallAlerts(storage: storage, core: FakeWake { _ in false })
      .updateFilter(session: session, previousInserts: Data([1]), own: entries)
    XCTAssertEqual(inserts, updated.inserts)
    XCTAssertEqual(storage.filter, updated.filter)
    XCTAssertEqual(session.seen?.3, entries)
  }

  func testAFailedFilterUpdateLeavesTheStoredFilterAlone() {
    let storage = MemoryStorage()
    let before = storage.filter
    XCTAssertThrowsError(
      try InstallAlerts(storage: storage, core: FakeWake { _ in false })
        .updateFilter(session: FakeSession(nil), previousInserts: Data(), own: []))
    XCTAssertEqual(storage.filter, before)
    XCTAssertEqual(storage.filterWrites, 0)
  }

  func testPagesFromJavaScriptAreDecodedAndBadOnesLeftOut() {
    let hash = String(repeating: "ab", count: 32)
    let pages = InstallAlerts.pages(from: [
      ["envelope": "AQID", "requestHash": hash],
      ["envelope": "AQID", "requestHash": "ab"],
      ["envelope": "***", "requestHash": hash],
      ["envelope": 5, "requestHash": hash],
      ["requestHash": hash],
    ])
    XCTAssertEqual(pages.count, 1)
    XCTAssertEqual(pages[0].envelope, Data([1, 2, 3]))
    XCTAssertEqual(pages[0].requestHash, Data(repeating: 0xab, count: 32))
  }

  func testTheFlagCacheHasOneSizeWhateverItHolds() throws {
    XCTAssertEqual(try VaultStorage.padFlags(Data()).count, VaultStorage.flagsCapacity)
    XCTAssertEqual(try VaultStorage.padFlags(Data(repeating: 1, count: 300_000)).count, VaultStorage.flagsCapacity)
    XCTAssertThrowsError(try VaultStorage.padFlags(Data(count: VaultStorage.flagsCapacity)))
  }
}
