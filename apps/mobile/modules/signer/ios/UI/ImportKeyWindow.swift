import SwiftUI
import UIKit

/// What the key window decided. Only a handle and an address leave it, never a character of the key.
struct ImportKeyOutcome {
  var status: String
  var handle: String?
  var address: String?

  static let cancelled = ImportKeyOutcome(status: "cancelled")
}

/// How the owner judged the text that was typed, so the window can show it under the field.
enum KeyPreview {
  /// The wallet the key opens.
  case wallet(String)
  /// Something the person can fix under the field.
  case refusal(String)
  /// Nothing to show yet.
  case incomplete
  /// The window ends here with this wire status.
  case end(String)
}

/// The window a private key is typed or pasted into, as the kit draws it: a close button and the "screenshots
/// blocked" chip on top, the field, a paste button, and under them the wallet the key would add, in the same
/// window, so what is imported is what was read. Nothing about the key leaves it except as bytes handed to the owner.
struct ImportKeyView: View {
  let preview: (Data) async -> KeyPreview
  let submit: (Data) async -> ImportKeyOutcome?
  let finish: (ImportKeyOutcome) -> Void

  @StateObject private var model: SecretFieldModel
  @State private var wallet: String?
  @State private var error: String?
  @State private var submitting = false
  @State private var generation = 0
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  private static let keyDigits = 64
  private static let addressStyle = TypeStyle(
    size: 17, weight: .medium, lineHeight: 24, letterSpacing: -0.01, textStyle: .body)

  init(
    rules: SecretRules?, preview: @escaping (Data) async -> KeyPreview,
    submit: @escaping (Data) async -> ImportKeyOutcome?, finish: @escaping (ImportKeyOutcome) -> Void
  ) {
    self.preview = preview
    self.submit = submit
    self.finish = finish
    _model = StateObject(
      wrappedValue: SecretFieldModel(
        purpose: .importKey, label: Copy.importKeyLabel, submitTitle: nil, encoding: .ascii, rules: rules))
  }

  var body: some View {
    VStack(spacing: 0) {
      ScrollView { page }
      foot
    }
    .background(Palette.canvas.ignoresSafeArea())
    .onAppear { wire() }
  }

