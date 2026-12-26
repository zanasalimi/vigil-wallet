import SwiftUI

/// What a dot matrix shows. The moving ones animate on their own; the rest are still marks.
enum DotPattern {
  case scan, pulse, spin, ring, check, bang, cross, off

  var moves: Bool { self == .scan || self == .pulse || self == .spin }
}

/// The kit's dot matrix maths: an n by n grid clipped to a circle, each dot as bright as the
/// pattern says at that spot. Coordinates run from -1 to 1. Kept apart from the view so the
/// marks can be tested.
enum DotField {
  static let tau = Float.pi * 2

  static func brightness(_ pattern: DotPattern, x: Float, y: Float, seconds: Float, progress: Float) -> Float {
    switch pattern {
    case .pulse:
      return 0.5 + 0.5 * sin(seconds * 4 - hypot(x, y) * 6)
    case .scan:
      let d = y - sin(seconds * 3.2) * 1.15
      return exp(-d * d * 12)
    case .spin:
      let r = hypot(x, y)
      if r < 0.45 || r > 1.05 { return 0 }
      var d = (seconds * 7 - atan2(y, x)).truncatingRemainder(dividingBy: tau)
      if d < 0 { d += tau }
      return d < 2.4 ? 1 - d / 2.4 : 0
    case .ring:
      let r = hypot(x, y)
      if r < 0.58 { return 0 }
      let around = ((atan2(x, -y) / tau) + 1).truncatingRemainder(dividingBy: 1)
      return around <= progress ? 1 : 0
    case .check:
      let near = min(segment(x, y, -0.62, 0.02, -0.16, 0.46), segment(x, y, -0.16, 0.46, 0.62, -0.48))
      return near < 0.21 ? 1 : 0
    case .cross:
      let near = min(segment(x, y, -0.55, -0.55, 0.55, 0.55), segment(x, y, -0.55, 0.55, 0.55, -0.55))
      return near < 0.21 ? 1 : 0
    case .bang:
      return segment(x, y, 0, -0.7, 0, 0.2) < 0.2 || hypot(x, y - 0.62) < 0.2 ? 1 : 0
    case .off:
      return 0
    }
  }

  /// Distance from a point to the segment between two others.
  private static func segment(_ px: Float, _ py: Float, _ ax: Float, _ ay: Float, _ bx: Float, _ by: Float) -> Float {
    let dx = bx - ax
    let dy = by - ay
    let t = min(max(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy), 0), 1)
    return hypot(px - ax - t * dx, py - ay - t * dy)
  }
}

/// The dots of one matrix and what each last showed, so a change of pattern can ripple from the
/// old marks to the new ones instead of cutting.
private final class DotMorph {
  struct Dot {
    let x: Float
    let y: Float
    let radius: Float
    var from: Float = 0
    var shown: Float = 0
  }

  private(set) var dots: [Dot] = []
  private var count = 0
  private var pattern: DotPattern?
  private(set) var changedAt: TimeInterval?

  func sync(count: Int, pattern next: DotPattern, now: TimeInterval) {
    if count != self.count { build(count) }
    if let previous = pattern, previous != next {
      for index in dots.indices { dots[index].from = dots[index].shown }
      changedAt = now
    }
    pattern = next
  }

  func finishIfSettled(now: TimeInterval, settleSeconds: TimeInterval) {
    if let started = changedAt, now - started > settleSeconds { changedAt = nil }
  }

  func record(_ index: Int, shown: Float) { dots[index].shown = shown }

  private func build(_ n: Int) {
    count = n
    dots = []
    guard n > 1 else { return }
    for i in 0..<n {
      for j in 0..<n {
        let x = Float(i) / Float(n - 1) * 2 - 1
        let y = Float(j) / Float(n - 1) * 2 - 1
        if x * x + y * y <= DotsView.circle { dots.append(Dot(x: x, y: y, radius: hypot(x, y))) }
      }
    }
  }
}

