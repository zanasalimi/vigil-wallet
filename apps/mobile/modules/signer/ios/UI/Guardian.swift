import SwiftUI
import UIKit

/// The guardian's expressions, as the kit's numbers: half-width, half-height, smile, worry and gap.
enum GuardianMood {
  case idle, happy, scan, warn, alarm, sleep, ok

  /// The mood a screen names by key; anything unknown is the calm default.
  init(key: String) {
    switch key {
    case "happy": self = .happy
    case "scan": self = .scan
    case "warn": self = .warn
    case "alarm": self = .alarm
    case "sleep": self = .sleep
    case "ok": self = .ok
    default: self = .idle
    }
  }

  fileprivate var halfWidth: Float {
    switch self {
    case .idle: return 1.12
    case .happy, .ok: return 1.3
    case .scan: return 1.0
    case .warn: return 1.15
    case .alarm: return 1.5
    case .sleep: return 1.3
    }
  }

  fileprivate var halfHeight: Float {
    switch self {
    case .idle: return 2.0
    case .happy, .ok: return 1.75
    case .scan: return 1.6
    case .warn: return 1.8
    case .alarm: return 2.3
    case .sleep: return 0.2
    }
  }

  fileprivate var smile: Float { self == .happy || self == .ok ? 1 : 0 }
  fileprivate var tilt: Float { self == .warn ? 0.55 : 0 }

  fileprivate var gap: Float {
    switch self {
    case .idle: return 4.3
    case .happy, .ok, .sleep: return 4.5
    case .scan: return 4.1
    case .warn: return 4.4
    case .alarm: return 4.9
    }
  }

  fileprivate var colour: UIColor {
    switch self {
    case .warn: return UIColor(Palette.warning)
    case .alarm: return UIColor(Palette.danger)
    case .sleep: return UIColor(Palette.asleep)
    case .ok: return UIColor(Palette.safe)
    default: return UIColor(Palette.textPrimary)
    }
  }
}

/// The motion tokens' numbers, for the values here that are stepped by hand instead of by the
/// system, because each part of an expression rides its own spring.
private struct SpringSpec {
  let stiffness: Float
  let damping: Float

  static let bouncy = SpringSpec(stiffness: 420, damping: 20)
  static let jelly = SpringSpec(stiffness: 300, damping: 15)
  static let blink = SpringSpec(stiffness: 1_100, damping: 42)
  static let shake = SpringSpec(stiffness: 700, damping: 7)
  static let smooth = SpringSpec(stiffness: 320, damping: 32)
}

/// One value on a spring. It keeps its velocity when it is retargeted, so a mood that changes
/// halfway carries on from where it is, the way the kit's springs do.
private final class SpringValue {
  private(set) var value: Float
  private var velocity: Float = 0
  private var target: Float
  private let spec: SpringSpec

  init(_ initial: Float, _ spec: SpringSpec) {
    value = initial
    target = initial
    self.spec = spec
  }

  var moving: Bool { value != target || velocity != 0 }

  func to(_ next: Float) { target = next }

  func set(_ next: Float) {
    value = next
    target = next
    velocity = 0
  }

  func settle() { set(target) }

  func step(_ seconds: Float) {
    guard moving else { return }
    let next = SpringStep.advance(
      position: value, velocity: velocity, target: target, stiffness: spec.stiffness, damping: spec.damping, mass: 1,
      seconds: seconds)
    value = next.position
    velocity = next.velocity
    if SpringStep.atRest(position: value, velocity: velocity, target: target, epsilon: 0.002) { settle() }
  }
}

/// Every part of an expression on its own spring: the shape on bouncy, the gaze on jelly, the
/// lids on the blink spring, an alarm ringing on the shake spring and the colour on smooth.
private final class GuardianEyes {
  private(set) var mood: GuardianMood
  private let halfWidth: SpringValue
  private let halfHeight: SpringValue
  private let smile: SpringValue
  private let tilt: SpringValue
  private let gap: SpringValue
  private let lookX = SpringValue(0, .jelly)
  private let lookY = SpringValue(0, .jelly)
  private var driftBackAt: TimeInterval?
  private let lid = SpringValue(0, .blink)
  private let alarm = SpringValue(0, .shake)
  private let tint = SpringValue(1, .smooth)
  private var fromColour: UIColor
  private var toColour: UIColor
  private var hopUntil: TimeInterval?
  private var lastFrame: TimeInterval?
  private(set) var clock: Float = 0

