import SwiftUI
import UIKit

/// What the field shows under the text. The owner decides it after each submit.
enum FieldState: Equatable {
  case idle
  case busy
  /// `triesLeft` is set only when the first wait is close.
  case wrong(triesLeft: Int?)
  case lockedOut(remainingMillis: Int64)
  case message(String)
}

/// How the typed text becomes bytes: a password is normalised by the core; a backup passphrase
/// is taken as typed on the ASCII keyboard, as the backup format expects.
enum SecretEncoding { case password, ascii }

/// The password rules the field asks about while a new password is typed. The core answers.
@MainActor
protocol SecretRules: AnyObject {
  /// The normalised bytes, which the caller wipes, or nil when the core cannot answer.
  func normalise(_ text: String) -> Data?
  func settable(_ password: Data) -> Bool
}

/// The state behind one password field. The text itself stays in the UIKit field until submit,
/// when it is read out once, turned into bytes for the owner and cleared.
@MainActor
final class SecretFieldModel: ObservableObject {
  @Published private(set) var state: FieldState = .idle
  @Published private(set) var isEmpty = true
  @Published private(set) var check: PasswordCheck?
  @Published private(set) var revealed = false
  /// Off when the field cannot be kept out of screenshots, so the text is never drawn.
  @Published private(set) var canReveal = true
  @Published private(set) var shakes = 0
  @Published private(set) var showsBusyLabel = false
  @Published var isFocused = false
  /// The repeat of a password typed on the same page, held only between the submit and its answer.
  private var pendingRepeat: String?
  /// The current password of a replacement, held the same way.
  private var pendingCurrent: String?
  /// The pill that shows a wrong current password, on a page that asks for one.
  weak var wrongTarget: SecretFieldModel?
  /// Whether the current password's pill is empty, for the page that asks for one.
  @Published var currentIsEmpty = true
  /// Called after every edit, so a page with two entries can clear what it said about the pair.
  var onTextChanged: () -> Void = {}
  /// Called after every edit with how many characters there are now, for what is drawn beside the
  /// field. It is native only: the characters are not passed and nothing reaches JavaScript.
  var onLengthChanged: (Int) -> Void = { _ in }
  /// A key field reports its text after every edit so the window can check it as it is typed. Native only.
  var onKeyTyped: (String) -> Void = { _ in }
  /// A window with its own submit button holds the return key back until what was typed checks out.
  var submitGate: () -> Bool = { true }

  let purpose: SecretPurpose
  @Published private(set) var label: String
  let submitTitle: String?
  let encoding: SecretEncoding
  private weak var rules: SecretRules?
  private let gate: () -> AttemptGate
  /// Receives the bytes of each submit and says what to show next. The model wipes them after.
  var onSubmit: (Data) async -> FieldState
  var onEmptyChanged: (Bool) -> Void = { _ in }
  /// The backup password's strength, 0 to 4, after every edit. Only a page that draws a meter sets it.
  var onScore: ((Int) -> Void)?
  /// Set by the input view: reads the UIKit field's text, empties it, or focuses it.
  var readInput: () -> String = { "" }
  var clearInput: () -> Void = {}
  var focusInput: () -> Void = {}
  /// Puts text at the cursor, as a paste does, through the same checks as typing.
  var insertInput: (String) -> Void = { _ in }

  private var ruleTask: Task<Void, Never>?
  private var revealTask: Task<Void, Never>?
  private var busyTask: Task<Void, Never>?
  private var ticker: Timer?

  /// The rule lines wait for a pause in typing rather than asking the core on every key.
  var ruleDelayNanos: UInt64 = 150_000_000
  static let busyLabelNanos: UInt64 = 300_000_000
  static let revealNanos: UInt64 = 10_000_000_000

