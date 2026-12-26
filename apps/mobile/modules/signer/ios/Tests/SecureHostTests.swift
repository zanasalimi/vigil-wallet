import SwiftUI
import UIKit
import XCTest

@testable import VigilSigner

final class SecureHostTests: XCTestCase {
  func testVoiceOverIsPointedAtTheContent() {
    let container = SecureContainerView(frame: CGRect(x: 0, y: 0, width: 320, height: 640))
    XCTAssertTrue(container.contentView.isDescendant(of: container))
    XCTAssertEqual(container.accessibilityElements?.count, 1)
    XCTAssertTrue(container.accessibilityElements?.first as AnyObject === container.contentView)
  }

  private func windowWithContainer() -> (UIWindow, SecureContainerView) {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 320, height: 640))
    let container = SecureContainerView(frame: window.bounds)
    window.addSubview(container)
    window.isHidden = false
    container.layoutIfNeeded()
    return (window, container)
  }

  func testOnScreenTheContentDrawsInTheSecureLayerNotThePlainView() {
    let (_, container) = windowWithContainer()
    XCTAssertTrue(container.isLayerSecured)
    let drawnIn = container.contentView.layer.superlayer
    XCTAssertNotNil(drawnIn)
    XCTAssertFalse(drawnIn === container.layer)
  }

  func testWithoutAProtectedCanvasTheContentIsWithheldAndTheReasonShown() {
    var closed = 0
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 320, height: 640))
    let container = SecureContainerView(frame: window.bounds, findCanvas: { _ in nil })
    container.requireProtection { closed += 1 }
    XCTAssertTrue(container.contentView.isHidden)

    window.addSubview(container)
    window.isHidden = false
    container.layoutIfNeeded()

    XCTAssertFalse(container.isLayerSecured)
    XCTAssertTrue(container.contentView.isHidden)
    let refusal = container.refusal
    XCTAssertNotNil(refusal)
    XCTAssertTrue(container.accessibilityElements?.first as AnyObject === refusal)
    let close = refusal?.descendants(of: UIButton.self).first
    let hit = close.flatMap { button in
      window.hitTest(button.convert(CGPoint(x: button.bounds.midX, y: button.bounds.midY), to: window), with: nil)
    }
    XCTAssertNotNil(close)
    XCTAssertTrue(hit === close)
    close?.sendActions(for: .touchUpInside)
    XCTAssertEqual(closed, 1)
  }

  func testAnEmbeddedFieldIsToldItIsUnprotectedOnceOnScreen() {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 320, height: 640))
    let container = SecureContainerView(frame: window.bounds, findCanvas: { _ in nil })
    var told = 0
    container.onUnprotected = { told += 1 }
    XCTAssertEqual(told, 0)
    window.addSubview(container)
    XCTAssertTrue(container.isShownUnprotected)
    XCTAssertGreaterThan(told, 0)
    XCTAssertFalse(container.contentView.isHidden)
  }

  func testWithAProtectedCanvasTheContentShows() {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 320, height: 640))
    let container = SecureContainerView(frame: window.bounds)
    container.requireProtection {}
    window.addSubview(container)
    window.isHidden = false
    XCTAssertFalse(container.contentView.isHidden)
    XCTAssertNil(container.refusal)
  }

  func testATouchOnAButtonInTheContentReachesTheButton() {
    let (window, container) = windowWithContainer()
    let button = UIButton(type: .system)
    button.frame = CGRect(x: 100, y: 200, width: 120, height: 48)
    container.contentView.addSubview(button)
    container.layoutIfNeeded()
    var taps = 0
    button.addAction(UIAction { _ in taps += 1 }, for: .touchUpInside)
    // The container fills the window from its origin, so the button's centre is known.
    let point = CGPoint(x: button.frame.midX, y: button.frame.midY)
    XCTAssertTrue(
      window.hitTest(point, with: nil) === button, hitReport(point, window, container, button))
    button.sendActions(for: .touchUpInside)
    XCTAssertEqual(taps, 1)
  }

  func testATouchOnHostedSwiftUIContentLandsInTheHostingView() {
    let (window, container) = windowWithContainer()
    let hosting = UIHostingController(
      rootView: Button("Tap") {}.frame(maxWidth: .infinity, maxHeight: .infinity))
    hosting.view.translatesAutoresizingMaskIntoConstraints = false
    container.contentView.addSubview(hosting.view)
    NSLayoutConstraint.activate([
      hosting.view.topAnchor.constraint(equalTo: container.contentView.topAnchor),
      hosting.view.bottomAnchor.constraint(equalTo: container.contentView.bottomAnchor),
      hosting.view.leadingAnchor.constraint(equalTo: container.contentView.leadingAnchor),
      hosting.view.trailingAnchor.constraint(equalTo: container.contentView.trailingAnchor),
    ])
    container.layoutIfNeeded()
    let point = CGPoint(x: 160, y: 320)
    let hit = window.hitTest(point, with: nil)
    XCTAssertNotNil(hit)
    XCTAssertTrue(
      hit?.isDescendant(of: hosting.view) ?? false,
      hitReport(point, window, container, hosting.view))
  }

  /// What each level of the hierarchy returns for the point, so a failure says where the touch
  /// went instead of only that it missed.
  private func hitReport(
    _ point: CGPoint, _ window: UIWindow, _ container: SecureContainerView, _ target: UIView
  ) -> String {
    func name(_ view: UIView?) -> String { view.map { String(describing: type(of: $0)) } ?? "nil" }
    let inContent = container.contentView.convert(point, from: window)
    return [
      "window: \(name(window.hitTest(point, with: nil)))",
      "container: \(name(container.hitTest(container.convert(point, from: window), with: nil)))",
      "content: \(name(container.contentView.hitTest(point, with: nil)))",
      "content bounds \(container.contentView.bounds) frame \(container.contentView.frame)",
      "content hidden \(container.contentView.isHidden) alpha \(container.contentView.alpha)",
      "target frame \(target.frame) in window \(target.convert(target.bounds, to: window))",
      "point in content by conversion \(inContent)",
      "content layer parent \(String(describing: container.contentView.layer.superlayer))",
    ].joined(separator: "; ")
  }

  /// UIKit drops touches for views under an ancestor with interaction off, even when hit testing
  /// names them, so every view between the content and the window has to accept touches.
  func testNoAncestorOfTheContentRefusesTouches() {
    let (window, container) = windowWithContainer()
    var ancestor: UIView? = container.contentView
    while let view = ancestor, view !== window {
      XCTAssertTrue(
        view.isUserInteractionEnabled, "\(type(of: view)) refuses touches above the content")
      ancestor = view.superview
    }
    XCTAssertNotNil(ancestor, "the content is not attached to the window")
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

extension UIView {
  fileprivate func descendants<View: UIView>(of type: View.Type) -> [View] {
    subviews.flatMap { ($0 as? View).map { [$0] } ?? $0.descendants(of: type) }
  }
}
