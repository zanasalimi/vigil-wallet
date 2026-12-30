import Combine
import ExpoModulesCore
import SwiftUI
import UIKit

/// What the embedded phrase field needs from the signer: somewhere to register, so that
/// `importPhrase` can take the words from it.
@MainActor
protocol PhraseHost: AnyObject {
  func attachPhrase(_ source: PhraseSource)
  func detachPhrase(_ source: PhraseSource)
  func phraseLookup() throws -> WordLookup
}

/// The words on the page, handed over once, to the signer only.
@MainActor
protocol PhraseSource: AnyObject {
  func takeWords() -> [Int]?
  func showChecksumError()
  func wipeWords()
}

/// What the page's phrase box shows and does, over the entry's rules. Nothing here is sent to
/// script; the signer takes the words itself.
@MainActor
final class PhraseFieldModel: ObservableObject {
  let entry: PhraseEntry
  let lookup: WordLookup
  /// Raised on every change so the views redraw; the entry itself is not observable.
  @Published private(set) var revision = 0
  @Published private(set) var fieldText = ""
  @Published private(set) var notice: String?
  @Published private(set) var focusRequests = 0
  /// Set when the field cannot be kept out of screenshots: no word is drawn after that.
  @Published private(set) var masked = false
  /// How many chips at the end are new, so they pop in.
  private(set) var grew = 0

  init(lookup: WordLookup) {
    self.lookup = lookup
    entry = PhraseEntry(lookup: lookup)
  }

  var message: String? { entry.hasUnknownWord ? Copy.phraseBadWord : notice }
  var complete: Bool { entry.complete }

  func mask() {
    guard !masked else { return }
    masked = true
    changed()
  }

  /// What a chip draws for its word.
  func shown(_ word: String) -> String { masked ? "\u{2022}\u{2022}\u{2022}\u{2022}" : word }

  private func changed(grew: Int = 0) {
    self.grew = grew
    revision += 1
  }

  func typed(_ text: String) {
    let before = entry.chipCount
    let remainder = entry.onText(text)
    fieldText = remainder
    notice = nil
    changed(grew: entry.chipCount - before)
  }

  func commit() {
    let before = entry.chipCount
    guard entry.commit() else { return }
    fieldText = ""
    notice = nil
    changed(grew: entry.chipCount - before)
  }

  func pullBack() {
    guard entry.pullBack() else { return }
    fieldText = entry.draft
    notice = nil
    changed()
  }

  func choose(_ word: Int) {
    let before = entry.chipCount
    entry.accept(word)
    fieldText = ""
    notice = nil
    changed(grew: entry.chipCount - before)
  }

  func edit(_ position: Int) {
    entry.edit(position)
    fieldText = entry.draft
    notice = nil
    focusRequests += 1
    changed()
  }

  func pasteFromClipboard() {
    let board = UIPasteboard.general
    let outcome = entry.paste(board.string ?? "")
    // Whatever it was, it leaves the clipboard.
    board.string = ""
    fieldText = ""
    switch outcome {
    case .filled: notice = nil
    case .unsupportedLength: notice = Copy.unsupportedLength
    case .notAPhrase: notice = Copy.pasteNotPhrase
    }
    if let notice { Announce.say(notice) }
    changed(grew: outcome == .notAPhrase ? 0 : entry.chipCount)
  }

  func takeWords() -> [Int]? { entry.indices() }

  func showChecksumError() {
    notice = Copy.badChecksum
    Announce.say(Copy.badChecksum)
    changed()
  }

  func wipeWords() {
    entry.wipeAll()
    fieldText = ""
    notice = nil
    changed()
  }
}

/// `VigilPhraseField`: the recovery-phrase field embedded in a React Native screen. A box of
/// numbered chips with one entry among them; the entry asks the keyboard for no suggestions,
/// no autocorrection and no learning, and Paste clears the clipboard. JavaScript hears only how
/// many words are in and whether the phrase can be sent; the signer takes the words itself.
final class PhraseFieldView: ExpoView, PhraseSource {
  let onState = EventDispatcher()
  weak var host: PhraseHost?

