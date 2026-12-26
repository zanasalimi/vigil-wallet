import XCTest

@testable import VigilSigner

final class ImportKeyTextTests: XCTestCase {
  private let digits = String("0123456789abcdefABCDEF00112233445566778899aabbccddeeff0011223344".prefix(64))

  private var expected: Data {
    var bytes = [UInt8]()
    var index = digits.startIndex
    while index < digits.endIndex {
      let next = digits.index(index, offsetBy: 2)
      bytes.append(UInt8(digits[index..<next], radix: 16)!)
      index = next
    }
    return Data(bytes)
  }

  private func parse(_ text: String) -> Data? { ImportKeyText.parse(Data(text.utf8)) }

  func test64HexDigitsAreTheKey() {
    XCTAssertEqual(parse(digits), expected)
  }

  func testA0xPrefixAndTheWhitespaceAPasteBringsAreAccepted() {
    XCTAssertEqual(parse("0x" + digits), expected)
    XCTAssertEqual(parse("0X" + digits), expected)
    XCTAssertEqual(parse("  " + digits + "\r\n"), expected)
  }

  func testAnythingElseIsNoKey() {
    XCTAssertNil(parse(""))
    XCTAssertNil(parse(String(digits.dropFirst())))
    XCTAssertNil(parse(digits + "0"))
    XCTAssertNil(parse(String(digits.prefix(10)) + "g" + String(digits.dropFirst(11))))
    XCTAssertNil(parse("0x0x" + digits))
    XCTAssertNil(parse(String(digits.prefix(31)) + " " + String(digits.dropFirst(32))))
  }

  private func malformed(_ text: String) -> Bool { ImportKeyText.hasNonHex(Data(text.utf8)) }

  func testACharacterThatCanNeverBePartOfAKeyIsCalledOutWhileTyping() {
    XCTAssertTrue(malformed("zzz"))
    XCTAssertTrue(malformed("0x12g4"))
    XCTAssertTrue(malformed(String(digits.prefix(10)) + "-" + String(digits.dropFirst(11))))
  }

  func testAShortOrUnfinishedKeyIsNotMalformedOnlyIncomplete() {
    XCTAssertFalse(malformed(""))
    XCTAssertFalse(malformed("0x"))
    XCTAssertFalse(malformed("0x12ab"))
    XCTAssertFalse(malformed("  " + digits + "\r\n"))
  }
}
