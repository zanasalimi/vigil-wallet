import SwiftUI
import UIKit

/// Presents native screens over whatever the app is showing and waits for them to finish. Each
/// screen sits in a secure container, so it is blank in screenshots and recordings.
@MainActor
final class Presenter {
  private var closers: [UUID: () -> Void] = [:]

  func topViewController() -> UIViewController? {
    let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
      .first { $0.activationState == .foregroundActive }
    var top = scene?.windows.first(where: { $0.isKeyWindow })?.rootViewController
    while let presented = top?.presentedViewController { top = presented }
    return top
  }

  /// Shows `build`'s view full screen and returns what `complete` was called with first. The
  /// view is dismissed on completion; `cancelValue` is the result when something else (a lock,
  /// the app being backgrounded past its timeout) closes it.
  func run<Value, Content: View>(
    cancelValue: Value, _ build: @escaping (@escaping (Value) -> Void) -> Content
  ) async -> Value {
    await withCheckedContinuation { continuation in
      let id = UUID()
      var finished = false
      var host: SecureHostingController<Content>?
      let complete: (Value) -> Void = { [weak self] value in
        guard !finished else { return }
        finished = true
        self?.closers[id] = nil
        host?.dismiss(animated: true)
        continuation.resume(returning: value)
      }
      let controller = SecureHostingController(rootView: build(complete))
      host = controller
      closers[id] = { complete(cancelValue) }
      guard let top = topViewController() else {
        complete(cancelValue)
        return
      }
      top.present(controller, animated: true) { Announce.screenChanged() }
    }
  }

  /// Closes every screen this presenter opened; each resolves with its cancel value.
  func dismissAll() {
    let pending = Array(closers.values)
    pending.forEach { $0() }
  }
}
