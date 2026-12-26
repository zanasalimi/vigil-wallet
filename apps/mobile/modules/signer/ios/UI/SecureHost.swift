import SwiftUI
import UIKit

/// Tracks screenshots and screen recording so views can hide their content. A recording or
/// mirroring session blanks the content for as long as it lasts; a screenshot raises a notice.
final class CaptureMonitor: ObservableObject {
  @Published private(set) var isCaptured: Bool
  @Published var screenshotTaken = false

  private var observers: [NSObjectProtocol] = []

  init() {
    isCaptured = UIScreen.main.isCaptured
    let center = NotificationCenter.default
    observers.append(
      center.addObserver(forName: UIScreen.capturedDidChangeNotification, object: nil, queue: .main) {
        [weak self] _ in self?.isCaptured = UIScreen.main.isCaptured
      })
    observers.append(
      center.addObserver(forName: UIApplication.userDidTakeScreenshotNotification, object: nil, queue: .main) {
        [weak self] _ in self?.screenshotTaken = true
      })
  }

  deinit { observers.forEach(NotificationCenter.default.removeObserver) }
}

/// The secure field is only a capture-protected canvas. Left alone, its tap-to-edit and loupe
/// recognizers see every touch on the hosted content and cancel the SwiftUI button taps, so
/// the field must never edit, take focus or begin a gesture of its own.
final class InertSecureField: UITextField {
  override var canBecomeFirstResponder: Bool { false }

  override func addGestureRecognizer(_ gestureRecognizer: UIGestureRecognizer) {
    super.addGestureRecognizer(gestureRecognizer)
    gestureRecognizer.isEnabled = false
  }

  override func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
    false
  }
}

/// A view whose content the system leaves out of screenshots and recordings. A secure text
/// field draws its text in a canvas view whose layer the capture pipeline skips; making the
/// content a subview of that canvas gives the same protection. The content has to be a real
/// subview, not only a moved layer: SwiftUI places touches by walking the view tree, so a layer
/// moved on its own leaves buttons that draw but never receive a tap. The field itself takes no
/// touches of its own, so this view hands them to the content. If the canvas is ever not found the content
/// stays a plain subview. A presented screen then refuses to show it (`requireProtection`), and a
/// field embedded in a page masks what is typed (`onUnprotected`).
final class SecureContainerView: UIView {
  private let field = InertSecureField()
  let contentView = UIView()
  private(set) var isLayerSecured = false
  /// The reason shown in place of content that cannot be kept out of captures.
  private(set) var refusal: UIView?
  /// Called when the view reaches the screen without protection, for a field that then masks itself.
  var onUnprotected: (() -> Void)?
  private(set) var isShownUnprotected = false
  private var closeRefused: (() -> Void)?
  private let findCanvas: (UITextField) -> UIView?

  override convenience init(frame: CGRect) {
    self.init(frame: frame, findCanvas: SecureContainerView.secureCanvas)
  }

  private static func secureCanvas(of field: UITextField) -> UIView? {
    guard let secureLayer = field.layer.sublayers?.first,
      let canvas = field.subviews.first(where: { $0.layer === secureLayer }),
      // UIKit's capture-protected view is private; its class name is the cheap proof that the
      // first sublayer is still that canvas. A rename fails closed.
      String(describing: type(of: canvas)).contains("CanvasView")
    else { return nil }
    return canvas
  }

