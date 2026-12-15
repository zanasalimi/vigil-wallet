import SwiftUI

/// What a native password window says and does. The controller decides each submit.
struct SecretWindowSpec {
  var title: String
  var body = ""
  var label: String
  var purpose: SecretPurpose = .unlock
  var submitLabel: SubmitLabel = .continue
  var encoding: SecretEncoding = .password
  var warning: String?
  /// Shown before anything is typed, for example after a new password was refused.
  var notice: String?
}

/// How the controller answers one submit in a window.
enum SecretAnswer {
  /// The window closes with success.
  case accepted
  /// The window stays and shows `state`.
  case retry(FieldState)
  /// The window stays and asks again with a new label, for the repeat of a new password.
  case next(label: String, notice: String?)
}

/// The field state that follows a refused outcome, in the words the field shows.
func fieldState(for outcome: SecretOutcome) -> FieldState {
  switch outcome {
  case let .wrong(triesLeft): return .wrong(triesLeft: triesLeft)
  case let .lockedOut(remaining): return .lockedOut(remainingMillis: remaining)
  case .weak, .differentRequired: return .message(Copy.passwordDifferent)
  case .mismatch: return .message(Copy.passwordMismatch)
  case .failed: return .message(Copy.passwordFailed)
  case .unlocked, .done, .cancelled: return .idle
  }
}

/// A full-screen window with one password field, shown in the capture-blocking host.
struct SecretWindowView: View {
  let spec: SecretWindowSpec
  let cancel: () -> Void
  @StateObject private var model: SecretFieldModel

  init(
    spec: SecretWindowSpec, rules: SecretRules?, gate: @escaping () -> AttemptGate,
    answer: @escaping (Data) async -> SecretAnswer, finish: @escaping (Bool) -> Void
  ) {
    self.spec = spec
    cancel = { finish(false) }
    let model = SecretFieldModel(
      purpose: spec.purpose, label: spec.label, submitTitle: spec.submitLabel.text, encoding: spec.encoding,
      rules: rules, gate: gate)
    model.onSubmit = { [weak model] bytes in
      switch await answer(bytes) {
      case .accepted:
        finish(true)
        return .busy
      case let .retry(state):
        return state
      case let .next(label, notice):
        model?.relabel(label)
        return notice.map(FieldState.message) ?? .idle
      }
    }
    _model = StateObject(wrappedValue: model)
  }

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: Space.s4) {
        Button(Copy.cancel, action: cancel).buttonStyle(GhostButtonStyle())
        Text(spec.title).font(.title.weight(.semibold)).foregroundColor(Palette.textPrimary)
          .accessibilityAddTraits(.isHeader)
        if !spec.body.isEmpty {
          Text(spec.body).font(.callout).foregroundColor(Palette.textSecondary)
        }
        if let warning = spec.warning {
          Label(warning, systemImage: "exclamationmark.triangle.fill").font(.callout)
            .foregroundColor(Palette.textPrimary).padding(Space.s3)
            .background(Palette.warningBackground)
            .clipShape(RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
        }
        SecretFieldContent(model: model)
      }
      .padding(Space.gutter)
    }
    .background(Palette.canvas.ignoresSafeArea())
    .onAppear {
      if let notice = spec.notice { model.apply(.message(notice)) }
    }
  }
}

enum HoldOutcome { case confirmed, cancelled }

/// A deliberate step before something that cannot be undone: hold the button, or cancel.
struct HoldWindowView: View {
  let title: String
  let message: String
  let warning: String
  let holdLabel: String
  let finish: (HoldOutcome) -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: Space.s4) {
      Button(Copy.cancel) { finish(.cancelled) }.buttonStyle(GhostButtonStyle())
      Text(title).font(.title.weight(.semibold)).foregroundColor(Palette.textPrimary)
        .accessibilityAddTraits(.isHeader)
      Text(message).font(.callout).foregroundColor(Palette.textSecondary)
      Label(warning, systemImage: "exclamationmark.triangle.fill").font(.callout)
        .foregroundColor(Palette.textPrimary).padding(Space.s3)
        .background(Palette.warningBackground)
        .clipShape(RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
      Spacer(minLength: Space.s6)
      HoldButton(title: holdLabel, onAssistiveSign: { finish(.confirmed) }, onComplete: { finish(.confirmed) })
    }
    .padding(Space.gutter)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .background(Palette.canvas.ignoresSafeArea())
  }
}
