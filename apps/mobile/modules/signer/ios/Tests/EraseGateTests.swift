import XCTest

@testable import VigilSigner

final class EraseGateTests: XCTestCase {
  func testThePasswordPathNeedsAnOpenSessionAndAsksForThePassword() {
    XCTAssertEqual(EraseGate.route("password", sessionOpen: true, hasScreenLock: true), .askPassword)
    XCTAssertEqual(EraseGate.route("password", sessionOpen: true, hasScreenLock: false), .askPassword)
    XCTAssertEqual(EraseGate.route("password", sessionOpen: false, hasScreenLock: true), .refused)
  }

  func testTheDevicePathIsTheLockedWalletsWayOutAndAsksForTheScreenLock() {
    XCTAssertEqual(EraseGate.route("device", sessionOpen: false, hasScreenLock: true), .askDeviceCredential)
  }

  func testTheDevicePathIsRefusedWhileASessionIsOpenSoSettingsMustUseThePassword() {
    XCTAssertEqual(EraseGate.route("device", sessionOpen: true, hasScreenLock: true), .refused)
    XCTAssertEqual(EraseGate.route("device", sessionOpen: true, hasScreenLock: false), .refused)
  }

  func testWithoutAScreenLockTheDevicePathIsRefusedRatherThanGatedByADialogAlone() {
    XCTAssertEqual(EraseGate.route("device", sessionOpen: false, hasScreenLock: false), .refused)
  }

  func testAnUnknownPathIsInvalid() {
    XCTAssertEqual(EraseGate.route("", sessionOpen: true, hasScreenLock: true), .invalid)
    XCTAssertEqual(EraseGate.route("Password", sessionOpen: true, hasScreenLock: true), .invalid)
  }
}
