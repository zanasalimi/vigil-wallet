import SwiftUI

enum PinPadState: Equatable { case idle, entering, wrong, lockedOut, unlocking }

enum PinSubmitResult: Equatable {
  case accepted
  case rejected(message: String)
  case lockedOut
}

enum PinPadOutcome: Equatable { case accepted, cancelled, biometric }

/// What a pad asks for and how it reacts. The model never sees what the pad is for; the owner
/// decides in `submit`. The entered bytes are handed over once and wiped here afterwards.
struct PinPadConfig {
  struct Texts {
    let title: String
    let subtitle: String
  }
  var digits: Texts
  var passcode: Texts
  var initialKind: PinKind = .digits
  var allowKindToggle = false
  /// Label for the biometric key, nil when it should not be shown.
  var biometricLabel: String?
  var cancellable = false
  var busyText = Copy.unlocking
  /// Shown before anything is typed, for example after the two entries of a new PIN differed.
  var initialMessage: String?
}

final class PinPadModel: ObservableObject {
  @Published private(set) var state: PinPadState = .idle
  @Published private(set) var count = 0
  @Published private(set) var message: String?
  @Published private(set) var kind: PinKind
  @Published private(set) var remainingMillis: Int64 = 0
  @Published private(set) var shakes = 0

  let config: PinPadConfig
  private let gate: () -> AttemptGate
  private let submit: ([UInt8]) async -> PinSubmitResult
  private let finish: (PinPadOutcome) -> Void
  private var buffer: [UInt8] = []

  init(
    config: PinPadConfig, gate: @escaping () -> AttemptGate = { .open },
    submit: @escaping ([UInt8]) async -> PinSubmitResult, finish: @escaping (PinPadOutcome) -> Void
  ) {
    self.config = config
    self.kind = config.initialKind
    self.gate = gate
    self.submit = submit
    self.finish = finish
    message = config.initialMessage
    refreshLockout()
  }

  deinit { wipe(&buffer) }

  var texts: PinPadConfig.Texts { kind == .digits ? config.digits : config.passcode }
  var keysEnabled: Bool { state != .lockedOut && state != .unlocking }

  func refreshLockout() {
    if case let .lockedOut(remaining) = gate() {
      remainingMillis = remaining
      state = .lockedOut
    } else if state == .lockedOut {
      state = .idle
      remainingMillis = 0
    }
  }

  func press(_ digit: UInt8) {
    guard keysEnabled, kind == .digits, buffer.count < PinRules.digitCount else { return }
    Haptics.key()
    buffer.append(digit)
    count = buffer.count
    state = .entering
    message = nil
    if buffer.count == PinRules.digitCount { send() }
  }

  func delete() {
    guard keysEnabled, !buffer.isEmpty else { return }
    buffer.removeLast()
    count = buffer.count
    if buffer.isEmpty { state = .idle }
  }

  func submitPasscode(_ bytes: [UInt8]) {
    guard keysEnabled else { return }
    buffer = bytes
    send()
  }

  func toggleKind() {
    guard config.allowKindToggle, keysEnabled else { return }
    clear()
    kind = kind == .digits ? .passcode : .digits
    message = nil
  }

  func cancel() { finish(.cancelled) }

  func useBiometric() { if keysEnabled { finish(.biometric) } }

  private func clear() {
    wipe(&buffer)
    count = 0
  }

  private func send() {
    // The buffer's contents move to the submit call, so this model keeps no copy of them.
    var entered = buffer
    buffer = []
    state = .unlocking
    Task { @MainActor in
      let result = await submit(entered)
      wipe(&entered)
      count = 0
      switch result {
      case .accepted:
        finish(.accepted)
      case let .rejected(text):
        state = .wrong
        message = text
        shakes += 1
        Haptics.error()
      case .lockedOut:
        refreshLockout()
        if state != .lockedOut { state = .idle }
        Haptics.error()
      }
    }
  }
}

struct PinPadView: View {
  @ObservedObject var model: PinPadModel
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @ScaledMetric(relativeTo: .title) private var keySize: CGFloat = 72
  private let ticker = Timer.publish(every: 1, on: .main, in: .common).autoconnect()

