import SwiftUI
import UIKit

enum PickerImportResult: Equatable { case accepted, badChecksum }

/// Slots and typed prefix for the import picker. Words are word indices; the typed prefix is raw
/// letter bytes from the on-screen keys, so the system keyboard never sees any of it.
final class WordPickerModel: ObservableObject {
  @Published private(set) var slots: [Int?]
  @Published private(set) var current = 0
  @Published private(set) var prefix: [UInt8] = []
  @Published private(set) var message: String?
  @Published private(set) var busy = false
  @Published var wordCount: Int { didSet { resize() } }

  let lookup: WordLookup
  /// On the import page there is no 12/24 switch: typing on past a full twelve starts twenty-four.
  var extendsPastTwelve = false
  private let importPhrase: ([Int]) async -> PickerImportResult
  private let finish: (Bool) -> Void

  init(
    lookup: WordLookup, importPhrase: @escaping ([Int]) async -> PickerImportResult,
    finish: @escaping (Bool) -> Void
  ) {
    self.lookup = lookup
    self.importPhrase = importPhrase
    self.finish = finish
    wordCount = 12
    slots = Array(repeating: nil, count: 12)
  }

  var anyFilled: Bool { slots.contains { $0 != nil } }
  var complete: Bool { !slots.contains { $0 == nil } }
  var suggestions: [Int] { lookup.suggestions(prefix: prefix) }

  private func resize() {
    if slots.count == wordCount { return }
    if slots.count > wordCount {
      slots.removeLast(slots.count - wordCount)
    } else {
      slots.append(contentsOf: Array(repeating: nil, count: wordCount - slots.count))
    }
    current = min(current, wordCount - 1)
    message = nil
  }

  func select(_ slot: Int) {
    current = slot
    prefix = []
  }

  func type(_ letter: UInt8) {
    guard prefix.count < 8 else { return }
    if extendsPastTwelve, prefix.isEmpty, complete, wordCount == 12, current == 11 {
      wordCount = 24
      current = 12
    }
    prefix.append(letter)
    let matches = lookup.suggestions(prefix: prefix, limit: 2)
    // BIP-39 words are unique by their first four letters, so one match can be taken early.
    if matches.count == 1, prefix.count >= 4 { choose(matches[0]) }
  }

  func backspace() {
    if !prefix.isEmpty {
      prefix.removeLast()
    } else if slots[current] != nil {
      slots[current] = nil
    } else if current > 0 {
      current -= 1
    }
  }

  func choose(_ index: Int) {
    slots[current] = index
    prefix = []
    message = nil
    if let next = slots.indices.first(where: { $0 > current && slots[$0] == nil }) {
      current = next
    }
  }

  func pasteFromClipboard() {
    guard let text = UIPasteboard.general.string else {
      message = Copy.pasteNotPhrase
      return
    }
    switch PhraseParser.parse(text, lookup: lookup) {
    case let .parsed(indices):
      wordCount = indices.count
      slots = indices.map { Optional($0) }
      current = indices.count - 1
      prefix = []
      // The clipboard held the whole phrase; it is cleared as soon as it has been read.
      UIPasteboard.general.items = []
      message = Copy.pasted
    case .unsupportedLength:
      message = Copy.unsupportedLength
    case .notAPhrase:
      message = Copy.pasteNotPhrase
    }
  }

  func submit() {
    guard complete, !busy else { return }
    busy = true
    var phrase = slots.compactMap { $0 }
    Task { @MainActor in
      let result = await importPhrase(phrase)
      phrase = []
      busy = false
      switch result {
      case .accepted: finish(true)
      // No slot is highlighted: the checksum does not say which word is wrong.
      case .badChecksum:
        message = Copy.badChecksum
        Haptics.error()
      }
    }
  }

  func cancel() { finish(false) }

  var filledCount: Int { slots.compactMap { $0 }.count }

  /// The words as indices, only when every slot is filled.
  func takeWords() -> [Int]? { complete ? slots.compactMap { $0 } : nil }

  func showChecksumError() {
    message = Copy.badChecksum
    Haptics.error()
  }

  func wipeWords() {
    slots = Array(repeating: nil, count: 12)
    wordCount = 12
    current = 0
    prefix = []
    message = nil
  }
}

struct WordPickerView: View {
  @ObservedObject var model: WordPickerModel
  @StateObject private var capture = CaptureMonitor()
  @State private var confirmCancel = false

  let rows: [[UInt8]] = ["qwertyuiop", "asdfghjkl", "zxcvbnm"].map { Array($0.utf8) }

