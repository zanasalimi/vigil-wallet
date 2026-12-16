import XCTest

@testable import VigilSigner

final class BookSectionTests: XCTestCase {
  private func json(_ object: [String: Any]) throws -> Data {
    try JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])
  }

  private func document(section: [String: Any]?) throws -> Data {
    var root: [String: Any] = ["v": 1, "app": "kept"]
    if let section { root["native"] = section }
    return try json(root)
  }

  private func object(_ data: Data) throws -> [String: Any] {
    try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
  }

  private let legacyRecord: [String: Any] = ["vaults": [Any](), "filterInserts": "AAAA"]

  func testAFrameHasTheSameLengthWhateverTheBookHolds() throws {
    let small = try BookSection.frame(Data(repeating: 7, count: 3))
    let largest = try BookSection.frame(Data(repeating: 9, count: BookSection.maxBookBytes))

    XCTAssertEqual(small.count, BookSection.frameBytes)
    XCTAssertEqual(largest.count, BookSection.frameBytes)
  }

  func testAFrameGivesBackExactlyTheBook() throws {
    let book = Data((0..<33_000).map { UInt8($0 % 251) })

    XCTAssertEqual(BookSection.unframe(try BookSection.frame(book)), book)
  }

  func testABookLargerThanTheCoreCanDecodeIsRefused() {
    XCTAssertThrowsError(try BookSection.frame(Data(count: BookSection.maxBookBytes + 1))) {
      XCTAssertEqual($0 as? BookFailure, BookFailure(code: .unreadable))
    }
  }

  func testAFrameOfTheWrongSizeOrWithALengthPastItsEndReadsAsNothing() throws {
    XCTAssertNil(BookSection.unframe(Data(count: BookSection.frameBytes - 1)))

    var lying = [UInt8](try BookSection.frame(Data(count: 4)))
    lying[0] = 0x7f
    XCTAssertNil(BookSection.unframe(Data(lying)))
  }

  func testDocumentsOfTwoPersonasWithDifferentBooksHaveTheSameLength() throws {
    let empty = try BookSection.write(try document(section: nil), book: Data(count: 12), inserts: "")
    let full = try BookSection.write(
      try document(section: nil), book: Data(repeating: 1, count: BookSection.maxBookBytes), inserts: "")

    XCTAssertEqual(empty.count, full.count)
  }

  func testWritingKeepsTheAppsOwnFieldsAndTheFilterInserts() throws {
    let written = try BookSection.write(
      try document(section: legacyRecord), book: Data([1, 2, 3]), inserts: "QUJD")

    XCTAssertEqual(try object(written)["app"] as? String, "kept")
    guard case .book(let book) = BookSection.read(written) else { return XCTFail("expected a stored book") }
    XCTAssertEqual(book, Data([1, 2, 3]))
    XCTAssertEqual(BookSection.inserts(written), "QUJD")
  }

  func testADocumentWithNoNativeSectionHoldsNoBookYet() throws {
    guard case .nothing = BookSection.read(try document(section: nil)) else { return XCTFail("expected nothing") }
    guard case .nothing = BookSection.read(nil) else { return XCTFail("expected nothing") }
  }

  func testASectionFromBeforeTheBookIsHandedOverAsTheRecordsJson() throws {
    guard case .record(let record) = BookSection.read(try document(section: legacyRecord)) else {
      return XCTFail("expected the legacy record")
    }

    XCTAssertEqual(try object(record)["filterInserts"] as? String, "AAAA")
  }

  func testASectionThatCannotBeReadIsNeverTakenForAnEmptyBook() throws {
    let broken = try json(["v": 1, "native": ["book": "not base64!"]])
    guard case .unreadable = BookSection.read(broken) else { return XCTFail("expected unreadable") }

    let wrongType = try json(["v": 1, "native": "text"])
    guard case .unreadable = BookSection.read(wrongType) else { return XCTFail("expected unreadable") }
  }

  func testTheAppCannotReplaceTheNativeSection() throws {
    let stored = try BookSection.write(try document(section: nil), book: Data([5]), inserts: "QUJD")
    let forged = try json(["v": 1, "native": ["book": "AA=="], "mine": 2])

    let carried = try BookSection.carryOver(stored: stored, incoming: forged)

    XCTAssertEqual(try object(carried)["mine"] as? Int, 2)
    guard case .book(let book) = BookSection.read(carried) else { return XCTFail("expected a stored book") }
    XCTAssertEqual(book, Data([5]))
  }

  func testADocumentThatIsNotAJsonObjectIsRefused() {
    XCTAssertThrowsError(try BookSection.carryOver(stored: nil, incoming: Data("[1]".utf8))) {
      XCTAssertEqual($0 as? UnreadableDocument, UnreadableDocument())
    }
  }

  func testTheGuardianWordsCheckIsKeptInTheSection() throws {
    let stored = try BookSection.write(try document(section: nil), book: Data([5]), inserts: "")
    XCTAssertFalse(BookSection.guardianWordsChecked(stored))

    let checked = try BookSection.markGuardianWordsChecked(stored, unixSeconds: 1_700_000_000)

    XCTAssertTrue(BookSection.guardianWordsChecked(checked))
    XCTAssertEqual(checked.count, stored.count)
  }

  private var list: Data { Data((0..<BookSection.walletListBytes).map { UInt8($0 % 251) }) }

  func testASectionWithNoWalletListReadsAsAbsent() throws {
    XCTAssertEqual(BookSection.wallets(nil), .absent)
    XCTAssertEqual(BookSection.wallets(try document(section: nil)), .absent)
    XCTAssertEqual(BookSection.wallets(try BookSection.write(try document(section: nil), book: Data([1]), inserts: "")), .absent)
  }

  func testTheWalletListIsWrittenWithTheBookAndReadBack() throws {
    let written = try BookSection.write(try document(section: nil), book: Data([1]), inserts: "", wallets: list)

    XCTAssertEqual(BookSection.wallets(written), .list(list))
    guard case let .book(book) = BookSection.read(written) else { return XCTFail("no book") }
    XCTAssertEqual(book, Data([1]))
  }

  func testAWriteAboutSomethingElseKeepsTheStoredWalletList() throws {
    let first = try BookSection.write(try document(section: nil), book: Data([1]), inserts: "", wallets: list)
    let second = try BookSection.write(first, book: Data([2, 2]), inserts: "QUJD")

    XCTAssertEqual(BookSection.wallets(second), .list(list))
    XCTAssertEqual(try BookSection.write(first, book: Data([9]), inserts: "").count, first.count)
  }

  func testAListOfTheWrongSizeOrTextThatIsNotBase64IsUnreadable() throws {
    for value in [("AAAA" as Any), ("not base64!" as Any), (5 as Any)] {
      let section: [String: Any] = ["book": "AA==", "wallets": value]
      XCTAssertEqual(BookSection.wallets(try document(section: section)), .unreadable)
    }
  }

  func testAListOfTheWrongSizeIsNeverWritten() throws {
    XCTAssertThrowsError(try BookSection.write(try document(section: nil), book: Data([1]), inserts: "", wallets: Data(count: 3)))
  }

  func testTheAppCannotReplaceOrDropTheWalletList() throws {
    let stored = try BookSection.write(try document(section: nil), book: Data([5]), inserts: "", wallets: list)
    let forged = try json(["v": 1, "native": ["book": "AA==", "wallets": "AAAA"]])
    XCTAssertEqual(BookSection.wallets(try BookSection.carryOver(stored: stored, incoming: forged)), .list(list))
    let bare = try json(["v": 1])
    XCTAssertEqual(BookSection.wallets(try BookSection.carryOver(stored: stored, incoming: bare)), .list(list))
  }
}