  /// The farthest the eyes travel from the middle, in units: a little over one sideways, half down.
  private static let reachX: Float = 1.1
  private static let reachY: Float = 0.6
  private static let hop: Float = -0.35
  private static let hopSeconds: TimeInterval = 0.38
  private static let longestFrame: Float = 1 / 30
  private static let firstFrame: Float = 1 / 60

  init(_ mood: GuardianMood) {
    self.mood = mood
    halfWidth = SpringValue(mood.halfWidth, .bouncy)
    halfHeight = SpringValue(mood.halfHeight, .bouncy)
    smile = SpringValue(mood.smile, .bouncy)
    tilt = SpringValue(mood.tilt, .bouncy)
    gap = SpringValue(mood.gap, .bouncy)
    fromColour = mood.colour
    toColour = mood.colour
  }

  private var springs: [SpringValue] { [halfWidth, halfHeight, smile, tilt, gap, lookX, lookY, lid, alarm, tint] }

  /// Idle and sleep breathe and scan looks around, so those keep drawing; every other mood stops at rest.
  /// A look waiting to drift back needs the clock too, or it would hold until the next frame.
  var needsFrames: Bool {
    mood == .idle || mood == .sleep || mood == .scan || hopUntil != nil || driftBackAt != nil
      || springs.contains { $0.moving }
  }

  /// Turns an idle face towards a direction, from -1 to 1 each way. It drifts back to the middle
  /// a moment after the last call. Any other mood owns where the eyes are.
  func look(across: Float, down: Float, now: TimeInterval, reduced: Bool) {
    guard mood == .idle else { return }
    aim(across: across, down: down, reduced: reduced)
    driftBackAt = now + Gaze.driftBackSeconds
  }

  private func aim(across: Float, down: Float, reduced: Bool) {
    lookX.to(min(max(across, -1), 1) * Self.reachX)
    lookY.to(min(max(down, -1), 1) * Self.reachY)
    // With reduced motion the eyes jump to the new direction instead of travelling there.
    if reduced {
      lookX.settle()
      lookY.settle()
    }
  }

  func setMood(_ next: GuardianMood, now: TimeInterval, reduced: Bool) {
    guard next != mood else { return }
    mood = next
    halfWidth.to(next.halfWidth)
    halfHeight.to(next.halfHeight)
    smile.to(next.smile)
    tilt.to(next.tilt)
    gap.to(next.gap)
    fromColour = currentColour()
    toColour = next.colour
    tint.set(0)
    tint.to(1)
    lookX.to(0)
    lookY.to(0)
    driftBackAt = nil
    if next == .alarm {
      alarm.set(1)
      alarm.to(0)
    }
    // A happy face hops: the eyes rise a little and drop back.
    if (next == .happy || next == .ok) && !reduced {
      lookY.to(Self.hop)
      hopUntil = now + Self.hopSeconds
    }
    if reduced { springs.forEach { $0.settle() } }
  }

  /// A real blink is about 150 ms: shut fast and reopen at once.
  func shutLids() { lid.to(1) }
  func openLids() { lid.to(0) }

  func advance(now: TimeInterval, reduced: Bool) {
    let seconds = lastFrame.map { min(Float(now - $0), Self.longestFrame) } ?? Self.firstFrame
    lastFrame = now
    clock = Float(now.truncatingRemainder(dividingBy: 3_600))
    if let until = hopUntil, now >= until {
      lookY.to(0)
      hopUntil = nil
    }
    if let at = driftBackAt, now >= at {
      aim(across: 0, down: 0, reduced: reduced)
      driftBackAt = nil
    }
    springs.forEach { $0.step(seconds) }
  }