  init(
    purpose: SecretPurpose, label: String, submitTitle: String?, encoding: SecretEncoding = .password,
    rules: SecretRules?, gate: @escaping () -> AttemptGate = { .open },
    onSubmit: @escaping (Data) async -> FieldState = { _ in .idle }
  ) {
    self.purpose = purpose
    self.label = label
    self.submitTitle = submitTitle
    self.encoding = encoding
    self.rules = rules
    self.gate = gate
    self.onSubmit = onSubmit
    refreshLockout()
  }

  deinit { ticker?.invalidate() }

  var acceptsInput: Bool {
    switch state {
    case .busy, .lockedOut: return false
    default: return true
    }
  }

  var canSubmit: Bool { acceptsInput && !isEmpty }

  func textChanged(_ text: String) {
    setEmpty(text.isEmpty)
    clearMessage()
    onTextChanged()
    onLengthChanged(text.count)
    onScore?(BackupMeter.score(text))
    if purpose == .importKey { onKeyTyped(text) }
    guard purpose.choosesPassword else { return }
    ruleTask?.cancel()
    ruleTask = Task { [weak self] in
      try? await Task.sleep(nanoseconds: self?.ruleDelayNanos ?? 0)
      guard !Task.isCancelled, let self else { return }
      self.check = text.isEmpty ? nil : PasswordRules.check(text, settable: self.settable(text))
    }
  }

  // Only a password of the right length is sent to the core, so short input costs no work.
  private func settable(_ text: String) -> Bool {
    guard PasswordRules.lengthInRange(PasswordRules.characters(text)), let rules,
      var bytes = rules.normalise(text)
    else { return false }
    defer { wipe(&bytes) }
    return rules.settable(bytes)
  }

  /// Typing again takes the error away, as in the kit.
  func clearMessage() {
    switch state {
    case .wrong, .message: state = .idle
    default: break
    }
  }

  var showsError: Bool {
    switch state {
    case .wrong, .message: return true
    default: return false
    }
  }

  var isPairMismatch: Bool { state == .message(Copy.passwordPairMismatch) }

  /// The entries are compared here, so a typo never reaches the core. The repeat travels with the
  /// first only after they agree.
  func submitPair(repeat again: SecretFieldModel) {
    let text = readInput()
    let repeated = again.readInput()
    guard acceptsInput, !text.isEmpty, !repeated.isEmpty else { return }
    guard text == repeated else {
      state = .message(Copy.passwordPairMismatch)
      Announce.say(Copy.passwordPairMismatch)
      again.rattle()
      again.focusInput()
      return
    }
    pendingRepeat = repeated
    again.clearInput()
    again.setEmpty(true)
    submit(text)
  }

  /// The repeat, once, for the owner that sends it after the first was accepted.
  func takeRepeat() -> String? {
    defer { pendingRepeat = nil }
    return pendingRepeat
  }

  /// A replacement: the current password and the new pair. The pair is compared here; the current
  /// password travels with the new one and nothing else is kept.
  func submitReplace(current: SecretFieldModel, repeat again: SecretFieldModel) {
    let old = current.readInput()
    let text = readInput()
    let repeated = again.readInput()
    guard acceptsInput, !old.isEmpty, !text.isEmpty, !repeated.isEmpty else { return }
    guard text == repeated else {
      state = .message(Copy.passwordPairMismatch)
      Announce.say(Copy.passwordPairMismatch)
      again.rattle()
      again.focusInput()
      return
    }
    pendingCurrent = old
    current.clearInput()
    current.setEmpty(true)
    again.clearInput()
    again.setEmpty(true)
    submit(text)
  }

  /// The current password, once, for the owner that sends it with the new one.
  func takeCurrent() -> String? {
    defer { pendingCurrent = nil }
    return pendingCurrent
  }

  /// A wrong password on a page with a current-password pill is worded under that pill.
  var currentErrored: Bool {
    if wrongTarget == nil { return false }
    if case .wrong = state { return true }
    return false
  }

  func rattle() {
    Haptics.error()
    shakes += 1
  }

  /// The submit button reads the field here, so the button itself never holds the text.
  func submitFromButton() { submit(readInput()) }

