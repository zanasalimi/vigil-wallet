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

/// The two looks of the hold control: white for a clear request, red for one that needs a second thought.
enum HoldKind {
  case primary, danger

  fileprivate var fill: Color { self == .primary ? Palette.actionPrimary : Palette.destructive }
  fileprivate var ink: Color { self == .primary ? Palette.onPrimary : Palette.onDestructive }

  // The bar that runs across the pill is a shade of black over the button's own colour, as in the kit.
  fileprivate var shade: Color {
    self == .primary ? Color(hex: 0x0000_001A, alpha: true) : Color(hex: 0x0000_002E, alpha: true)
  }
}

/// A hold to confirm. Progress is driven from frame times, not from a timer that could be
/// throttled, and a reduced-motion setting skips the drain animation. The ring and the bar fill
/// linearly because they are a timer; a release springs them back.
final class HoldModel: ObservableObject {
  @Published private(set) var progress: Double = 0
  @Published private(set) var pressed = false
  @Published private(set) var done = false
  @Published private(set) var label: String
  /// Which way the words travel when the label changes: 1 forward, -1 back.
  @Published private(set) var direction = 1

  private let idleLabel: String
  private let busyLabel: String
  private let gesture: HoldGesture
  private var link: CADisplayLink?
  private var onComplete: (() -> Void)?
  // A finger that stays down after the hold completed must not start another one.
  private var consumed = false
  private var quartersFelt = 0

  private static let quarters = 4

  init(durationMillis: Int64 = HoldGesture.holdMillis, label: String, busyLabel: String) {
    gesture = HoldGesture(durationMillis: durationMillis)
    idleLabel = label
    self.label = label
    self.busyLabel = busyLabel
  }

  private func nowMillis() -> Int64 { Int64(CACurrentMediaTime() * 1000) }

  func begin(onComplete: @escaping () -> Void) {
    guard !gesture.holding, !consumed, !done else { return }
    self.onComplete = onComplete
    gesture.press(nowMillis())
    quartersFelt = 0
    pressed = true
    morph(to: busyLabel, direction: 1)
    Haptics.key()
    let link = CADisplayLink(target: self, selector: #selector(tick))
    link.add(to: .main, forMode: .common)
    self.link = link
  }

  @objc private func tick() {
    let now = nowMillis()
    progress = Double(gesture.progress(now))
    // The kit ticks softly at each quarter on the way to the end.
    let reached = min(Int(progress * Double(Self.quarters)), Self.quarters - 1)
    while quartersFelt < reached {
      quartersFelt += 1
      Haptics.soft()
    }
    if gesture.completed(now) { finish() }
  }

  private func finish() {
    stopLink()
    consumed = true
    progress = 1
    done = true
    morph(to: idleLabel, direction: 1)
    Haptics.success()
    onComplete?()
  }

  func end(reduceMotion: Bool) {
    consumed = false
    pressed = false
    guard gesture.holding else { return }
    gesture.release()
    stopLink()
    morph(to: idleLabel, direction: -1)
    if reduceMotion {
      progress = 0
    } else {
      withAnimation(Motion.smooth) { progress = 0 }
    }
  }

  // The direction is set a beat before the words, so the old ones leave the way the new ones arrive.
  private func morph(to next: String, direction: Int) {
    guard next != label else { return }
    self.direction = direction
    DispatchQueue.main.async { [weak self] in self?.label = next }
  }

  private func stopLink() {
    link?.invalidate()
    link = nil
  }

  deinit { link?.invalidate() }
}

/// A label that changes words without jumping: the old words lift out and fade while the new ones
/// rise in from below on the smooth spring. Going back runs the other way. Under reduced motion it
/// simply swaps.
struct MorphLabel: View {
  let text: String
  let direction: Int
  let color: Color
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  private static let travel: CGFloat = 11

  private var swap: AnyTransition {
    let way = CGFloat(direction) * Self.travel
    return .asymmetric(
      insertion: .offset(y: way).combined(with: .opacity), removal: .offset(y: -way).combined(with: .opacity))
  }

  var body: some View {
    ZStack {
      Text(text).kit(KitType.pillLarge).foregroundColor(color).id(text).transition(reduceMotion ? .identity : swap)
    }
    .motion(Motion.smooth, value: text)
  }
}

private struct Particle {
  var x: CGFloat
  var y: CGFloat
  var vx: CGFloat
  var vy: CGFloat
  let radius: CGFloat
  let white: Bool
  var life: CGFloat = 1
}

/// The particles of one burst and how they move. The kit steps them once per frame at 60 fps, so
/// each step is scaled by the time since the last frame.
private final class BurstField {
  private(set) var particles: [Particle] = []
  private var last: TimeInterval?

  private static let count = 22
  private static let spreadAngle = 2.2
  private static let speedMin = 2.5
  private static let speedRange = 5.0
  private static let radiusMin: CGFloat = 1.4
  private static let radiusRange: CGFloat = 1.8
  private static let gravity: CGFloat = 0.28
  private static let drag: CGFloat = 0.96
  private static let fade: CGFloat = 0.022
  private static let framesPerSecond = 60.0
  private static let longestFrame = 1.0 / 30

  func fire(from centre: CGPoint, spread: CGFloat) {
    last = nil
    particles = (0..<Self.count).map { index in
      let angle = -Double.pi / 2 + (Double.random(in: 0..<1) - 0.5) * Self.spreadAngle
      let speed = Self.speedMin + Double.random(in: 0..<1) * Self.speedRange
      return Particle(
        x: centre.x + CGFloat.random(in: -0.25..<0.25) * spread, y: centre.y, vx: CGFloat(cos(angle) * speed),
        vy: CGFloat(sin(angle) * speed), radius: Self.radiusMin + CGFloat.random(in: 0..<1) * Self.radiusRange,
        white: index % 2 == 0)
    }
  }

