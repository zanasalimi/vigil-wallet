import XCTest

@testable import VigilSigner

final class RestoredWalletsTests: XCTestCase {
  private let book = Data([1, 2, 3])
  private let restored = Data(repeating: 5, count: BookSection.walletListBytes)
  private let created = Data(repeating: 6, count: BookSection.walletListBytes)
  private let empty = Data([0]) + Data("{\"v\":1}".utf8)

  // The fake seal is a reversible prefix, so a test can read what would be written.
  private func open(_ sealed: Data) -> Data { sealed.dropFirst() }
  private func seal(_ document: Data) -> Data { Data([9]) + document }

  private func run(
    _ sealed: Data, createList: @escaping (Data, Data) throws -> Data = { _, _ in Data(repeating: 6, count: BookSection.walletListBytes) }
  ) throws -> Data {
    try RestoredWallets.seal(
      sealedStore: sealed, restored: restored, emptyBook: book, open: { self.open($0) }, createList: createList,
      seal: { self.seal($0) })
  }

  func testTheListTheCoreReturnsIsStoredBesideAnEmptyBookInTheOneSealedStore() throws {
    let document = open(try run(empty))
    XCTAssertEqual(BookSection.wallets(document), .list(created))
    guard case let .book(stored) = BookSection.read(document) else { return XCTFail("no book") }
    XCTAssertEqual(stored, book)
  }

  func testTheCoreIsAskedToReconcileTheRestoredListAgainstTheBook() throws {
    var seen: (Data, Data)?
    _ = try run(empty) { book, restored in
      seen = (book, restored)
      return self.created
    }
    XCTAssertEqual(seen?.0, book)
    XCTAssertEqual(seen?.1, restored)
  }

  func testACoreThatRefusesTheListFailsTheRestore() {
    XCTAssertThrowsError(try run(empty) { _, _ in throw WalletFailure(code: .unreadable) })
  }

  func testASectionThatIsNotABookIsNeverWrittenOver() {
    let record = Data([0]) + Data("{\"v\":1,\"native\":{\"x\":1}}".utf8)
    XCTAssertThrowsError(try run(record))
  }
}