  /// Takes the text once. The field is cleared before the owner sees the bytes, and the bytes are
  /// wiped here once the owner has answered; an owner that keeps them keeps its own copy.
  func submit(_ text: String) {
    guard acceptsInput, !text.isEmpty, submitGate() else { return }
    clearInput()
    setEmpty(true)
    ruleTask?.cancel()
    check = nil
    hide()
    state = .busy
    busyTask = Task { [weak self] in
      try? await Task.sleep(nanoseconds: Self.busyLabelNanos)
      guard !Task.isCancelled, let self, self.state == .busy else { return }
      self.showsBusyLabel = true
    }
    Task { [weak self] in
      guard let self else { return }
      // Characters outside 7-bit ASCII give an empty result, which the backup rules refuse.
      let typed = text.allSatisfy(\.isASCII) ? Data(text.utf8) : Data()
      guard var bytes = self.encoding == .password ? self.rules?.normalise(text) : typed else {
        self.apply(.message(Copy.passwordFailed))
        return
      }
      let next = await self.onSubmit(bytes)
      wipe(&bytes)
      self.apply(next)
    }
  }

  /// Shows `next`, with a shake and a haptic for a refusal and the wait for a lock-out.
  func apply(_ next: FieldState) {
    busyTask?.cancel()
    showsBusyLabel = false
    state = next
    switch next {
    case .wrong where wrongTarget != nil:
      // The kit rattles the current password's pill alone and words the miss under it.
      Haptics.error()
      wrongTarget?.shakes += 1
      Announce.say(Copy.passwordNotCurrent)
      wrongTarget?.focusInput()
    case .wrong, .message:
      Haptics.error()
      shakes += 1
      Announce.say(statusText ?? "")
      focusInput()
    case .lockedOut:
      Haptics.error()
      Announce.say(Copy.passwordLockedTitle)
      startTicker()
    case .idle, .busy:
      break
    }
  }

  func refreshLockout() {
    if case let .lockedOut(remaining) = gate() {
      state = .lockedOut(remainingMillis: remaining)
      startTicker()
    } else if case .lockedOut = state {
      state = .idle
      ticker?.invalidate()
      ticker = nil
      focusInput()
    }
  }

  private func startTicker() {
    guard ticker == nil else { return }
    ticker = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
      Task { @MainActor in self?.refreshLockout() }
    }
  }

  /// Shows the text for a short while. Typing is closed while it shows, so every character is
  /// typed into a secure field, which iOS keeps away from third-party keyboards.
  func toggleReveal() {
    if revealed {
      hide()
      focusInput()
      return
    }
    guard canReveal else { return }
    revealed = true
    revealTask = Task { [weak self] in
      try? await Task.sleep(nanoseconds: Self.revealNanos)
      guard !Task.isCancelled, let self, self.revealed else { return }
      self.hide()
    }
  }

  /// The repeat of a new password is typed into the same field under a new label.
  func relabel(_ label: String) {
    self.label = label
  }

  func forbidReveal() {
    canReveal = false
    hide()
  }

  func hide() {
    revealTask?.cancel()
    revealed = false
  }

  fileprivate func setEmpty(_ empty: Bool) {
    guard empty != isEmpty else { return }
    isEmpty = empty
    onEmptyChanged(empty)
  }

  var statusText: String? {
    switch state {
    case .idle: return nil
    case .busy: return showsBusyLabel ? Copy.passwordVerifying : nil
    case .wrong where wrongTarget != nil: return nil
    case let .wrong(triesLeft): return triesLeft.map { "\(Copy.passwordWrong) \(Copy.passwordTriesLeft($0))" } ?? Copy.passwordWrong
    case let .lockedOut(remaining): return Copy.passwordLockedBody(AttemptSchedule.countdown(remaining))
    case let .message(text): return text
    }
  }
}

/// A secure text field with nothing that could keep or move the text: no autofill, no
/// suggestions, no learning, no spellcheck, and no menu at all, so paste, copy, cut, share and
/// text from the camera are off. A private key is the exception: 64 characters cannot be typed reliably, so a key
/// field takes a paste and empties the clipboard as soon as the text is in.
final class SecretTextField: UITextField {
  var allowsPaste = false

