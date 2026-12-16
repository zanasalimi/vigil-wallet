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

  private let container = SecureContainerView()
  private var hosting: UIHostingController<SecretFieldContent>?
  private var model: SecretFieldModel?
  private var built: (SecretPurpose, SubmitLabel, Bool, Bool, Placeholder)?
  private var observer: NSObjectProtocol?

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    container.frame = bounds
    container.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    addSubview(container)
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

  /// Builds the field once both props and the host are known, and again only if a prop changes.
  @MainActor
  func build() {
    guard let purpose, let submitLabel, let host else { return }
    let replacing = purpose == .replace
    let repeats = repeatsPassword || replacing
    let different = differentRule
    let key = (purpose, submitLabel, repeats, different, placeholderKey)
    if let built, built == key { return }
    built = key
    hosting?.view.removeFromSuperview()

    let model = SecretFieldModel(
      purpose: purpose, label: placeholder(for: purpose, key: placeholderKey), submitTitle: submitLabel.text, rules: host,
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
      return repeats && outcome == .failed ? .idle : fieldState(for: outcome)
    }
    // The lock screen's eyes follow the length, natively; the characters stay in the field.
    if purpose == .unlock { model.onLengthChanged = { unlockGaze.typed($0) } }
    model.onEmptyChanged = { [weak self] empty in
      if let event = stateEvent(purpose, empty: empty) { self?.onState(event) }
    }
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
        currentModel: currentModel, different: different))
    controller.view.backgroundColor = .clear
    controller.view.frame = container.contentView.bounds
    controller.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    container.contentView.addSubview(controller.view)
    hosting = controller
    self.model = model
    if let event = stateEvent(purpose, empty: true) { onState(event) }
  }

  private func placeholder(for purpose: SecretPurpose, key: Placeholder) -> String {
    if key == .second { return Copy.duressSecondLabel }
    switch purpose {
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
    }
  }
}
