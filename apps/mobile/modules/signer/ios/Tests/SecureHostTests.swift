import UIKit
import XCTest

@testable import VigilSigner

final class SecureHostTests: XCTestCase {
  func testTheSecureContainerLeadsAccessibilityToItsContent() {
    let container = SecureContainerView(frame: CGRect(x: 0, y: 0, width: 320, height: 640))
    let elements = container.accessibilityElements as? [UIView]
    XCTAssertEqual(elements?.count, 1)
    XCTAssertTrue(elements?.first === container.contentView)
  }
}
