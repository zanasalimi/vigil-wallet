import XCTest

@testable import VigilSigner

final class AddressGroupsTests: XCTestCase {
  private let address = "0x4C7d2E91b0A3f58C6d1E9a72B4c03F8e51aD92c7"

  func testTheAddressSplitsIntoThePrefixWithFourDigitsThenGroupsOfFourInTwoRowsOfFive() {
    let rows = AddressGroups.rows(address).map { $0.map(\.text) }
    XCTAssertEqual(
      rows, [["0x4C7d", "2E91", "b0A3", "f58C", "6d1E"], ["9a72", "B4c0", "3F8e", "51aD", "92c7"]])
  }

  func testOnlyTheFirstAndTheLastGroupAreEmphasised() {
    let groups = AddressGroups.rows(address).flatMap { $0 }
    XCTAssertTrue(groups.first?.emphasised == true)
    XCTAssertTrue(groups.last?.emphasised == true)
    XCTAssertEqual(groups.filter(\.emphasised).count, 2)
  }

  func testTheGroupsPutBackTogetherAreTheAddress() {
    XCTAssertEqual(AddressGroups.rows(address).flatMap { $0 }.map(\.text).joined(), address)
  }

  func testSomethingThatIsNotAnAddressIsLeftWhole() {
    XCTAssertEqual(AddressGroups.rows("hello").map { $0.map(\.text) }, [["hello"]])
  }
}