  override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
    allowsPaste && action == #selector(UIResponder.paste(_:))
  }

  override func paste(_ sender: Any?) {
    guard allowsPaste else { return }
    super.paste(sender)
    UIPasteboard.general.items = []
  }

  override func copy(_ sender: Any?) {}

  override func cut(_ sender: Any?) {}

  // Drops are another way to put text in.
  override var textDropDelegate: UITextDropDelegate? {
    get { nil }
    set {}
  }
}

struct SecretInput: UIViewRepresentable {
  @ObservedObject var model: SecretFieldModel
  let autoFocus: Bool

  func makeUIView(context: Context) -> SecretTextField {
    let field = SecretTextField()
    field.allowsPaste = model.purpose.allowsPaste
    field.isSecureTextEntry = true
    field.textContentType = nil
    field.passwordRules = nil
    field.autocorrectionType = .no
    field.autocapitalizationType = .none
    field.spellCheckingType = .no
    field.smartQuotesType = .no
    field.smartDashesType = .no
    field.smartInsertDeleteType = .no
    if #available(iOS 17.0, *) { field.inlinePredictionType = .no }
    field.keyboardType = model.encoding == .ascii ? .asciiCapable : .default
    field.returnKeyType = model.submitTitle == nil ? .done : .go
    field.textColor = UIColor(Palette.textPrimary)
    field.tintColor = UIColor(Palette.textPrimary)
    field.font = .preferredFont(forTextStyle: .body)
    field.adjustsFontForContentSizeCategory = true
    field.accessibilityLabel = model.label
    field.attributedPlaceholder = SecretInput.placeholder(model.label)
    field.delegate = context.coordinator
    field.addTarget(context.coordinator, action: #selector(Coordinator.changed(_:)), for: .editingChanged)
    model.readInput = { [weak field] in field?.text ?? "" }
    model.clearInput = { [weak field] in field?.text = "" }
    model.focusInput = { [weak field, weak model] in
      guard let field, let model, model.acceptsInput, !model.revealed else { return }
      field.becomeFirstResponder()
    }
    model.insertInput = { [weak field] text in field?.insertText(text) }
    if autoFocus { DispatchQueue.main.async { model.focusInput() } }
    return field
  }

  /// The label is the placeholder, as in the kit.
  static func placeholder(_ label: String) -> NSAttributedString {
    NSAttributedString(string: label, attributes: [.foregroundColor: UIColor(Palette.textTertiary)])
  }

  func updateUIView(_ field: SecretTextField, context: Context) {
    field.accessibilityLabel = model.label
    field.attributedPlaceholder = SecretInput.placeholder(model.label)
    if field.isSecureTextEntry == model.revealed {
      if model.revealed { field.resignFirstResponder() }
      field.isSecureTextEntry = !model.revealed
    }
    field.isEnabled = model.acceptsInput && !model.revealed
  }

  func makeCoordinator() -> Coordinator { Coordinator(model) }

  @MainActor final class Coordinator: NSObject, UITextFieldDelegate {
    private let model: SecretFieldModel
    init(_ model: SecretFieldModel) { self.model = model }

    @objc func changed(_ field: UITextField) { model.textChanged(field.text ?? "") }

    func textFieldDidBeginEditing(_ field: UITextField) { model.isFocused = true }

    func textFieldDidEndEditing(_ field: UITextField) { model.isFocused = false }

    // The edit is applied here rather than by UIKit: a secure field otherwise empties itself when
    // typing resumes after the text was shown, and the length is capped at what opening accepts.
    func textField(_ field: UITextField, shouldChangeCharactersIn range: NSRange, replacementString string: String)
      -> Bool
    {
      let current = field.text ?? ""
      guard let bounds = Range(range, in: current) else { return false }
      let next = current.replacingCharacters(in: bounds, with: string)
      guard next.utf8.count <= PasswordRules.maxBytes else { return false }
      field.text = next
      let end = field.endOfDocument
      field.selectedTextRange = field.textRange(from: end, to: end)
      field.sendActions(for: .editingChanged)
      return false
    }

    func textFieldShouldReturn(_ field: UITextField) -> Bool {
      model.submit(field.text ?? "")
      return false
    }
  }
}

/// The pill with a lock icon and the show button, the rules and meter where a password is chosen,
/// the status line and the submit button. With `inline` the submit is a round button beside the
/// pill, as on the lock screen, and the words about the outcome are the screen's own. With
/// `repeatModel` a second pill asks for the password again on the same page.
struct SecretFieldContent: View {
  @ObservedObject var model: SecretFieldModel
  var autoFocus = true
  var inline = false
  var repeatModel: SecretFieldModel?
  var currentModel: SecretFieldModel?
  var different = false
  /// A page that gives the field more room than its rows need keeps them at the top.
  var fillsHeight = false