  init(frame: CGRect, findCanvas: @escaping (UITextField) -> UIView?) {
    self.findCanvas = findCanvas
    super.init(frame: frame)
    field.isSecureTextEntry = true
    field.translatesAutoresizingMaskIntoConstraints = false
    // Left enabled on purpose: UIKit stops delivering touches to anything inside a view whose
    // ancestor has interaction off, and the content lives inside this field's canvas. The
    // field stays inert through `InertSecureField` instead.
    addSubview(field)
    NSLayoutConstraint.activate([
      field.topAnchor.constraint(equalTo: topAnchor),
      field.bottomAnchor.constraint(equalTo: bottomAnchor),
      field.leadingAnchor.constraint(equalTo: leadingAnchor),
      field.trailingAnchor.constraint(equalTo: trailingAnchor),
    ])
    // Added after the field so it sits above it until the canvas takes it.
    addSubview(contentView)
    secureContent()
    accessibilityElements = [contentView]
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  // The canvas lays out only its own text, so the content is sized here to fill it.
  override func layoutSubviews() {
    super.layoutSubviews()
    field.layoutIfNeeded()
    contentView.frame = contentView.superview?.bounds ?? bounds
  }

  // The field and its canvas must never end up the touch target, so touches inside this view
  // are handed to the content directly.
  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    guard isUserInteractionEnabled, !isHidden, alpha > 0.01, self.point(inside: point, with: event)
    else { return nil }
    let shown = refusal ?? contentView
    return shown.hitTest(convert(point, to: shown), with: event) ?? self
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    guard window != nil else { return }
    secureContent()
    if closeRefused != nil && contentView.isHidden { showRefusal() }
    if !isLayerSecured && !isReviewCanvas {
      isShownUnprotected = true
      onUnprotected?()
    }
  }

  /// Keeps the content hidden unless it can be kept out of screenshots and recordings. Once on
  /// screen without that protection, the view says why and `close` leaves it.
  func requireProtection(close: @escaping () -> Void) {
    closeRefused = close
    contentView.isHidden = !isLayerSecured
  }

  private func showRefusal() {
    guard refusal == nil else { return }
    let reason = UILabel()
    reason.text = Copy.captureUnprotected
    reason.font = .preferredFont(forTextStyle: .body)
    reason.adjustsFontForContentSizeCategory = true
    reason.textColor = UIColor(Palette.textPrimary)
    reason.textAlignment = .center
    reason.numberOfLines = 0

    var style = UIButton.Configuration.filled()
    style.cornerStyle = .capsule
    style.baseBackgroundColor = UIColor(Palette.textPrimary)
    style.baseForegroundColor = UIColor(Palette.textInverse)
    let close = UIButton(
      configuration: style, primaryAction: UIAction(title: Copy.close) { [weak self] _ in self?.closeRefused?() })
    let stack = UIStackView(arrangedSubviews: [reason, close])
    stack.axis = .vertical
    stack.spacing = UIStackView.spacingUseSystem
    stack.translatesAutoresizingMaskIntoConstraints = false

    let page = UIView(frame: bounds)
    page.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    page.backgroundColor = UIColor(Palette.canvas)
    page.addSubview(stack)
    addSubview(page)
    NSLayoutConstraint.activate([
      stack.centerYAnchor.constraint(equalTo: page.centerYAnchor),
      stack.leadingAnchor.constraint(equalTo: page.layoutMarginsGuide.leadingAnchor),
      stack.trailingAnchor.constraint(equalTo: page.layoutMarginsGuide.trailingAnchor),
      close.heightAnchor.constraint(greaterThanOrEqualToConstant: 44),
    ])
    page.layoutIfNeeded()
    refusal = page
    accessibilityElements = [page]
  }

  #if targetEnvironment(simulator)
    /// The simulator's screenshots leave out the capture-protected canvas, so the pictures taken for
    /// design review would show none of the content. A review run launches the app with this switch;
    /// it is compiled only into simulator builds, which never reach a user.
    private static let wantsPlainCanvas: Bool = {
      let arguments = ProcessInfo.processInfo.arguments
      guard let at = arguments.firstIndex(where: { $0.hasSuffix("VigilPlainCanvas") }),
        arguments.indices.contains(at + 1)
      else { return false }
      return arguments[at + 1] == "on"
    }()
  #endif

  /// The simulator switch for review pictures, which is not a missing protection.
  private var isReviewCanvas: Bool {
    #if targetEnvironment(simulator)
      return Self.wantsPlainCanvas
    #else
      return false
    #endif
  }

  /// The field builds its canvas lazily, so this is tried again once the view is on screen.
  private func secureContent() {
    guard !isLayerSecured else { return }
    field.layoutIfNeeded()
    #if targetEnvironment(simulator)
      if Self.wantsPlainCanvas {
        contentView.isHidden = false
        return
      }
    #endif
    guard let canvas = findCanvas(field) else { return }
    canvas.isUserInteractionEnabled = true
    canvas.addSubview(contentView)
    isLayerSecured = true
    contentView.isHidden = false
    setNeedsLayout()
  }
}

