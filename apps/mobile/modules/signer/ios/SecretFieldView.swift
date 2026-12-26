import ExpoModulesCore
import SwiftUI
import UIKit

/// What the embedded field needs from the signer: the core's rules, the attempt gate and the
/// work each purpose does.
@MainActor
protocol SecretHost: SecretRules {
  /// Carries out `purpose` with `secret`. The field wipes `secret` afterwards; a purpose that keeps
  /// it, such as a staged new password, keeps its own copy.
  func submitSecret(_ purpose: SecretPurpose, _ secret: Data) async -> SecretOutcome
  /// Changes the open persona's password from `current` to `next`. The field wipes both afterwards.
  func replacePassword(current: Data, next: Data) async -> SecretOutcome
  func attemptGate() -> AttemptGate
  /// Drops a password the page staged but the save never took.
  func discardStaged()
}

/// `VigilSecretField`: the password field embedded in a React Native screen. JavaScript chooses
/// the purpose and the submit label by key; the characters, the rules and the submit stay here.
/// Events carry only the outcome, and on the steps that enable a Next button, whether the field
/// is empty. The field draws inside the capture-blocking container.
final class SecretFieldView: ExpoView {
  let onState = EventDispatcher()
  let onResult = EventDispatcher()
  let onSubmitting = EventDispatcher()

  weak var host: SecretHost?
  var purpose: SecretPurpose?
  var submitLabel: SubmitLabel?
  var repeatsPassword = false
  var differentRule = false
  var placeholderKey: Placeholder = .new
  /// The page's own button asks for the submit by raising this; the field has no button then.
  var submitSignal = 0 {
    didSet {
      guard submitSignal != oldValue, submitSignal > 0 else { return }
      MainActor.assumeIsolated { model?.submitFromButton() }
    }
  }

  private let container = SecureContainerView()
  private var hosting: UIHostingController<SecretFieldContent>?
  private var model: SecretFieldModel?
  /// Every entry on the page: the password, and the current and repeated ones where it asks.
  private var models: [SecretFieldModel] = []
  private var built: (SecretPurpose, SubmitLabel?, Bool, Bool, Placeholder)?
  private var observer: NSObjectProtocol?

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    container.frame = bounds
    container.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    addSubview(container)
    container.onUnprotected = { [weak self] in
      MainActor.assumeIsolated { self?.maskUnprotected() }
    }
    // Shown text is hidden the moment the app leaves the foreground.
    observer = NotificationCenter.default.addObserver(
      forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated { self?.model?.hide() }
    }
  }

  deinit {
    if let observer { NotificationCenter.default.removeObserver(observer) }
  }

  @MainActor
  private func maskUnprotected() {
    models.forEach { $0.forbidReveal() }
    onState(["empty": true, "unprotected": true])
  }

  /// Builds the field once both props and the host are known, and again only if a prop changes.
  @MainActor
  func build() {
    guard let purpose, let host else { return }
    let backup = purpose == .backupFile
    // Only the backup page has no button of its own: the page's button raises `submitSignal`.
    guard backup || submitLabel != nil else { return }
    let replacing = purpose == .replace
    let repeats = repeatsPassword || replacing
    let different = differentRule
    let key = (purpose, submitLabel, repeats, different, placeholderKey)
    if let built, built == key { return }
    built = key
    hosting?.view.removeFromSuperview()

    let model = SecretFieldModel(
      purpose: purpose, label: placeholder(for: purpose, key: placeholderKey), submitTitle: backup ? nil : submitLabel?.text,
      encoding: backup ? .ascii : .password, rules: host,
      gate: { [weak host] in
        // Choosing a new password guesses nothing, and before a wallet exists there is no record
        // to wait on, so only the steps that check an existing password wait out a lock-out.
        [.unlock, .erase, .confirm].contains(purpose) ? host?.attemptGate() ?? .open : .open
      })
    model.onSubmit = { [weak self, weak host, weak model] bytes in
      guard let host else {
        self?.onResult(SecretOutcome.failed.event)
        return fieldState(for: .failed)
      }
      self?.onSubmitting(submittingEvent(true))
      var outcome: SecretOutcome
      if replacing {
        if let old = model?.takeCurrent(), var current = host.normalise(old) {
          outcome = await host.replacePassword(current: current, next: bytes)
          wipe(&current)
        } else {
          outcome = .failed
        }
      } else {
        outcome = await host.submitSecret(purpose, bytes)
        // The repeat is only sent once the first was accepted.
        if outcome == .done, let again = model?.takeRepeat(), var second = host.normalise(again) {
          outcome = await host.submitSecret(.confirmSet, second)
          wipe(&second)
        }
      }
      self?.onResult(outcome.event)
      self?.onSubmitting(submittingEvent(false))
      // A failure on the pair is the screen's to word, so the person sees one message, not two.
      if backup && outcome == .weak { return .message(Copy.backupWeak) }
      return repeats && outcome == .failed ? .idle : fieldState(for: outcome)
    }
    // The lock screen's eyes follow the length, natively; the characters stay in the field.
    if purpose == .unlock { model.onLengthChanged = { unlockGaze.typed($0) } }
    model.onEmptyChanged = { [weak self] empty in
      if !backup, let event = stateEvent(purpose, empty: empty) { self?.onState(event) }
    }
    if backup { model.onScore = { [weak self] score in self?.onState(scoreEvent(score)) } }
    var again: SecretFieldModel?
    var currentModel: SecretFieldModel?
    if replacing {
      let old = SecretFieldModel(purpose: .confirm, label: Copy.passwordCurrent, submitTitle: nil, rules: host)
      old.onEmptyChanged = { [weak model] empty in model?.currentIsEmpty = empty }
      old.onTextChanged = { [weak model] in model?.clearMessage() }
      model.wrongTarget = old
      currentModel = old
    }
    if repeats {
      let second = SecretFieldModel(purpose: .confirmSet, label: Copy.passwordTypeAgain, submitTitle: nil, rules: host)
      second.onTextChanged = { [weak model] in model?.clearMessage() }
      again = second
    }
    let controller = UIHostingController(
      rootView: SecretFieldContent(
        model: model, autoFocus: false, inline: purpose == .unlock, repeatModel: again,
        currentModel: currentModel, different: different, fillsHeight: true))
    controller.view.backgroundColor = .clear
    controller.view.frame = container.contentView.bounds
    controller.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    container.contentView.addSubview(controller.view)
    hosting = controller
    self.model = model
    models = [model, again, currentModel].compactMap { $0 }
    if container.isShownUnprotected { maskUnprotected() }
    if backup { onState(scoreEvent(0)) } else if let event = stateEvent(purpose, empty: true) { onState(event) }
  }

  private func placeholder(for purpose: SecretPurpose, key: Placeholder) -> String {
    if key == .second { return Copy.duressSecondLabel }
    switch purpose {
    case .backupFile: return Copy.passwordLabel
    case .set, .change, .second, .replace: return Copy.passwordNew
    case .confirmSet: return Copy.passwordRepeat
    default: return Copy.passwordLabel
    }
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil {
      model?.clearInput()
      model?.hide()
      if purpose == .backupFile { host?.discardStaged() }
    }
  }
}
