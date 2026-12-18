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

/// `VigilPhraseField`: the recovery-phrase field embedded in a React Native screen. The letters
/// are on-screen keys, so the system keyboard never sees the words. JavaScript hears only how many
/// words are in and whether the phrase can be sent; the signer takes the words itself.
final class PhraseFieldView: ExpoView, PhraseSource {
  let onState = EventDispatcher()
  weak var host: PhraseHost?

  private let container = SecureContainerView()
  private var hosting: UIHostingController<PhraseFieldContent>?
  private var model: WordPickerModel?
  private var changes: AnyCancellable?
  private var observer: NSObjectProtocol?
  private var reported = (-1, -1, -1)

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    container.frame = bounds
    container.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    addSubview(container)
  }

  deinit {
    if let observer { NotificationCenter.default.removeObserver(observer) }
  }

  @MainActor
  func build() {
    guard let host, model == nil else { return }
    let lookup: WordLookup
    do { lookup = try host.phraseLookup() } catch { return }
    let model = WordPickerModel(lookup: lookup, importPhrase: { _ in .badChecksum }, finish: { _ in })
    model.extendsPastTwelve = true
    let controller = UIHostingController(rootView: PhraseFieldContent(model: model))
    controller.view.backgroundColor = .clear
    controller.view.frame = container.contentView.bounds
    controller.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    container.contentView.addSubview(controller.view)
    hosting = controller
    self.model = model
    changes = model.$slots.sink { [weak self] _ in
      // The slots publish before they change, so read the count a turn later.
      DispatchQueue.main.async { self?.report() }
    }
    observer = NotificationCenter.default.addObserver(
      forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main
    ) { [weak self] _ in MainActor.assumeIsolated { self?.model?.wipeWords() } }
    host.attachPhrase(self)
    report()
  }

  private func report() {
    guard let model else { return }
    let state = (model.filledCount, model.wordCount, contentHeight())
    if state == reported { return }
    reported = state
    onState(["count": state.0, "size": state.1, "complete": model.complete, "height": state.2])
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

/// The page's phrase field: the numbered slots, a paste button with the count, the suggestions
/// and the letter keys, drawn from the same parts as the import window.
struct PhraseFieldContent: View {
  @ObservedObject var model: WordPickerModel
  @StateObject private var capture = CaptureMonitor()

  var body: some View {
    let parts = WordPickerView(model: model)
    VStack(spacing: Space.s3) {
      if !model.anyFilled && model.prefix.isEmpty {
        Text(Copy.phraseEmpty).font(.footnote).foregroundColor(Palette.textSecondary)
          .frame(maxWidth: .infinity, alignment: .leading)
      }
      parts.slotGrid
      HStack {
        Button(Copy.paste) { model.pasteFromClipboard() }.buttonStyle(GhostButtonStyle())
        Spacer()
        Text(Copy.phraseCount(model.filledCount, model.wordCount)).font(.footnote.monospacedDigit())
          .foregroundColor(Palette.textSecondary)
      }
      Text(model.message ?? " ").font(.footnote).foregroundColor(Palette.warning)
        .multilineTextAlignment(.center)
        .onChange(of: model.message) { if let text = $0 { Announce.say(text) } }
      parts.suggestionRow
      parts.keyboard
    }
    .opacity(capture.isCaptured ? 0 : 1)
  }
}
