import XCTest

@testable import VigilSigner

final class FlowRowsTests: XCTestCase {
  func testChipsThatFitShareARowAndTheRestWrapInOrder() {
    XCTAssertEqual(FlowRows.rows(widths: [100, 100, 100], available: 250, gap: 8), [[0, 1], [2]])
  }

  func testTheGapCountsTowardTheWidth() {
    XCTAssertEqual(FlowRows.rows(widths: [100, 100], available: 205, gap: 8), [[0], [1]])
    XCTAssertEqual(FlowRows.rows(widths: [100, 100], available: 208, gap: 8), [[0, 1]])
  }

  func testAChipWiderThanTheRowStillGetsARowOfItsOwn() {
    XCTAssertEqual(FlowRows.rows(widths: [400, 50, 50], available: 300, gap: 8), [[0], [1, 2]])
  }

  func testNoChipsGiveNoRows() {
    XCTAssertEqual(FlowRows.rows(widths: [], available: 300, gap: 8), [])
  }
}
