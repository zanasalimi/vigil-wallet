import SwiftUI
import UIKit
import XCTest

@testable import VigilSigner

@MainActor
final class PresenterTests: XCTestCase {
  private final class Screen {
    var close: ((Int) -> Void)?
    var result: Int?
  }

  private func show(_ screen: Screen, with presenter: Presenter) {
    Task { @MainActor in
      screen.result = await presenter.run(cancelValue: 0) { finish in
        screen.close = finish
        return Text("screen")
      }
    }
  }

  func testAScreenShownRightAfterAnotherClosesIsPresented() async {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 320, height: 640))
    let root = UIViewController()
    window.rootViewController = root
    window.makeKeyAndVisible()
    let presenter = Presenter(top: {
      var top: UIViewController? = root
      while let presented = top?.presentedViewController { top = presented }
      return top
    })

    let first = Screen()
    show(first, with: presenter)
    await waitUntil { root.presentedViewController.map { !$0.isBeingPresented } ?? false }
    first.close?(1)
    await waitUntil { first.result != nil }
    XCTAssertEqual(first.result, 1)

    // The pin pads run back to back, create then confirm; the second has to reach the screen.
    let second = Screen()
    show(second, with: presenter)
    await waitUntil {
      second.close != nil && (root.presentedViewController.map { !$0.isBeingPresented } ?? false)
    }
    XCTAssertNotNil(root.presentedViewController)
    XCTAssertFalse(root.presentedViewController?.isBeingDismissed ?? true)
    second.close?(2)
    await waitUntil { second.result != nil }
    XCTAssertEqual(second.result, 2)
  }

  private func waitUntil(_ condition: () -> Bool) async {
    for _ in 0..<300 where !condition() {
      try? await Task.sleep(nanoseconds: 10_000_000)
    }
  }
}