  /// Returns true while any particle is still visible.
  func step(now: TimeInterval) -> Bool {
    let seconds = last.map { min(now - $0, Self.longestFrame) } ?? 1 / Self.framesPerSecond
    last = now
    let k = CGFloat(seconds * Self.framesPerSecond)
    let drag = pow(Self.drag, k)
    for index in particles.indices {
      particles[index].vy += Self.gravity * k
      particles[index].vx *= drag
      particles[index].vy *= drag
      particles[index].x += particles[index].vx * k
      particles[index].y += particles[index].vy * k
      particles[index].life -= Self.fade * k
    }
    return particles.contains { $0.life > 0 }
  }
}

/// The kit's small particle burst on a real success: dots thrown up from the control that fall back
/// under gravity and fade. Drawn on a canvas larger than the control so they can leave its bounds.
struct BurstView: View {
  let fire: Bool
  let spread: CGFloat

  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var field = BurstField()
  @State private var active = false

  static let side: CGFloat = 480

  var body: some View {
    TimelineView(.animation(minimumInterval: nil, paused: !active)) { timeline in
      Canvas { context, _ in
        let alive = field.step(now: timeline.date.timeIntervalSinceReferenceDate)
        for particle in field.particles where particle.life > 0 {
          let rect = CGRect(
            x: particle.x - particle.radius, y: particle.y - particle.radius, width: particle.radius * 2,
            height: particle.radius * 2)
          let colour = particle.white ? Palette.textPrimary : Palette.safe
          context.fill(Path(ellipseIn: rect), with: .color(colour.opacity(Double(particle.life))))
        }
        if !alive && active { DispatchQueue.main.async { active = false } }
      }
    }
    .frame(width: Self.side, height: Self.side)
    .onChange(of: fire) { on in
      guard on, !reduceMotion else { return }
      field.fire(from: CGPoint(x: Self.side / 2, y: Self.side / 2), spread: spread)
      active = true
    }
    .allowsHitTesting(false)
    .accessibilityHidden(true)
  }
}

struct HoldButton: View {
  let title: String
  let kind: HoldKind
  let enabled: Bool
  let onAssistiveSign: () -> Void
  let onComplete: () -> Void
  @StateObject private var model: HoldModel
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var pop: CGFloat = 1

  private static let ring = 9
  private static let ringSize: CGFloat = 24
  private static let ringFloor: Float = 0.18
  private static let popFrom: CGFloat = 0.97

  init(
    title: String, durationMillis: Int64 = HoldGesture.holdMillis, kind: HoldKind = .primary, enabled: Bool = true,
    onAssistiveSign: @escaping () -> Void, onComplete: @escaping () -> Void
  ) {
    self.title = title
    self.kind = kind
    self.enabled = enabled
    self.onAssistiveSign = onAssistiveSign
    self.onComplete = onComplete
    _model = StateObject(
      wrappedValue: HoldModel(durationMillis: durationMillis, label: title, busyLabel: Copy.keepHolding))
  }

  private var scale: CGFloat {
    if model.done { return pop }
    return model.pressed ? Press.scaleMax : 1
  }

  var body: some View {
    HStack(spacing: Space.s2) {
      DotsView(
        count: Self.ring, color: kind.ink, floor: Self.ringFloor, pattern: model.done ? .check : .ring,
        progress: Float(model.progress)
      )
      .frame(width: Self.ringSize, height: Self.ringSize)
      MorphLabel(text: model.label, direction: model.direction, color: kind.ink)
    }
    .padding(.vertical, Space.s3)
    .motion(Motion.smooth, value: model.label)
    .frame(maxWidth: .infinity, minHeight: Size.buttonLg)
    .background(alignment: .leading) {
      GeometryReader { proxy in kind.shade.frame(width: proxy.size.width * model.progress) }
    }
    .background(kind.fill)
    .clipShape(Capsule())
    .overlay {
      GeometryReader { proxy in
        BurstView(fire: model.done, spread: proxy.size.width)
          .position(x: proxy.size.width / 2, y: proxy.size.height / 2)
      }
    }
    .scaleEffect(scale)
    .motion(model.pressed ? Motion.snappy : Motion.bouncy, value: model.pressed)
    .contentShape(Rectangle())
    .opacity(enabled ? 1 : Size.disabledOpacity)
    .disabled(!enabled)
    .gesture(
      DragGesture(minimumDistance: 0)
        .onChanged { _ in if enabled { model.begin(onComplete: onComplete) } }
        .onEnded { _ in model.end(reduceMotion: reduceMotion) }
    )
    .onChange(of: model.done) { done in
      guard done, !reduceMotion else { return }
      pop = Self.popFrom
      DispatchQueue.main.async { withAnimation(Motion.bouncy) { pop = 1 } }
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(title)
    .accessibilityAddTraits(.isButton)
    // VoiceOver, Switch Control and Voice Control cannot hold. The sheet swaps this control for two
    // taps when they run, and until it has, both the action and a plain activation arm the same path.
    .accessibilityHint("Press and hold until the ring fills")
    .accessibilityAction(named: Copy.sign) { if enabled { onAssistiveSign() } }
    .accessibilityAction { if enabled { onAssistiveSign() } }
  }
}