  var body: some View {
    content.frame(maxHeight: fillsHeight ? CGFloat.infinity : nil, alignment: .top)
  }

  @ViewBuilder private var content: some View {
    if let repeatModel {
      PairContent(model: model, again: repeatModel, current: currentModel, different: different, autoFocus: autoFocus)
    } else {
      VStack(alignment: .leading, spacing: Space.s3) {
        HStack(spacing: Space.s2_5) {
          SecretPill(model: model, autoFocus: autoFocus, errored: model.showsError, inline: inline)
          if inline, let title = model.submitTitle { goButton(title) }
        }

        if model.purpose.choosesPassword {
          StrengthMeter(strength: model.check?.strength)
          RuleLines(check: model.check, different: different).padding(.horizontal, Space.s1)
        }

        if !inline { StatusLine(model: model) }

        if !inline, let title = model.submitTitle {
          Button(title) { model.submitFromButton() }
          .buttonStyle(FilledButtonStyle(kind: .primary))
          .disabled(!model.canSubmit)
          .opacity(model.canSubmit ? 1 : Size.disabledOpacity)
        }
      }
    }
  }

  // Round, white, with a chevron: the kit's go button, named for what it does.
  private func goButton(_ title: String) -> some View {
    Button { model.submitFromButton() } label: {
      ZStack {
        Circle().fill(Palette.actionPrimary)
        if model.state == .busy {
          ProgressView().tint(Palette.onPrimary)
        } else {
          Image(systemName: "chevron.right").font(.system(size: Size.iconField, weight: .medium))
            .foregroundColor(Palette.onPrimary)
        }
      }
      .frame(width: Size.fieldPill, height: Size.fieldPill)
    }
    .disabled(!model.acceptsInput && model.state != .busy)
    .accessibilityLabel(title)
  }
}

/// The password and its repeat on one page: the meter and rules follow the first, the submit
/// waits for the rules and a repeat, and one message under the pair says what is wrong.
private struct PairContent: View {
  @ObservedObject var model: SecretFieldModel
  @ObservedObject var again: SecretFieldModel
  let current: SecretFieldModel?
  let different: Bool
  let autoFocus: Bool

  private var ready: Bool {
    model.check?.acceptable == true && !again.isEmpty && model.acceptsInput
      && (current == nil || !model.currentIsEmpty)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: Space.s3) {
      if let current {
        SecretPill(model: current, autoFocus: autoFocus, errored: model.currentErrored, inline: false)
        // The line keeps its room while empty, as the kit does, so nothing jumps when it fills.
        Text(model.currentErrored ? Copy.passwordNotCurrent : " ").font(.footnote.weight(.medium))
          .foregroundColor(Palette.danger).padding(.leading, Space.s1)
          .frame(minHeight: Space.s5, alignment: .topLeading)
      }
      SecretPill(
        model: model, autoFocus: autoFocus && current == nil,
        errored: model.showsError && !model.isPairMismatch && !model.currentErrored, inline: false)
      StrengthMeter(strength: model.check?.strength)
      RuleLines(check: model.check, different: different).padding(.horizontal, Space.s1).padding(.bottom, Space.s4)
      SecretPill(model: again, autoFocus: false, errored: model.isPairMismatch, inline: false)
      StatusLine(model: model)
      if let title = model.submitTitle {
        Button(title) {
          if let current { model.submitReplace(current: current, repeat: again) } else { model.submitPair(repeat: again) }
        }
        .buttonStyle(FilledButtonStyle(kind: .primary))
        .disabled(!ready)
        .opacity(ready ? 1 : Size.disabledOpacity)
      }
    }
  }
}