/// A dot matrix that morphs between patterns the way the kit does: each dot eases from what it
/// showed to the new pattern over 280 ms, the outer dots a little later than the centre, so the
/// change ripples outwards. Decorative: the text next to it says the same thing.
struct DotsView: View {
  let count: Int
  let color: Color
  var floor: Float = 0.1
  var pattern: DotPattern = .off
  /// For the ring: how much of it is filled, 0 to 1.
  var progress: Float = 0

  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var morph = DotMorph()
  @State private var settled = true

  fileprivate static let circle: Float = 1.12
  private static let dotRadius: CGFloat = 0.34
  private static let minScale: CGFloat = 0.7
  private static let haloFrom: Float = 0.45
  private static let haloAlpha: Float = 0.16
  private static let haloScale: CGFloat = 2.1
  private static let haloMinSize: CGFloat = 40
  private static let rippleMillis: Float = 200
  private static let morphMillis: Float = 280
  private static let settleSeconds: TimeInterval = 0.9
  // The moving patterns repeat, so the clock is wrapped to keep the float maths precise.
  private static let clockWrap: TimeInterval = 3_600

  var body: some View {
    TimelineView(.animation(minimumInterval: nil, paused: reduceMotion || (!pattern.moves && settled))) { timeline in
      Canvas { context, size in draw(&context, size: size, now: timeline.date.timeIntervalSinceReferenceDate) }
    }
    .task(id: pattern) {
      settled = false
      try? await Task.sleep(nanoseconds: UInt64(Self.settleSeconds * 1_000_000_000))
      settled = true
    }
    .accessibilityHidden(true)
  }

  private func draw(_ context: inout GraphicsContext, size: CGSize, now: TimeInterval) {
    morph.sync(count: count, pattern: pattern, now: now)
    morph.finishIfSettled(now: now, settleSeconds: Self.settleSeconds)
    let side = min(size.width, size.height)
    let step = side / CGFloat(count)
    let radius = step * Self.dotRadius
    let origin = CGPoint(x: (size.width - side) / 2, y: (size.height - side) / 2)
    // A still frame under reduced motion: the moving patterns are drawn at rest.
    let seconds: Float = reduceMotion ? 0 : Float(now.truncatingRemainder(dividingBy: Self.clockWrap))
    let since: Float? = reduceMotion ? nil : morph.changedAt.map { Float((now - $0) * 1_000) }
    for (index, dot) in morph.dots.enumerated() {
      var value = min(max(DotField.brightness(pattern, x: dot.x, y: dot.y, seconds: seconds, progress: progress), 0), 1)
      if let since {
        let k = (since - dot.radius * Self.rippleMillis) / Self.morphMillis
        if k < 1 {
          let eased = k < 0 ? 0 : 1 - pow(1 - k, 3)
          value = dot.from + (value - dot.from) * eased
        }
      }
      morph.record(index, shown: value)
      let cx = origin.x + CGFloat((dot.x + 1) / 2) * (side - step) + step / 2
      let cy = origin.y + CGFloat((dot.y + 1) / 2) * (side - step) + step / 2
      // Large matrices get a faint halo around their bright dots, as the kit draws them.
      if value > Self.haloFrom && side > Self.haloMinSize {
        fill(&context, cx, cy, radius * Self.haloScale, opacity: Double(value * Self.haloAlpha))
      }
      let scale = Self.minScale + (1 - Self.minScale) * CGFloat(value)
      fill(&context, cx, cy, radius * scale, opacity: Double(floor + (1 - floor) * value))
    }
  }

  private func fill(_ context: inout GraphicsContext, _ cx: CGFloat, _ cy: CGFloat, _ radius: CGFloat, opacity: Double) {
    let rect = CGRect(x: cx - radius, y: cy - radius, width: radius * 2, height: radius * 2)
    context.fill(Path(ellipseIn: rect), with: .color(color.opacity(opacity)))
  }
}