/// Hosts SwiftUI content inside the secure container and presents it modally. Every native
/// screen that shows or collects secrets uses it, so capture blocking is on from the first frame.
final class SecureHostingController<Content: View>: UIViewController {
  private let hosting: UIHostingController<Content>
  /// UIKit keeps a transitioning delegate weakly, so the screen owns its own.
  private let spring = SpringTransition()

  /// Called after the system dismisses the view, for example by an interactive swipe down.
  var onDismissed: (() -> Void)?
  /// Called when the person leaves the screen because it could not be protected from capture.
  var onRefused: (() -> Void)?

  /// A sheet is clear, so the app shows through the scrim behind it; a page covers the screen.
  private let backdrop: UIColor

  init(rootView: Content, sheet: Bool = false) {
    hosting = UIHostingController(rootView: rootView)
    backdrop = sheet ? .clear : UIColor(Palette.canvas)
    super.init(nibName: nil, bundle: nil)
    modalPresentationStyle = sheet ? .overFullScreen : .fullScreen
    transitioningDelegate = spring
    view.backgroundColor = backdrop
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  override func loadView() { view = SecureContainerView() }

  override func viewDidLoad() {
    super.viewDidLoad()
    guard let container = view as? SecureContainerView else { return }
    container.requireProtection { [weak self] in self?.onRefused?() }
    addChild(hosting)
    hosting.view.translatesAutoresizingMaskIntoConstraints = false
    hosting.view.backgroundColor = backdrop
    container.contentView.addSubview(hosting.view)
    NSLayoutConstraint.activate([
      hosting.view.topAnchor.constraint(equalTo: container.contentView.topAnchor),
      hosting.view.bottomAnchor.constraint(equalTo: container.contentView.bottomAnchor),
      hosting.view.leadingAnchor.constraint(equalTo: container.contentView.leadingAnchor),
      hosting.view.trailingAnchor.constraint(equalTo: container.contentView.trailingAnchor),
    ])
    hosting.didMove(toParent: self)
  }

  override func viewDidDisappear(_ animated: Bool) {
    super.viewDidDisappear(animated)
    if isBeingDismissed { onDismissed?() }
  }
}

/// Covers the window with plain black when the app goes to the background, before the system takes
/// the app switcher snapshot, so the snapshot never shows an account, balance or address. It is
/// not shown while the app is only inactive, such as under Control Center or a system prompt, and
/// it is removed before the first frame on return.
final class PrivacyCover {
  private var window: UIWindow?
  private var observers: [NSObjectProtocol] = []
  private var secure = false

  /// While a screen with a pairing code or a request is open, a screen recording or mirroring
  /// session sees the cover instead. iOS cannot stop a screenshot of ordinary views, so this is
  /// the strongest protection available to them; the signing sheets use `SecureContainerView`.
  func setSecure(_ on: Bool) {
    secure = on
    if on && UIScreen.main.isCaptured { show() } else if !on && !isBackgrounded { hide() }
  }

  private var isBackgrounded: Bool { UIApplication.shared.applicationState == .background }

  func install() {
    let center = NotificationCenter.default
    observers.append(
      center.addObserver(forName: UIScreen.capturedDidChangeNotification, object: nil, queue: .main) {
        [weak self] _ in
        guard let self, self.secure else { return }
        if UIScreen.main.isCaptured { self.show() } else if !self.isBackgrounded { self.hide() }
      })
    observers.append(
      center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) {
        [weak self] _ in self?.show()
      })
    observers.append(
      center.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) {
        [weak self] _ in
        // A recording that went on while the app was away must still see the cover on a secure screen.
        guard let self, !(self.secure && UIScreen.main.isCaptured) else { return }
        self.hide()
      })
  }

  private func show() {
    guard window == nil,
      let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first
    else { return }
    let cover = UIWindow(windowScene: scene)
    cover.windowLevel = .alert + 1
    let controller = UIViewController()
    controller.view.backgroundColor = .black
    cover.rootViewController = controller
    UIView.performWithoutAnimation { cover.isHidden = false }
    window = cover
  }

  private func hide() {
    UIView.performWithoutAnimation { window?.isHidden = true }
    window = nil
  }
}