/// One pill: lock icon, the entry and the show button.
private struct SecretPill: View {
  @ObservedObject var model: SecretFieldModel
  let autoFocus: Bool
  let errored: Bool
  let inline: Bool
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    HStack(spacing: Space.s2_5) {
      if model.purpose == .importKey {
        GlyphView(glyph: .key, color: Palette.textTertiary, size: Size.iconField)
      } else {
        Image(systemName: "lock").font(.system(size: Size.iconField, weight: .light))
          .foregroundColor(Palette.textTertiary).accessibilityHidden(true)
      }
      SecretInput(model: model, autoFocus: autoFocus)
      if model.canReveal {
        Button { model.toggleReveal() } label: {
          Image(systemName: model.revealed ? "eye.slash" : "eye")
            .font(.system(size: Size.iconField, weight: .light))
            .frame(width: Size.touchMin, height: Size.touchMin)
        }
        .foregroundColor(Palette.textTertiary)
        .accessibilityLabel(model.purpose == .importKey ? importEyeLabel : (model.revealed ? Copy.passwordHide : Copy.passwordShow))
      }
    }
    .padding(.leading, Space.s5)
    .padding(.trailing, Space.s1)
    .frame(minHeight: Size.fieldPill)
    .background(Capsule(style: .continuous).fill(fill))
    .overlay(Capsule(style: .continuous).strokeBorder(Palette.danger, lineWidth: 1.5).opacity(errored ? 1 : 0))
    .contentShape(Capsule(style: .continuous))
    .onTapGesture { model.focusInput() }
    .modifier(ShakeEffect(travel: reduceMotion ? 0 : 10, shakes: CGFloat(model.shakes)))
    .animation(reduceMotion ? nil : Motion.shakePin, value: model.shakes)
    .opacity(model.acceptsInput || inline ? 1 : Size.disabledOpacity)
  }

  private var importEyeLabel: String { model.revealed ? Copy.importKeyHide : Copy.importKeyShow }

  // Raised while focused, red after a miss; the ring is inside the pill so nothing grows.
  private var fill: Color {
    if errored { return Palette.dangerBackground }
    return model.isFocused ? Palette.surface2 : Palette.surface1
  }
}

// Colour is never the only signal: every state carries its sentence.
private struct StatusLine: View {
  @ObservedObject var model: SecretFieldModel

  var body: some View {
    if case .lockedOut = model.state {
      VStack(alignment: .leading, spacing: Space.s1) {
        Text(Copy.passwordLockedTitle).font(.headline).foregroundColor(Palette.danger)
        Text(model.statusText ?? "").font(.callout).foregroundColor(Palette.textSecondary)
      }
      .accessibilityElement(children: .combine)
    } else {
      Text(model.statusText ?? " ").font(.footnote.weight(.medium))
        .foregroundColor(model.state == .busy ? Palette.textSecondary : Palette.danger)
        .padding(.leading, Space.s1)
        .frame(minHeight: Space.s5, alignment: .topLeading)
    }
  }
}

/// The rule lines. The extra one, that the password differs from the main one, is a plain line: the
/// field never holds the main password, so it cannot tick it, and the core refuses a clash when the
/// password is sealed.
private struct RuleLines: View {
  let check: PasswordCheck?
  var different = false

