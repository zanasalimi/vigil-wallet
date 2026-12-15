import SwiftUI
import UIKit

struct FilledButtonStyle: ButtonStyle {
  enum Kind { case primary, confirm, secondary, destructive }
  let kind: Kind

  func makeBody(configuration: Configuration) -> some View {
    let colours = palette
    configuration.label
      .font(.body.weight(.semibold))
      .foregroundColor(colours.foreground)
      .frame(maxWidth: .infinity, minHeight: Size.buttonMd)
      .background(colours.background.opacity(configuration.isPressed ? 0.8 : 1))
      .clipShape(RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
      .scaleEffect(configuration.isPressed ? Press.scaleMax : 1)
  }

  private var palette: (background: Color, foreground: Color) {
    switch kind {
    case .primary: return (Palette.actionPrimary, Palette.onPrimary)
    case .confirm: return (Palette.confirm, Palette.onConfirm)
    case .secondary: return (Palette.actionSecondary, Palette.onSecondary)
    // Black on the danger red is 6.4:1; white on it is only 3.3:1.
    case .destructive: return (Palette.danger, Palette.textInverse)
    }
  }
}

struct GhostButtonStyle: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(.body.weight(.medium))
      .foregroundColor(Palette.textSecondary.opacity(configuration.isPressed ? 0.6 : 1))
      .frame(minWidth: Size.touchMin, minHeight: Size.touchMin)
  }
}

/// A button whose action fires when the finger has stayed down for the full hold. Releasing
/// early drains the ring. Progress is driven from frame times, not from a timer that could be
/// throttled, and a reduced-motion setting skips the drain animation.
final class HoldModel: ObservableObject {
  @Published private(set) var progress: Double = 0
  private let gesture: HoldGesture
  private var link: CADisplayLink?
  private var onComplete: (() -> Void)?
  // A finger that stays down after the hold completed must not start another one.
  private var consumed = false

  init(durationMillis: Int64 = HoldGesture.holdMillis) {
    gesture = HoldGesture(durationMillis: durationMillis)
  }

  private func nowMillis() -> Int64 { Int64(CACurrentMediaTime() * 1000) }

  func begin(onComplete: @escaping () -> Void) {
    guard !gesture.holding, !consumed else { return }
    self.onComplete = onComplete
    gesture.press(nowMillis())
    let link = CADisplayLink(target: self, selector: #selector(tick))
    link.add(to: .main, forMode: .common)
    self.link = link
  }

  @objc private func tick() {
    let now = nowMillis()
    progress = Double(gesture.progress(now))
    if gesture.completed(now) {
      stopLink()
      consumed = true
      progress = 1
      Haptics.holdComplete()
      onComplete?()
      progress = 0
    }
  }

  func end(reduceMotion: Bool) {
    consumed = false
    guard gesture.holding else { return }
    gesture.release()
    stopLink()
    if reduceMotion {
      progress = 0
    } else {
      withAnimation(Motion.smooth) { progress = 0 }
    }
  }

  private func stopLink() {
    link?.invalidate()
    link = nil
  }

  deinit { link?.invalidate() }
}

struct HoldButton: View {
  let title: String
  let onAssistiveSign: () -> Void
  let onComplete: () -> Void
  @StateObject private var model: HoldModel
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  init(
    title: String, durationMillis: Int64 = HoldGesture.holdMillis, onAssistiveSign: @escaping () -> Void,
    onComplete: @escaping () -> Void
  ) {
    self.title = title
    self.onAssistiveSign = onAssistiveSign
    self.onComplete = onComplete
    _model = StateObject(wrappedValue: HoldModel(durationMillis: durationMillis))
  }

  var body: some View {
    ZStack(alignment: .leading) {
      GeometryReader { proxy in
        Palette.warning.opacity(0.35).frame(width: proxy.size.width * model.progress)
      }
      Text(title).font(.body.weight(.semibold)).frame(maxWidth: .infinity)
    }
    .foregroundColor(Palette.textPrimary)
    .frame(maxWidth: .infinity, minHeight: Size.buttonLg)
    .background(Palette.surface2)
    .clipShape(RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
    .contentShape(Rectangle())
    .gesture(
      DragGesture(minimumDistance: 0)
        .onChanged { _ in model.begin(onComplete: onComplete) }
        .onEnded { _ in model.end(reduceMotion: reduceMotion) }
    )
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(title)
    .accessibilityAddTraits(.isButton)
    // VoiceOver, Switch Control and Voice Control cannot hold. The sheet swaps this control for two
    // taps when they run, and until it has, both the action and a plain activation arm the same path.
    .accessibilityHint("Press and hold until the ring fills")
    .accessibilityAction(named: Copy.sign) { onAssistiveSign() }
    .accessibilityAction { onAssistiveSign() }
  }
}