  private let container = SecureContainerView()
  private var hosting: UIHostingController<PhraseFieldContent>?
  private var model: PhraseFieldModel?
  private var changes: AnyCancellable?
  private var observer: NSObjectProtocol?
  private var reported = (-1, -1, -1)
  private var reportedMask = false

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    container.frame = bounds
    container.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    addSubview(container)
    container.onUnprotected = { [weak self] in
      MainActor.assumeIsolated { self?.model?.mask() }
    }
  }

  deinit {
    if let observer { NotificationCenter.default.removeObserver(observer) }
  }

  @MainActor
  func build() {
    guard let host, model == nil else { return }
    let lookup: WordLookup
    do { lookup = try host.phraseLookup() } catch { return }
    let model = PhraseFieldModel(lookup: lookup)
    let controller = UIHostingController(rootView: PhraseFieldContent(model: model))
    controller.view.backgroundColor = .clear
    controller.view.frame = container.contentView.bounds
    controller.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    container.contentView.addSubview(controller.view)
    hosting = controller
    self.model = model
    changes = model.$revision.sink { [weak self] _ in
      // The revision publishes before the views change, so read the state a turn later.
      DispatchQueue.main.async { self?.report() }
    }
    observer = NotificationCenter.default.addObserver(
      forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main
    ) { [weak self] _ in MainActor.assumeIsolated { self?.model?.wipeWords() } }
    if container.isShownUnprotected { model.mask() }
    host.attachPhrase(self)
    report()
  }

  private func report() {
    guard let model else { return }
    let entry = model.entry
    let state = (entry.filled, entry.size, contentHeight())
    // The mask changes no count, so it is remembered apart from them.
    if state == reported && model.masked == reportedMask { return }
    reportedMask = model.masked
    reported = state
    onState([
      "count": state.0, "size": state.1, "complete": model.complete, "height": state.2,
      "unprotected": model.masked,
    ])
  }

  /// The height the page must give the field, in points, at the width it was given.
  private func contentHeight() -> Int {
    guard let hosting, bounds.width > 0 else { return 0 }
    let fitted = hosting.sizeThatFits(in: CGSize(width: bounds.width, height: .greatestFiniteMagnitude))
    return Int(fitted.height.rounded(.up))
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    MainActor.assumeIsolated { report() }
  }

  func takeWords() -> [Int]? { model?.takeWords() }
  func showChecksumError() { model?.showChecksumError() }
  func wipeWords() { model?.wipeWords() }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    MainActor.assumeIsolated {
      if window == nil {
        model?.wipeWords()
        host?.detachPhrase(self)
      } else if model != nil {
        host?.attachPhrase(self)
      }
    }
  }
}

/// The page's phrase field: the box of chips with the entry among them, the suggestions, and a
/// paste button with the count.
struct PhraseFieldContent: View {
  @ObservedObject var model: PhraseFieldModel
  @StateObject private var capture = CaptureMonitor()
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  private static let chipHeight: CGFloat = 32
  private static let entrySlot = -1

  var body: some View {
    let entry = model.entry
    VStack(alignment: .leading, spacing: 0) {
      FlowLayout(spacing: Space.s1_5, lineSpacing: Space.s1_5) {
        // The entry keeps one identity wherever it sits. Keyed by slot, a new chip before it would
        // rebuild the text field, which drops the keyboard and every key typed after the space.
        ForEach(
          Array(0..<entry.insertAt) + [Self.entrySlot] + Array(entry.insertAt..<entry.chipCount),
          id: \.self
        ) { slot in
          if slot == Self.entrySlot {
            PhraseEntryField(model: model, placeholder: entry.chipCount == 0 ? Copy.phraseEmpty : "")
              .frame(width: entry.chipCount == 0 ? nil : 96, height: Self.chipHeight)
          } else {
            chip(slot)
          }
        }
      }
      .frame(maxWidth: .infinity, minHeight: 150 - 2 * Space.s3_5, alignment: .topLeading)
      .padding(Space.s3_5)
      .background(Palette.surface1)
      .clipShape(RoundedRectangle(cornerRadius: Radius.tile, style: .continuous))
      // A suggestion spells out the word being typed.
      if !model.masked && !entry.suggestions().isEmpty { suggestionRow.padding(.top, Space.s2) }
      HStack {
        Button { model.pasteFromClipboard() } label: { Label(Copy.paste, systemImage: "doc.on.clipboard") }
          .buttonStyle(GhostButtonStyle())
        Spacer()
        Text(Copy.phraseCount(entry.filled, entry.size)).font(.footnote.weight(.medium).monospacedDigit())
          .foregroundColor(Palette.textSecondary)
          .accessibilityAddTraits(.updatesFrequently)
      }
      .padding(.top, Space.s3)
      if let text = model.message {
        Text(text).font(.footnote).foregroundColor(Palette.danger).padding(.top, Space.s2)
      }
    }
    .opacity(capture.isCaptured ? 0 : 1)
  }

