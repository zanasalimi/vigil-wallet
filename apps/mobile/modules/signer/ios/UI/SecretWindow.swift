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
  /// Asks for the new password twice on this one page, as the password step does.
  var pair = false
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

/// A bottom sheet with one password field, shown in the capture-blocking host over the dimmed app.
/// A tap outside it, a swipe down and Cancel all cancel.
struct SecretWindowView: View {
  let spec: SecretWindowSpec
  let cancel: () -> Void
  @StateObject private var model: SecretFieldModel
  private let again: SecretFieldModel?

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
      var reply = await answer(bytes)
      // The repeat is read once the first was taken, so the owner checks both in turn.
      if spec.pair, case .next = reply, let repeated = model?.takeRepeat(), let rules,
        var second = rules.normalise(repeated)
      {
        reply = await answer(second)
        wipe(&second)
      }
      switch reply {
      case .accepted:
        finish(true)
        return .busy
      case let .retry(state):
        return state
      case let .next(label, notice):
        if !spec.pair { model?.relabel(label) }
        return notice.map(FieldState.message) ?? .idle
      }
    }
    if spec.pair {
      let second = SecretFieldModel(purpose: .confirmSet, label: Copy.passwordTypeAgain, submitTitle: nil, rules: rules)
      second.onTextChanged = { [weak model] in model?.clearMessage() }
      again = second
    } else {
      again = nil
    }
    _model = StateObject(wrappedValue: model)
  }

  @State private var drag: CGFloat = 0
  @State private var height: CGFloat = 0

  var body: some View {
    VStack(spacing: 0) {
      // The scrim itself belongs to the presentation; this only catches the tap.
      Color.clear.contentShape(Rectangle()).onTapGesture(perform: cancel)
        .accessibilityHidden(true)
      sheet
    }
    .onAppear {
      if let notice = spec.notice { model.apply(.message(notice)) }
    }
  }

  private var sheet: some View {
    VStack(spacing: 0) {
      VStack(alignment: .leading, spacing: 0) {
        Capsule().fill(Palette.surface4)
          .frame(width: Size.sheetHandleWidth, height: Size.sheetHandleHeight)
          .frame(maxWidth: .infinity, minHeight: Space.s6)
          .accessibilityHidden(true)
        Text(spec.title).font(.title2.weight(.semibold)).foregroundColor(Palette.textPrimary)
          .accessibilityAddTraits(.isHeader)
        if !spec.body.isEmpty {
          Text(spec.body).font(.callout).foregroundColor(Palette.textSecondary).padding(.top, Space.s2)
        }
      }
      .padding(.horizontal, Space.gutter)
      .contentShape(Rectangle())
      .gesture(swipeDown)
      ScrollView {
        VStack(alignment: .leading, spacing: Space.s4) {
          if let warning = spec.warning {
            Label(warning, systemImage: "exclamationmark.triangle.fill").font(.callout)
              .foregroundColor(Palette.textPrimary).padding(Space.s3)
              .background(Palette.warningBackground)
              .clipShape(RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
          }
          SecretFieldContent(model: model, repeatModel: again)
          Button(Copy.cancel, action: cancel).buttonStyle(PillButtonStyle(kind: .secondary))
        }
        .padding(.horizontal, Space.gutter)
        .padding(.top, Space.s4)
        .padding(.bottom, Size.sheetBottomSm)
      }
      .fixedSize(horizontal: false, vertical: true)
    }
    .frame(maxWidth: .infinity)
    .background(
      UnevenRoundedRectangle(topLeadingRadius: Radius.plate, topTrailingRadius: Radius.plate, style: .continuous)
        .fill(Palette.sheet).ignoresSafeArea(edges: .bottom)
    )
    .background(GeometryReader { proxy in Color.clear.onAppear { height = proxy.size.height } })
    .offset(y: drag)
  }

  private var swipeDown: some SwiftUI.Gesture {
    DragGesture()
      .onChanged { drag = max(0, $0.translation.height) }
      .onEnded { value in
        if SheetLayout.shouldDismiss(
            drag: value.translation.height, predictedEnd: value.predictedEndTranslation.height, height: height) {
          cancel()
        } else {
          withAnimation(Motion.smooth) { drag = 0 }
        }
      }
  }
}

enum HoldOutcome { case confirmed, cancelled }

/// State behind the hold window. A screen reader or switch user cannot hold, so the control offers
/// two steps instead: the button arms, and a second tap inside the window confirms. No single tap
/// or accessibility activation ever confirms.
final class HoldWindowModel: ObservableObject {
  @Published private(set) var twoStep: Bool
  @Published private(set) var armed = false

  private let step = TwoStepConfirm()
  private var expiry: Task<Void, Never>?
  private var observers: [NSObjectProtocol] = []

  init() {
    twoStep = Announce.holdUnavailable
    // Read again whenever one of them starts or stops, so the control never keeps a stale setting.
    let names: [Notification.Name] = [
      UIAccessibility.voiceOverStatusDidChangeNotification,
      UIAccessibility.switchControlStatusDidChangeNotification,
    ]
    observers = names.map { name in
      NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
        self?.assistiveTechChanged()
      }
    }
  }

  deinit {
    observers.forEach(NotificationCenter.default.removeObserver)
    expiry?.cancel()
  }

  private func assistiveTechChanged() {
    twoStep = Announce.holdUnavailable
    reset()
  }

  /// An activation on the hold button cannot hold, so it offers the two steps instead.
  func useTwoSteps() {
    twoStep = true
    reset()
  }

  func tap(finish: (HoldOutcome) -> Void) {
    if step.activate(nowMillis: Int64(DispatchTime.now().uptimeNanoseconds / 1_000_000)) {
      reset()
      finish(.confirmed)
      return
    }
    armed = true
    Announce.say(Copy.duressTapAgain)
    // A second step that stays armed forever could be hit by accident, so it lapses.
    expiry?.cancel()
    expiry = Task { @MainActor [weak self] in
      try? await Task.sleep(nanoseconds: UInt64(TwoStepConfirm.windowMillis) * 1_000_000)
      guard !Task.isCancelled else { return }
      self?.reset()
    }
  }

  private func reset() {
    expiry?.cancel()
    expiry = nil
    step.disarm()
    armed = false
  }
}

/// A deliberate step before something that cannot be undone: hold the button, or cancel.
struct HoldWindowView: View {
  let title: String
  let message: String
  let warning: String
  let holdLabel: String
  let actionLabel: String
  let finish: (HoldOutcome) -> Void
  @StateObject private var model = HoldWindowModel()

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
      control
    }
    .padding(Space.gutter)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .background(Palette.canvas.ignoresSafeArea())
  }

  @ViewBuilder
  private var control: some View {
    if model.twoStep {
      // One button for both steps, so VoiceOver focus stays on it when its label changes.
      Button(model.armed ? Copy.duressTapAgain : actionLabel) { model.tap(finish: finish) }
        .buttonStyle(FilledButtonStyle(kind: model.armed ? .confirm : .secondary))
        .accessibilityLabel(model.armed ? Copy.duressTapAgain : actionLabel)
    } else {
      HoldButton(title: holdLabel, onAssistiveSign: { model.useTwoSteps() }, onComplete: { finish(.confirmed) })
    }
  }
}