  var body: some View {
    VStack(spacing: Space.s6) {
      header
      if model.kind == .digits { dots } else { passcodeEntry }
      status
      if model.kind == .digits { keypad }
      Spacer(minLength: 0)
      if model.config.allowKindToggle {
        Button(model.kind == .digits ? Copy.usePasscode : Copy.usePin) { model.toggleKind() }
          .buttonStyle(GhostButtonStyle())
      }
    }
    .padding(Space.gutter)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(Palette.canvas.ignoresSafeArea())
    .onReceive(ticker) { _ in if model.state == .lockedOut { model.refreshLockout() } }
    .overlay(alignment: .topLeading) {
      if model.config.cancellable {
        Button(Copy.cancel) { model.cancel() }.buttonStyle(GhostButtonStyle()).padding(Space.s2)
      }
    }
  }

  private var header: some View {
    VStack(spacing: Space.s2) {
      Text(model.texts.title).font(.title2.weight(.semibold)).foregroundColor(Palette.textPrimary)
        .accessibilityAddTraits(.isHeader)
      Text(model.texts.subtitle).font(.callout).foregroundColor(Palette.textSecondary)
    }
    .multilineTextAlignment(.center)
    .padding(.top, Space.s8)
  }

  private var dotColour: Color { model.state == .wrong ? Palette.danger : Palette.textPrimary }

  private var dots: some View {
    HStack(spacing: Space.s4) {
      ForEach(0..<PinRules.digitCount, id: \.self) { index in
        Circle()
          .fill(index < model.count ? dotColour : Palette.surface4)
          .frame(width: Space.s4, height: Space.s4)
      }
    }
    // Reduced motion drops the shake and keeps the red dots.
    .modifier(ShakeEffect(travel: reduceMotion ? 0 : 10, shakes: CGFloat(model.shakes)))
    .animation(reduceMotion ? nil : Motion.snappy, value: model.shakes)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("\(model.count) of \(PinRules.digitCount) digits entered")
  }

  private var passcodeEntry: some View {
    PasscodeField(
      placeholder: model.texts.title, onSubmit: { model.submitPasscode($0) }, onChange: { _ in }
    )
    .frame(minHeight: Size.buttonMd)
    .padding(.horizontal, Space.s4)
    .background(Palette.surface1)
    .clipShape(RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
    .disabled(!model.keysEnabled)
  }

  @ViewBuilder private var status: some View {
    switch model.state {
    case .unlocking:
      Text(model.config.busyText).font(.callout).foregroundColor(Palette.textSecondary)
    case .lockedOut:
      VStack(spacing: Space.s1) {
        Text(Copy.lockedOutTitle).font(.headline).foregroundColor(Palette.danger)
        Text(Copy.lockedOutBody(AttemptSchedule.countdown(model.remainingMillis)))
          .font(.callout).foregroundColor(Palette.textSecondary)
      }
      .multilineTextAlignment(.center)
      .accessibilityElement(children: .combine)
    default:
      // Colour is never the only signal: the wrong state also carries its sentence.
      Text(model.message ?? " ").font(.callout).foregroundColor(Palette.danger)
        .multilineTextAlignment(.center).frame(minHeight: Space.s6)
    }
  }

  private var keypad: some View {
    VStack(spacing: Space.s3) {
      ForEach(0..<3, id: \.self) { row in
        HStack(spacing: Space.s6) {
          ForEach(1...3, id: \.self) { column in digitKey(UInt8(row * 3 + column)) }
        }
      }
      HStack(spacing: Space.s6) {
        biometricKey
        digitKey(0)
        Button { model.delete() } label: {
          Image(systemName: "delete.left").font(.title2).frame(width: keySize, height: keySize)
        }
        .foregroundColor(Palette.textPrimary)
        .accessibilityLabel("Delete")
      }
    }
    .opacity(model.keysEnabled ? 1 : Size.disabledOpacity)
    .disabled(!model.keysEnabled)
  }

  private func digitKey(_ digit: UInt8) -> some View {
    Button { model.press(UInt8(ascii: "0") + digit) } label: {
      Text("\(digit)").font(.title.weight(.medium)).foregroundColor(Palette.textPrimary)
        .frame(width: keySize, height: keySize)
        .background(Palette.surface2).clipShape(Circle())
    }
    .accessibilityLabel("\(digit)")
  }

  @ViewBuilder private var biometricKey: some View {
    if let label = model.config.biometricLabel {
      Button { model.useBiometric() } label: {
        Image(systemName: "faceid").font(.title2).frame(width: keySize, height: keySize)
      }
      .foregroundColor(Palette.textPrimary)
      .accessibilityLabel(label)
    } else {
      Color.clear.frame(width: keySize, height: keySize)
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