  private func chip(_ position: Int) -> some View {
    let entry = model.entry
    let valid = entry.isValid(position)
    let word = entry.chipText(position)
    let isNew = position >= entry.chipCount - model.grew
    return Button { model.edit(position) } label: {
      HStack(spacing: Space.s1_5) {
        Text("\(position + 1)").font(.system(size: 11.5)).foregroundColor(Palette.textTertiary)
        Text(model.shown(word)).font(.system(size: 14.5, weight: .medium)).foregroundColor(valid ? Palette.textPrimary : Palette.danger)
      }
      .padding(.horizontal, 11)
      .frame(height: Self.chipHeight)
      .background(Palette.surface3)
      .clipShape(Capsule())
      .overlay(Capsule().stroke(valid ? Color.clear : Palette.danger, lineWidth: 1))
    }
    .buttonStyle(.plain)
    .accessibilityLabel(valid ? Copy.wordNamed(position + 1, word) : Copy.wordUnknown(position + 1, word))
    .transition(reduceMotion || !isNew ? .identity : .scale(scale: 0.6).combined(with: .opacity))
    .animation(reduceMotion ? nil : Motion.bouncy, value: model.revision)
  }

  private var suggestionRow: some View {
    HStack(spacing: Space.s2) {
      ForEach(model.entry.suggestions(), id: \.self) { index in
        Button(model.lookup.word(index)) { model.choose(index) }
          .font(.callout.weight(.medium)).foregroundColor(Palette.textPrimary)
          .padding(.horizontal, Space.s4)
          .frame(minHeight: Size.touchMin)
          .background(Palette.surface2)
          .clipShape(Capsule())
          .accessibilityIdentifier("word-suggestion-\(model.lookup.word(index))")
      }
      Spacer(minLength: 0)
    }
  }
}

/// The entry among the chips. UIKit is used because SwiftUI's field cannot tell a backspace in an
/// empty field, and cannot be told to keep the keyboard from suggesting, correcting or learning.
struct PhraseEntryField: UIViewRepresentable {
  @ObservedObject var model: PhraseFieldModel
  let placeholder: String

  func makeUIView(context: Context) -> EntryTextField {
    let field = EntryTextField()
    field.autocorrectionType = .no
    field.spellCheckingType = .no
    field.smartDashesType = .no
    field.smartQuotesType = .no
    field.smartInsertDeleteType = .no
    field.autocapitalizationType = .none
    field.textContentType = nil
    field.keyboardType = .asciiCapable
    field.returnKeyType = .done
    field.inputAssistantItem.leadingBarButtonGroups = []
    field.inputAssistantItem.trailingBarButtonGroups = []
    field.textColor = UIColor(Palette.textPrimary)
    field.font = .systemFont(ofSize: 16)
    field.delegate = context.coordinator
    field.addTarget(context.coordinator, action: #selector(Coordinator.changed(_:)), for: .editingChanged)
    field.onBackspaceWhenEmpty = { [weak field, weak coordinator = context.coordinator] in
      if let field { coordinator?.pullBack(field) }
    }
    field.accessibilityIdentifier = "phrase-entry"
    return field
  }

  func updateUIView(_ field: EntryTextField, context: Context) {
    context.coordinator.model = model
    if field.isSecureTextEntry != model.masked { field.isSecureTextEntry = model.masked }
    field.attributedPlaceholder = NSAttributedString(
      string: placeholder, attributes: [.foregroundColor: UIColor(Palette.textTertiary)])
    if field.text != model.fieldText { field.text = model.fieldText }
    if context.coordinator.focusRequests != model.focusRequests {
      context.coordinator.focusRequests = model.focusRequests
      DispatchQueue.main.async { field.becomeFirstResponder() }
    }
  }

  func makeCoordinator() -> Coordinator { Coordinator(model: model) }

  final class Coordinator: NSObject, UITextFieldDelegate {
    var model: PhraseFieldModel
    var focusRequests = 0

    init(model: PhraseFieldModel) { self.model = model }

    @objc func changed(_ field: UITextField) {
      MainActor.assumeIsolated {
        model.typed(field.text ?? "")
        settle(field)
      }
    }

    func pullBack(_ field: UITextField) {
      MainActor.assumeIsolated {
        model.pullBack()
        settle(field)
      }
    }

    func textFieldShouldReturn(_ field: UITextField) -> Bool {
      MainActor.assumeIsolated {
        model.commit()
        settle(field)
      }
      return false
    }

    /// The next key can arrive before SwiftUI updates the field. A committed word still in it
    /// would then be read, and committed, a second time.
    @MainActor private func settle(_ field: UITextField) {
      if field.text != model.fieldText { field.text = model.fieldText }
    }
  }
}

/// A text field that reports a backspace with nothing left to delete, and that offers no menu to
/// copy, cut or share what is typed.
final class EntryTextField: UITextField {
  var onBackspaceWhenEmpty: () -> Void = {}

  override func deleteBackward() {
    let wasEmpty = text?.isEmpty ?? true
    super.deleteBackward()
    if wasEmpty { onBackspaceWhenEmpty() }
  }

  override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
    false
  }
}
