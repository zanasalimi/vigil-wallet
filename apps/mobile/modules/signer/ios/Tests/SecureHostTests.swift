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

  func testTheSecureFieldNeverTakesFocusOrBeginsGestures() {
    let field = InertSecureField()
    XCTAssertFalse(field.canBecomeFirstResponder)
    let tap = UITapGestureRecognizer()
    field.addGestureRecognizer(tap)
    XCTAssertFalse(tap.isEnabled)
    XCTAssertFalse(field.gestureRecognizerShouldBegin(tap))
  }

  func testNoGestureRecognizerOnTheSecureFieldIsLeftEnabled() {
    let container = SecureContainerView(frame: CGRect(x: 0, y: 0, width: 320, height: 640))
    container.layoutIfNeeded()
    let field = container.subviews.compactMap { $0 as? InertSecureField }.first
    XCTAssertNotNil(field)
    XCTAssertTrue((field?.gestureRecognizers ?? []).allSatisfy { !$0.isEnabled })
  }
}
