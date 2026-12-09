import XCTest

@testable import VigilSigner

final class UnitsTests: XCTestCase {
  func testFormatsBaseUnitsWithTheTokenDecimalsAndCommas() {
    XCTAssertEqual(Units.format("1000000000000000", decimals: 18, symbol: "ETH"), "0.001 ETH")
    XCTAssertEqual(Units.format("1234567500000", decimals: 6, symbol: "USDC"), "1,234,567.5 USDC")
    XCTAssertEqual(Units.format("5000000", decimals: 6, symbol: "USDC"), "5 USDC")
    XCTAssertEqual(Units.format("0", decimals: 18, symbol: "ETH"), "0 ETH")
  }

  func testKeepsEveryDigitOfAValueNoIntegerTypeCouldHold() {
    let max = "115792089237316195423570985008687907853269984665640564039457584007913129639935"
    XCTAssertEqual(
      Units.format(max, decimals: 18, symbol: "ETH"),
      "115,792,089,237,316,195,423,570,985,008,687,907,853,269,984,665,640,564,039,457.584007913129639935 ETH")
  }

  func testATokenWithNoDecimalsShowsWholeUnitsAndANegativeKeepsATrueMinus() {
    XCTAssertEqual(Units.format("42", decimals: 0, symbol: "PTS"), "42 PTS")
    XCTAssertEqual(Units.format("-50000000000000000", decimals: 18, symbol: "ETH"), "−0.05 ETH")
  }

  func testRefusesAnythingThatIsNotADecimalInteger() {
    XCTAssertNil(Units.format("1.5", decimals: 18, symbol: "ETH"))
    XCTAssertNil(Units.format("", decimals: 18, symbol: "ETH"))
    XCTAssertNil(Units.format("0x10", decimals: 18, symbol: "ETH"))
  }

  func testFindsTheSymbolAtTheEndOfAFormattedAmount() {
    XCTAssertEqual(Units.symbolOf("0.001 ETH"), "ETH")
    XCTAssertNil(Units.symbolOf("12345"))
  }

  func testWritesAUnixTimeAsAUTCDate() {
    XCTAssertEqual(DateText.format(0), "1 Jan 1970, 00:00 UTC")
    XCTAssertEqual(DateText.format(1_709_251_199), "29 Feb 2024, 23:59 UTC")
    XCTAssertEqual(DateText.format(1_796_738_580), "8 Dec 2026, 14:03 UTC")
  }

  func testASaturatedExpiryIsNoDateAtAll() {
    XCTAssertNil(DateText.format(UInt64.max))
  }

  func testAnUnreadableAmountNamesItsAsset() {
    let token = "0x" + String(repeating: "22", count: 20)
    XCTAssertEqual(Units.unreadable(raw: "5", asset: .native), "5 (native units)")
    XCTAssertEqual(Units.unreadable(raw: "5", asset: .erc20(token: token)), "5 (\(token))")
  }

  func testAnUnreadableNftAmountShowsContractAndTokenId() {
    let token = "0x" + String(repeating: "22", count: 20)
    let text = Units.unreadable(raw: "-1", asset: .nft(standard: .erc721, token: token, tokenId: "4242"))
    XCTAssertTrue(text.contains(token))
    XCTAssertTrue(text.contains("#4242"))
  }
}
