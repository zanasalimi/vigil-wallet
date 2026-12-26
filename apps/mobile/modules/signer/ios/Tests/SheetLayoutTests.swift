import XCTest

@testable import VigilSigner

final class SheetLayoutTests: XCTestCase {
  func testADragOfAThirdOfTheSheetOrMoreClosesIt() {
    XCTAssertTrue(SheetLayout.shouldDismiss(drag: 175, predictedEnd: 175, height: 500))
    XCTAssertFalse(SheetLayout.shouldDismiss(drag: 174, predictedEnd: 174, height: 500))
  }

  func testAFlickThatWouldCarryPastAThirdClosesIt() {
    XCTAssertTrue(SheetLayout.shouldDismiss(drag: 10, predictedEnd: 400, height: 500))
    XCTAssertFalse(SheetLayout.shouldDismiss(drag: 10, predictedEnd: 100, height: 500))
  }

  func testAnUpwardOrZeroDragNeverClosesIt() {
    XCTAssertFalse(SheetLayout.shouldDismiss(drag: 0, predictedEnd: 900, height: 500))
    XCTAssertFalse(SheetLayout.shouldDismiss(drag: -300, predictedEnd: 900, height: 500))
  }
}
