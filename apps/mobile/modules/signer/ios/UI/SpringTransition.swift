import UIKit

/// Slides a secure screen up from the bottom edge over a darkening scrim and back down again,
/// on the same smooth spring the kit uses everywhere. The system's own modal slide has no scrim
/// and a fixed curve. With reduced motion the screen simply appears and disappears.
final class SpringTransition: NSObject, UIViewControllerTransitioningDelegate {
  func animationController(
    forPresented presented: UIViewController, presenting: UIViewController, source: UIViewController
  ) -> UIViewControllerAnimatedTransitioning? {
    SpringAnimator(entering: true)
  }

  func animationController(forDismissed dismissed: UIViewController) -> UIViewControllerAnimatedTransitioning? {
    SpringAnimator(entering: false)
  }
}

private final class SpringAnimator: NSObject, UIViewControllerAnimatedTransitioning {
  private let entering: Bool

  /// The smooth spring from the motion tokens: mass 1, stiffness 320, damping 32.
  private static let mass: CGFloat = 1
  private static let stiffness: CGFloat = 320
  private static let damping: CGFloat = 32

  init(entering: Bool) { self.entering = entering }

  /// The spring decides when it settles; this is only the length UIKit reports for the transition.
  func transitionDuration(using transitionContext: UIViewControllerContextTransitioning?) -> TimeInterval {
    UIAccessibility.isReduceMotionEnabled ? 0 : 0.5
  }

  func animateTransition(using transitionContext: UIViewControllerContextTransitioning) {
    let container = transitionContext.containerView
    let moving: UIView? = transitionContext.view(forKey: entering ? .to : .from)
    guard let page = moving else {
      transitionContext.completeTransition(false)
      return
    }
    if !entering, let below = transitionContext.view(forKey: .to), below.superview == nil {
      // A full-screen presentation takes the presenting view out of the container, so it is
      // put back before the page slides off it.
      container.insertSubview(below, at: 0)
    }
    let scrim = UIView(frame: container.bounds)
    scrim.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    scrim.backgroundColor = .black
    scrim.alpha = entering ? 0 : CGFloat(Size.scrim)
    if entering {
      container.addSubview(scrim)
      container.addSubview(page)
      if let controller = transitionContext.viewController(forKey: .to) {
        page.frame = transitionContext.finalFrame(for: controller)
      }
    } else {
      // A sheet leaves the app in place, so there is no view below to put the scrim above.
      if let below = transitionContext.view(forKey: .to) {
        container.insertSubview(scrim, aboveSubview: below)
      } else {
        container.insertSubview(scrim, at: 0)
      }
    }
    let hidden = CGAffineTransform(translationX: 0, y: container.bounds.height)
    let finish: (UIViewAnimatingPosition) -> Void = { _ in
      scrim.removeFromSuperview()
      transitionContext.completeTransition(!transitionContext.transitionWasCancelled)
    }
    if UIAccessibility.isReduceMotionEnabled {
      finish(.end)
      return
    }
    page.transform = entering ? hidden : .identity
    let timing = UISpringTimingParameters(
      mass: Self.mass, stiffness: Self.stiffness, damping: Self.damping, initialVelocity: .zero)
    let animator = UIViewPropertyAnimator(duration: 0, timingParameters: timing)
    animator.addAnimations { [entering] in
      page.transform = entering ? .identity : hidden
      scrim.alpha = entering ? CGFloat(Size.scrim) : 0
    }
    animator.addCompletion(finish)
    animator.startAnimation()
  }
}