  var body: some View {
    VStack(alignment: .leading, spacing: Space.s1_5) {
      RuleLine(text: Copy.passwordRuleLength, met: check?.longEnough == true)
      RuleLine(text: Copy.passwordRuleCommon, met: check?.notCommon == true)
      if different { RuleLine(text: Copy.passwordRuleDifferent, met: false, checkable: false) }
    }
  }
}

/// A ring that fills green with a tick when the rule is met, and a sentence that brightens.
private struct RuleLine: View {
  let text: String
  let met: Bool
  var checkable = true
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    HStack(spacing: Space.s2_5) {
      ZStack {
        Circle().strokeBorder(Palette.surface4, lineWidth: 1.5)
        Circle().fill(Palette.safe).scaleEffect(met ? 1 : 0.01)
        Image(systemName: "checkmark").font(.system(size: 9, weight: .heavy))
          .foregroundColor(Palette.onConfirm).scaleEffect(met ? 1 : 0.01)
      }
      .frame(width: 16, height: 16)
      .animation(reduceMotion ? nil : Motion.bouncy, value: met)
      Text(text).font(.subheadline).foregroundColor(met ? Palette.textPrimary : Palette.textSecondary)
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(checkable ? "\(text), \(met ? Copy.passwordRuleMet : Copy.passwordRuleUnmet)" : text)
  }
}

/// Four bars that fill on a spring and a word, so the level never rests on colour alone.
private struct StrengthMeter: View {
  let strength: PasswordStrength?
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  private var filled: Int {
    switch strength {
    case nil: return 0
    case .tooShort?: return 1
    case .weak?: return 2
    case .okay?: return 3
    case .strong?: return 4
    }
  }

  private var colour: Color {
    switch strength {
    case .tooShort?: return Palette.danger
    case .weak?: return Palette.warning
    default: return Palette.safe
    }
  }

  var body: some View {
    HStack(spacing: Space.s3) {
      HStack(spacing: Space.s1_5) {
        ForEach(0..<4, id: \.self) { index in
          Capsule().fill(Palette.surface3).frame(height: Space.s1)
            .overlay(alignment: .leading) {
              GeometryReader { box in
                Capsule().fill(colour).frame(width: index < filled ? box.size.width : 0)
              }
            }
            .clipShape(Capsule())
        }
      }
      .animation(reduceMotion ? nil : Motion.smooth, value: filled)
      Text(strength.map(strengthWord) ?? Copy.passwordStrengthIdle).font(.footnote.weight(.semibold))
        .foregroundColor(Palette.textSecondary).frame(minWidth: 96, alignment: .trailing)
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(strength.map { Copy.passwordStrengthSpoken(strengthWord($0)) } ?? "")
    .accessibilityHidden(strength == nil)
  }
}

func strengthWord(_ strength: PasswordStrength) -> String {
  switch strength {
  case .tooShort: return Copy.passwordStrengthTooShort
  case .weak: return Copy.passwordStrengthWeak
  case .okay: return Copy.passwordStrengthOkay
  case .strong: return Copy.passwordStrengthStrong
  }
}

extension SubmitLabel {
  var text: String {
    switch self {
    case .unlock: return Copy.passwordSubmitUnlock
    case .continue: return Copy.passwordSubmitContinue
    case .next: return Copy.passwordSubmitNext
    case .done: return Copy.passwordSubmitDone
    case .erase: return Copy.passwordSubmitErase
    case .set: return Copy.passwordSubmitSet
    case .change: return Copy.passwordSubmitChange
    case .second: return Copy.passwordSubmitSecond
    }
  }
}

/// A horizontal shake that settles after `shakes` increments.
struct ShakeEffect: GeometryEffect {
  var travel: CGFloat
  var shakes: CGFloat

  var animatableData: CGFloat {
    get { shakes }
    set { shakes = newValue }
  }

  func effectValue(size: CGSize) -> ProjectionTransform {
    ProjectionTransform(CGAffineTransform(translationX: travel * sin(shakes * .pi * 3), y: 0))
  }
}
