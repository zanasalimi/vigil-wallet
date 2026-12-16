import ExpoModulesCore
import SwiftUI
import UIKit

/// `VigilGuardianEyes`: the guardian's eyes as a native view, for the lock screen. JavaScript
/// chooses the mood by key and the size by layout. The eyes also follow the password being typed
/// into the lock field, and that link stays inside the app's native code: the view has no events,
/// and no prop that carries a length, a position or a direction.
final class GuardianEyesView: ExpoView {
  var moodKey = "idle" {
    didSet { if moodKey != oldValue { show() } }
  }

  private let feed = GazeFeed()
  private var hosting: UIHostingController<GuardianView>?

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    backgroundColor = .clear
    // Decorative: the screen's text says what the eyes show.
    isAccessibilityElement = false
    accessibilityElementsHidden = true
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    MainActor.assumeIsolated {
      if window == nil { unlockGaze.detach(feed) } else { unlockGaze.attach(feed) }
    }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    show()
  }

  private func show() {
    guard bounds.width > 0, bounds.height > 0 else { return }
    let face = GuardianView(
      mood: GuardianMood(key: moodKey), width: bounds.width, height: bounds.height, feed: feed)
    if let hosting {
      hosting.rootView = face
      hosting.view.frame = bounds
      return
    }
    let controller = UIHostingController(rootView: face)
    controller.view.backgroundColor = .clear
    controller.view.frame = bounds
    controller.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    addSubview(controller.view)
    hosting = controller
  }
}
