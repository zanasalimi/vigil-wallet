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
/// field draws its text in a layer the capture pipeline skips; hosting content in that layer
/// gives the same protection. If the layer is ever not found the content is added to the
/// plain view, and `CaptureMonitor` still hides it while a recording is running.
final class SecureContainerView: UIView {
  private let field = InertSecureField()
  let contentView = UIView()

  override init(frame: CGRect) {
    super.init(frame: frame)
    field.isSecureTextEntry = true
    // Left enabled, since a disabled field would also disable the content hosted inside its
    // layer. The field itself is inert: it takes no focus and its own gestures never begin.
    field.translatesAutoresizingMaskIntoConstraints = false
    addSubview(field)
    NSLayoutConstraint.activate([
      field.topAnchor.constraint(equalTo: topAnchor),
      field.bottomAnchor.constraint(equalTo: bottomAnchor),
      field.leadingAnchor.constraint(equalTo: leadingAnchor),
      field.trailingAnchor.constraint(equalTo: trailingAnchor),
    ])
    layoutIfNeeded()
    let host: UIView = field.subviews.first ?? self
    contentView.translatesAutoresizingMaskIntoConstraints = false
    host.addSubview(contentView)
    NSLayoutConstraint.activate([
      contentView.topAnchor.constraint(equalTo: topAnchor),
      contentView.bottomAnchor.constraint(equalTo: bottomAnchor),
      contentView.leadingAnchor.constraint(equalTo: leadingAnchor),
      contentView.trailingAnchor.constraint(equalTo: trailingAnchor),
    ])
    // The canvas view of the field is interactive only if we say so; touches must reach SwiftUI.
    host.isUserInteractionEnabled = true
    // A secure field hides everything inside it from accessibility, so VoiceOver would find an
    // empty screen. Pointing the container at the content keeps the screen readable.
    accessibilityElements = [contentView]
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }
}

/// Hosts SwiftUI content inside the secure container and presents it modally. Every native
/// screen that shows or collects secrets uses it, so capture blocking is on from the first frame.
final class SecureHostingController<Content: View>: UIViewController {
  private let hosting: UIHostingController<Content>

  /// Called after the system dismisses the view, for example by an interactive swipe down.
  var onDismissed: (() -> Void)?

  init(rootView: Content) {
    hosting = UIHostingController(rootView: rootView)
    super.init(nibName: nil, bundle: nil)
    modalPresentationStyle = .fullScreen
    view.backgroundColor = UIColor(Palette.canvas)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  override func loadView() { view = SecureContainerView() }

  override func viewDidLoad() {
    super.viewDidLoad()
    guard let container = view as? SecureContainerView else { return }
    addChild(hosting)
    hosting.view.translatesAutoresizingMaskIntoConstraints = false
    hosting.view.backgroundColor = UIColor(Palette.canvas)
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

/// Covers the window when the app resigns active so the app switcher shows a black card with
/// the mark and never an account, balance or address.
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

  private var isBackgrounded: Bool { UIApplication.shared.applicationState != .active }

  func install() {
    let center = NotificationCenter.default
    observers.append(
      center.addObserver(forName: UIScreen.capturedDidChangeNotification, object: nil, queue: .main) {
        [weak self] _ in
        guard let self, self.secure else { return }
        if UIScreen.main.isCaptured { self.show() } else if !self.isBackgrounded { self.hide() }
      })
    observers.append(
      center.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) {
        [weak self] _ in self?.show()
      })
    observers.append(
      center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) {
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
    let controller = UIHostingController(
      rootView: ZStack {
        Palette.canvas.ignoresSafeArea()
        Image(systemName: "shield.lefthalf.filled")
          .font(.largeTitle)
          .foregroundColor(Palette.textPrimary)
          .accessibilityHidden(true)
      })
    cover.rootViewController = controller
    cover.isHidden = false
    window = cover
  }

  private func hide() {
    window?.isHidden = true
    window = nil
  }
}