  private func currentColour() -> UIColor {
    let t = CGFloat(min(max(tint.value, 0), 1))
    let a = Self.components(fromColour)
    let b = Self.components(toColour)
    return UIColor(red: a.red + (b.red - a.red) * t, green: a.green + (b.green - a.green) * t, blue: a.blue + (b.blue - a.blue) * t, alpha: 1)
  }

  private static func components(_ colour: UIColor) -> (red: CGFloat, green: CGFloat, blue: CGFloat) {
    var red: CGFloat = 0
    var green: CGFloat = 0
    var blue: CGFloat = 0
    var alpha: CGFloat = 0
    colour.getRed(&red, green: &green, blue: &blue, alpha: &alpha)
    return (red, green, blue)
  }

  func draw(_ context: inout GraphicsContext, size: CGSize, reduced: Bool) {
    let unit = CGFloat(min(Float(size.height) / Units.high, Float(size.width) / Units.wide))
    let t: Float = reduced ? 0 : clock
    let sideways: Float = mood == .scan && !reduced ? sin(t * Units.scanSpeed) * Units.scanReach : lookX.value
    let shake = alarm.value * sin(t * Units.alarmSpeed) * Units.alarmReach
    let shut = min(max(lid.value, 0), 1)
    let breathe: Float = (mood == .idle || mood == .sleep) && !reduced ? 1 + Units.breath * sin(t * Units.breathSpeed) : 1
    let rx = CGFloat(halfWidth.value * (1 + Units.lidWiden * shut)) * unit
    let ry = CGFloat(max(Units.minHalfHeight, halfHeight.value * (1 - Units.lidSquash * shut) * breathe)) * unit
    let smiling = min(max(smile.value, 0), Units.smileMax)
    let worry = max(0, tilt.value)
    let colour = Color(uiColor: currentColour())
    context.drawLayer { layer in
      for side in [-1, 1] as [Float] {
        let cx = size.width / 2 + CGFloat(side * gap.value / 2 + sideways + shake) * unit
        let cy = size.height / 2 + CGFloat(lookY.value) * unit
        let eye = CGRect(x: cx - rx, y: cy - ry, width: rx * 2, height: ry * 2)
        layer.blendMode = .normal
        layer.fill(Path(roundedRect: eye, cornerRadius: min(rx, ry)), with: .color(colour))
        // Carving erases from the eye only: the layer is composited as one piece afterwards.
        layer.blendMode = .destinationOut
        if smiling > Units.small {
          // The happy arch: an ellipse rises from below and eats the bottom of the eye.
          let ery = ry * Units.archHeight
          let erx = rx * Units.archWidth
          let below = ry + ery + Units.archClear
          let ecy = below + (ry * Units.archTop - below) * CGFloat(smiling)
          layer.fill(Path(ellipseIn: CGRect(x: cx - erx, y: cy + ecy - ery, width: erx * 2, height: ery * 2)), with: .color(.black))
        }
        if worry > Units.small {
          // Worry slices the top, lower on the outer side.
          let y0 = -ry + CGFloat(worry) * ry * Units.worryDepth
          let slant = CGFloat(worry) * rx * Units.worrySlant
          let sign = CGFloat(side)
          var slice = Path()
          slice.move(to: CGPoint(x: cx - rx - Units.archClear, y: cy - ry - Units.archClear))
          slice.addLine(to: CGPoint(x: cx + rx + Units.archClear, y: cy - ry - Units.archClear))
          slice.addLine(to: CGPoint(x: cx + rx + Units.archClear, y: cy + y0 + sign * slant))
          slice.addLine(to: CGPoint(x: cx - rx - Units.archClear, y: cy + y0 - sign * slant))
          slice.closeSubpath()
          layer.fill(slice, with: .color(.black))
        }
      }
    }
  }

