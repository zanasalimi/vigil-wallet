import XCTest
@testable import VigilSigner

final class DappLogoTests: XCTestCase {
  func testKnownSiteAndItsSubdomainsGetTheirLogo() {
    XCTAssertEqual(DappLogo.forHost("uniswap.org"), .uniswap)
    XCTAssertEqual(DappLogo.forHost("app.uniswap.org"), .uniswap)
    XCTAssertEqual(DappLogo.forHost("APP.1INCH.IO"), .oneInch)
  }

  func testLookAlikesAndUnknownSitesGetNone() {
    XCTAssertNil(DappLogo.forHost("uniswap.org.evil.com"))
    XCTAssertNil(DappLogo.forHost("notuniswap.org"))
    XCTAssertNil(DappLogo.forHost("evil.com"))
    XCTAssertNil(DappLogo.forHost(""))
  }
}