  private var page: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack {
        IconButton(glyph: .close, label: Copy.cancel) { finish(.cancelled) }
        Spacer()
        Badge(label: Copy.importKeyChip, glyph: .eyeOff, compact: true)
      }
      Text(Copy.importKeyTitle).font(.title2.weight(.semibold)).foregroundColor(Palette.textPrimary)
        .accessibilityAddTraits(.isHeader).padding(.top, Space.s2_5).padding(.horizontal, Space.s1)
      Text(Copy.importKeyBody).kit(KitType.bodyText).foregroundColor(Palette.textSecondary)
        .padding(.top, Space.s2).padding(.horizontal, Space.s1)
      SecretFieldContent(model: model).padding(.top, Space.s5)
      pasteRow.padding(.top, Space.s2_5)
      if let error {
        HStack(spacing: Space.s1_5) {
          GlyphView(glyph: .alert, color: Palette.danger, size: Size.iconSm)
          Text(error).font(.footnote.weight(.medium)).foregroundColor(Palette.danger)
        }
        .padding(.top, Space.s2_5).accessibilityElement(children: .combine)
      }
      if let wallet {
        walletCard(wallet).padding(.top, Space.s3_5)
          .transition(reduceMotion ? .opacity : .opacity.combined(with: .offset(y: -Space.s1_5)))
      }
    }
    .padding(.horizontal, Space.gutter).padding(.top, Space.s2).padding(.bottom, Space.s4)
    .frame(maxWidth: .infinity, alignment: .leading)
    .animation(reduceMotion ? nil : Motion.smooth, value: wallet)
  }

  private var pasteRow: some View {
    HStack {
      Button(action: paste) { Text(Copy.importKeyPaste) }
        .buttonStyle(PillButtonStyle(kind: .secondary, size: .small, glyph: .clipboard, fills: false))
      Spacer(minLength: Space.s3)
      Text(Copy.importKeyPasteNote).font(.caption).foregroundColor(Palette.textTertiary)
        .multilineTextAlignment(.trailing)
    }
  }

  private func walletCard(_ address: String) -> some View {
    VStack(spacing: Space.s2_5) {
      Text(Copy.importConfirmTitle).font(.caption).foregroundColor(Palette.textTertiary)
        .accessibilityHidden(true)
      VStack(spacing: Space.s1) {
        ForEach(Array(AddressGroups.rows(address).enumerated()), id: \.offset) { _, row in
          Text(styled(row)).font(.system(size: 17, weight: .medium, design: .monospaced)).kerning(Self.addressStyle.kern)
            .monospacedDigit().multilineTextAlignment(.center)
        }
      }
      // The whole address is read out, never a shortened form.
      .accessibilityElement(children: .ignore)
      .accessibilityLabel("\(Copy.importConfirmTitle). \(address)")
    }
    .padding(Space.s4).frame(maxWidth: .infinity)
    .background(RoundedRectangle(cornerRadius: Radius.tile, style: .continuous).fill(Palette.surface1))
  }

  private func styled(_ row: [AddressGroups.Group]) -> AttributedString {
    var line = AttributedString()
    for (index, group) in row.enumerated() {
      if index > 0 { line.append(AttributedString(" ")) }
      var part = AttributedString(group.text)
      part.foregroundColor = group.emphasised ? Palette.textPrimary : Palette.textSecondary
      if group.emphasised { part.font = .system(size: 17, weight: .semibold, design: .monospaced) }
      line.append(part)
    }
    return line
  }

  private var foot: some View {
    VStack(spacing: Space.s2_5) {
      Button(submitting ? Copy.importKeyBusy : Copy.importConfirm) { model.submitFromButton() }
        .buttonStyle(PillButtonStyle(kind: .primary))
        .disabled(wallet == nil || submitting)
      Button(Copy.cancel) { finish(.cancelled) }.buttonStyle(PillButtonStyle(kind: .ghost))
    }
    .padding(EdgeInsets(top: Space.s2, leading: Space.gutter, bottom: Space.s4, trailing: Space.gutter))
  }

  // The field reports each edit; the window checks it, and the Import press is only taken for what was checked.
  private func wire() {
    model.submitGate = { wallet != nil && !submitting }
    model.onKeyTyped = { text in typed(text) }
    model.onSubmit = { bytes in
      submitting = true
      if let outcome = await submit(bytes) {
        finish(outcome)
        return .busy
      }
      submitting = false
      wallet = nil
      return .idle
    }
  }

  private func typed(_ text: String) {
    if submitting { return }
    generation += 1
    let mine = generation
    wallet = nil
    var probe = Data(text.utf8)
    let malformed = ImportKeyText.hasNonHex(probe)
    let long = probe.count >= Self.keyDigits
    wipe(&probe)
    error = malformed ? Copy.importKeyInvalid : nil
    // A key needs 64 digits, so anything shorter is still being typed and is not worth checking.
    guard !malformed, long else { return }
    Task { @MainActor in
      var bytes = Data(text.utf8)
      let result = await preview(bytes)
      wipe(&bytes)
      guard mine == generation else { return }
      switch result {
      case let .wallet(address):
        wallet = address
        Announce.say(Copy.importConfirmTitle)
      case let .refusal(line):
        error = line
        Announce.say(line)
      case let .end(status):
        finish(ImportKeyOutcome(status: status))
      case .incomplete:
        break
      }
    }
  }

  // The text goes from the clipboard into the field and the clipboard is emptied at once.
  private func paste() {
    if let text = UIPasteboard.general.string, !text.isEmpty { model.insertInput(text) }
    UIPasteboard.general.items = []
    model.focusInput()
  }
}