  var body: some View {
    VStack(spacing: Space.s3) {
      HStack {
        Button(Copy.cancel) { model.anyFilled ? (confirmCancel = true) : model.cancel() }
          .buttonStyle(GhostButtonStyle())
        Spacer()
        Button(Copy.paste) { model.pasteFromClipboard() }.buttonStyle(GhostButtonStyle())
      }
      Text(Copy.pickerTitle).font(.title3.weight(.semibold)).foregroundColor(Palette.textPrimary)
        .accessibilityAddTraits(.isHeader)
      Text(Copy.pickerBody).font(.footnote).foregroundColor(Palette.textSecondary)
      Picker("Length", selection: $model.wordCount) {
        Text(Copy.words12).tag(12)
        Text(Copy.words24).tag(24)
      }
      .pickerStyle(.segmented)
      ScrollView { slotGrid }
      Text(model.message ?? " ").font(.footnote).foregroundColor(Palette.warning)
        .multilineTextAlignment(.center)
        .onChange(of: model.message) { if let text = $0 { Announce.say(text) } }
      suggestionRow
      keyboard
      Button(Copy.importAction) { model.submit() }
        .buttonStyle(FilledButtonStyle(kind: .primary))
        .disabled(!model.complete || model.busy)
        .opacity(model.complete ? 1 : Size.disabledOpacity)
    }
    .padding(Space.gutter)
    .background(Palette.canvas.ignoresSafeArea())
    .opacity(capture.isCaptured ? 0 : 1)
    .confirmationDialog(Copy.clearWordsTitle, isPresented: $confirmCancel, titleVisibility: .visible) {
      Button(Copy.clear, role: .destructive) { model.cancel() }
      Button(Copy.keepEditing, role: .cancel) {}
    } message: {
      Text(Copy.clearWordsBody)
    }
  }

  var slotGrid: some View {
    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: Space.s2), count: 3), spacing: Space.s2) {
      ForEach(model.slots.indices, id: \.self) { slot in
        Button { model.select(slot) } label: {
          HStack(spacing: Space.s1) {
            Text("\(slot + 1)").font(.caption2.monospacedDigit()).foregroundColor(Palette.textSecondary)
            Text(label(slot)).font(.footnote.weight(.medium)).lineLimit(1).minimumScaleFactor(0.7)
              .foregroundColor(Palette.textPrimary)
            Spacer(minLength: 0)
          }
          .padding(.horizontal, Space.s2)
          .frame(maxWidth: .infinity, minHeight: Size.touchMin)
          .background(model.current == slot ? Palette.surface3 : Palette.surface1)
          .overlay(
            RoundedRectangle(cornerRadius: Radius.xs, style: .continuous)
              .stroke(model.current == slot ? Palette.textPrimary : Color.clear, lineWidth: 1))
          .clipShape(RoundedRectangle(cornerRadius: Radius.xs, style: .continuous))
        }
        .accessibilityLabel(Copy.wordSlot(slot + 1))
        .accessibilityIdentifier("word-slot-\(slot + 1)")
        .accessibilityValue(model.slots[slot] == nil ? Copy.emptySlot : "filled")
      }
    }
  }

  func label(_ slot: Int) -> String {
    if slot == model.current && !model.prefix.isEmpty { return String(decoding: model.prefix, as: UTF8.self) }
    if let index = model.slots[slot] { return model.lookup.word(index) }
    return "—"
  }

  var suggestionRow: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: Space.s2) {
        ForEach(model.suggestions, id: \.self) { index in
          Button(model.lookup.word(index)) { model.choose(index) }
            .font(.callout.weight(.medium)).foregroundColor(Palette.textPrimary)
            .padding(.horizontal, Space.s3)
            .frame(minHeight: Size.touchMin)
            .background(Palette.surface2)
            .clipShape(Capsule())
            .accessibilityIdentifier("word-suggestion-\(model.lookup.word(index))")
        }
      }
    }
    .frame(minHeight: Size.touchMin)
  }

  // The system keyboard would learn the words; these keys talk only to the model.
  var keyboard: some View {
    VStack(spacing: Space.s2) {
      ForEach(rows.indices, id: \.self) { row in
        HStack(spacing: Space.s1) {
          ForEach(rows[row], id: \.self) { letter in
            Button { model.type(letter) } label: {
              Text(String(UnicodeScalar(letter ^ 0x20))).font(.body.weight(.medium))
                .foregroundColor(Palette.textPrimary)
                .frame(maxWidth: .infinity, minHeight: Size.touchMin)
                .background(Palette.surface2)
                .clipShape(RoundedRectangle(cornerRadius: Radius.xs, style: .continuous))
            }
            .accessibilityLabel(String(UnicodeScalar(letter)))
            .accessibilityIdentifier("word-key-\(String(UnicodeScalar(letter)))")
          }
          if row == rows.count - 1 {
            Button { model.backspace() } label: {
              Image(systemName: "delete.left").foregroundColor(Palette.textPrimary)
                .frame(minWidth: Size.buttonLg, minHeight: Size.touchMin)
                .background(Palette.surface2)
                .clipShape(RoundedRectangle(cornerRadius: Radius.xs, style: .continuous))
            }
            .accessibilityLabel(Copy.delete)
            .accessibilityIdentifier("word-key-Delete")
          }
        }
      }
    }
  }
}