  private enum Units {
    static let high: Float = 7
    static let wide: Float = 13
    static let scanSpeed: Float = 2.4
    static let scanReach: Float = 1.2
    static let alarmSpeed: Float = 55
    static let alarmReach: Float = 0.5
    static let breath: Float = 0.03
    static let breathSpeed: Float = 1.7
    static let lidWiden: Float = 0.14
    static let lidSquash: Float = 0.9
    static let minHalfHeight: Float = 0.16
    static let smileMax: Float = 1.2
    static let small: Float = 0.01
    static let archHeight: CGFloat = 0.85
    static let archWidth: CGFloat = 1.25
    static let archTop: CGFloat = 0.7
    static let archClear: CGFloat = 3
    static let worryDepth: CGFloat = 0.55
    static let worrySlant: CGFloat = 0.95
  }
}

/// Carries a direction from the password field to the eyes. The eyes pick it up on their next
/// frame; nothing about it is ever sent to JavaScript.
@MainActor
final class GazeFeed: GazeSink {
  private var waiting: (across: Float, down: Float)?
  /// Set by the eyes, to wake their clock when a direction arrives while they are at rest.
  var wake: () -> Void = {}

  func look(across: Float, down: Float) {
    waiting = (across, down)
    wake()
  }

  func take() -> (across: Float, down: Float)? {
    defer { waiting = nil }
    return waiting
  }
}

/// The guardian's two pill eyes. One unit is a seventh of the height. Decorative: the screen's
/// text always says what the eyes show. With a `feed` an idle face also turns towards what the
/// feed hands it.
struct GuardianView: View {
  var mood: GuardianMood = .idle
  let width: CGFloat
  let height: CGFloat
  var feed: GazeFeed?

  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var eyes: GuardianEyes
  @State private var running = true

  private static let blinkEvery: Double = 2.4
  private static let blinkSpread: Double = 3.4
  private static let lidShutSeconds: Double = 0.09
  private static let doubleBlink: Float = 0.22
  private static let doubleBlinkGap: Double = 0.24

  init(mood: GuardianMood = .idle, width: CGFloat, height: CGFloat, feed: GazeFeed? = nil) {
    self.mood = mood
    self.width = width
    self.height = height
    self.feed = feed
    _eyes = State(initialValue: GuardianEyes(mood))
  }

  var body: some View {
    TimelineView(.animation(minimumInterval: nil, paused: reduceMotion || !running)) { timeline in
      Canvas { context, size in
        let now = timeline.date.timeIntervalSinceReferenceDate
        eyes.setMood(mood, now: now, reduced: reduceMotion)
        if let look = feed?.take() { eyes.look(across: look.across, down: look.down, now: now, reduced: reduceMotion) }
        eyes.advance(now: now, reduced: reduceMotion)
        eyes.draw(&context, size: size, reduced: reduceMotion)
        if !eyes.needsFrames && !reduceMotion {
          // State cannot change while drawing, so the pause is requested right after.
          DispatchQueue.main.async { running = false }
        }
      }
    }
    .frame(width: width, height: height)
    .onChange(of: mood) { _ in running = true }
    .onAppear { feed?.wake = { running = true } }
    .task { await blinkForever() }
    .accessibilityHidden(true)
  }

  private func blinkForever() async {
    guard !reduceMotion else { return }
    while !Task.isCancelled {
      let wait = Self.blinkEvery + Double.random(in: 0..<Self.blinkSpread)
      try? await Task.sleep(nanoseconds: UInt64(wait * 1_000_000_000))
      await blinkOnce()
      if Float.random(in: 0..<1) < Self.doubleBlink {
        try? await Task.sleep(nanoseconds: UInt64(Self.doubleBlinkGap * 1_000_000_000))
        await blinkOnce()
      }
    }
  }

  private func blinkOnce() async {
    // A sleeping face keeps its lids down.
    guard eyes.mood != .sleep else { return }
    eyes.shutLids()
    running = true
    try? await Task.sleep(nanoseconds: UInt64(Self.lidShutSeconds * 1_000_000_000))
    eyes.openLids()
    running = true
  }
}

/// Joins the lock screen's password field to the eyes beside it.
@MainActor
let unlockGaze = GazeLink()
