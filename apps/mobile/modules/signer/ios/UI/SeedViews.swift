import SwiftUI
import UIKit

enum SeedRevealOutcome { case done, dismissed, checkRequested }

/// Shows the recovery words as a numbered grid, only while the finger is held on the control. The
/// words are drawn from the shared list by index at the moment they are visible and are never
/// stored as text by this view. While hidden the grid holds placeholder dots under a blur, never
/// the words.
struct SeedRevealView: View {
  let indices: [Int]
  let lookup: WordLookup
  let doneTitle: String
  let offerCheck: Bool
  let expiresAfter: TimeInterval?
  let finish: (SeedRevealOutcome) -> Void

  @StateObject private var capture = CaptureMonitor()
  @State private var revealed = false
  @State private var pressing = false
  @State private var revealTask: Task<Void, Never>?
  @State private var screenReaderAcknowledged = false
  @State private var askScreenReader = false
  @Environment(\.scenePhase) private var scenePhase
  @Environment(\.dynamicTypeSize) private var typeSize
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  private static let placeholder = "••••••"
  private static let cellHeight: CGFloat = 44
  private static let indexWidth: CGFloat = 14
  private static let wordShrink: CGFloat = 0.65
  private static let blurRadius: CGFloat = 7
  private static let unblurSeconds = 0.5
  // A brushing touch shows nothing: the words come a beat after the finger lands.
  private static let revealDelayNanos: UInt64 = 120_000_000
  private static let latchLabel = "Keep words shown (debug build only)"

  private var visible: Bool { revealed && !capture.isCaptured }

  private var statusText: String {
    if capture.isCaptured { return Copy.recordingHidden }
    return visible ? Copy.revealedStatus : Copy.hiddenStatus
  }

  var body: some View {
    VStack(spacing: 0) {
      ScrollView { page }
      foot
    }
    .background(Palette.canvas.ignoresSafeArea())
    .onChange(of: scenePhase) { phase in if phase != .active { hide() } }
    .onChange(of: capture.isCaptured) { captured in if captured { hide() } }
    .onChange(of: capture.screenshotTaken) { taken in if taken { hide() } }
    .onChange(of: visible) { _ in Announce.say(statusText) }
    .alert(Copy.screenshotTitle, isPresented: $capture.screenshotTaken) {
      Button(Copy.gotIt, role: .cancel) {}
    } message: {
      Text(Copy.screenshotBody)
    }
    .alert(Copy.screenReaderTitle, isPresented: $askScreenReader) {
      Button(Copy.reveal) {
        screenReaderAcknowledged = true
        revealed = true
      }
      Button(Copy.cancel, role: .cancel) {}
    } message: {
      Text(Copy.screenReaderBody)
    }
    .task {
      guard let expiresAfter else { return }
      try? await Task.sleep(nanoseconds: UInt64(expiresAfter * 1_000_000_000))
      hide()
      finish(.dismissed)
    }
  }

  private var page: some View {
    VStack(alignment: .leading, spacing: 0) {
      Text(Copy.revealTitle(indices.count)).kit(KitType.title).foregroundColor(Palette.textPrimary)
        .accessibilityAddTraits(.isHeader)
      Text(Copy.revealBody).kit(KitType.bodyText).foregroundColor(Palette.textSecondary)
        .padding(.top, Space.s2).padding(.bottom, Space.s6)
      grid
        .blur(radius: visible ? 0 : Self.blurRadius)
        // The words clear over half a second, easing out; hiding them is instant, never animated.
        .animation(visible && !reduceMotion ? .easeOut(duration: Self.unblurSeconds) : nil, value: visible)
        .overlay {
          Badge(label: Copy.hiddenStatus, glyph: .eyeOff)
            .opacity(visible ? 0 : 1)
            .animation(visible && !reduceMotion ? Motion.smooth : nil, value: visible)
            .accessibilityHidden(true)
        }
      holdControl.padding(.top, Space.s3)
      Text(statusText).kit(KitType.sectionHeading).foregroundColor(Palette.textSecondary)
        .frame(maxWidth: .infinity).multilineTextAlignment(.center)
        .padding(.top, Space.s2)
      if SignerController.isDebugBuild {
        // A held touch ends before a flow could read the words, so these builds add a latch.
        Button(Self.latchLabel) { if revealed { hide() } else { revealed = true } }
          .buttonStyle(PillButtonStyle(kind: .ghost, size: .small))
          .accessibilityIdentifier("seed-reveal-latch")
          .padding(.top, Space.s2)
      }
    }
    .padding(.horizontal, Space.gutter).padding(.top, Space.s6).padding(.bottom, Space.s4)
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  private var foot: some View {
    VStack(spacing: Space.s1) {
      if offerCheck {
        // The kit goes from the words straight to the quick check; Done stays for later.
        Button(Copy.wroteDown) { finish(.checkRequested) }.buttonStyle(PillButtonStyle())
        Button(doneTitle) { finish(.done) }.buttonStyle(PillButtonStyle(kind: .ghost, size: .medium))
      } else {
        Button(doneTitle) { finish(.done) }.buttonStyle(PillButtonStyle())
      }
    }
    .padding(EdgeInsets(top: Space.s2, leading: Space.gutter, bottom: Space.s4, trailing: Space.gutter))
  }

  // Three columns as the kit has them; fewer when the text is large.
  private var columns: [GridItem] {
    let count: Int
    if typeSize >= .accessibility1 {
      count = 1
    } else if typeSize >= .xxLarge {
      count = 2
    } else {
      count = 3
    }
    return Array(repeating: GridItem(.flexible(), spacing: Space.s2), count: count)
  }

  private var grid: some View {
    LazyVGrid(columns: columns, spacing: Space.s2) {
      ForEach(Array(indices.enumerated()), id: \.offset) { position, index in
        HStack(spacing: Space.s2) {
          Text("\(position + 1)").font(Typography.caption.font).monospacedDigit().foregroundColor(Palette.textTertiary)
            .frame(width: Self.indexWidth, alignment: .leading)
          // A word is never cut short: it shrinks to fit instead, because a clipped word is a wrong word.
          Text(visible ? lookup.word(index) : Self.placeholder)
            .font(Typography.callout.font).foregroundColor(visible ? Palette.textPrimary : Palette.textTertiary)
            .lineLimit(1).minimumScaleFactor(Self.wordShrink)
          Spacer(minLength: 0)
        }
        .padding(.horizontal, Space.s3).frame(minHeight: Self.cellHeight)
        .background(RoundedRectangle(cornerRadius: Radius.cell, style: .continuous).fill(Palette.surface1))
        // The word is read out only while it is on screen, never from the hidden state.
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(visible ? "Word \(position + 1), \(lookup.word(index))" : "Word \(position + 1), hidden")
        // Words carry ids only while shown, and only in a build made for debugging or the flows.
        .accessibilityIdentifier(visible && SignerController.isDebugBuild ? "seed-word-\(position + 1)" : "")
      }
    }
  }

  /// The kit's reveal: a soft press, the words a beat after the finger lands, and hidden the
  /// moment it lifts. VoiceOver cannot hold, so activating the control toggles instead.
  private var holdControl: some View {
    PillFace(kind: .secondary, size: .medium, glyph: .eye) { Text(Copy.holdToReveal) }
      .scaleEffect(pressing ? Press.scaleMax : 1)
      .motion(pressing ? Motion.snappy : Motion.bouncy, value: pressing)
      .frame(minHeight: Size.touchMin)
      .contentShape(Rectangle())
      .gesture(
        DragGesture(minimumDistance: 0)
          .onChanged { _ in press() }
          .onEnded { _ in release() }
      )
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(Copy.holdToReveal)
      .accessibilityAddTraits(.isButton)
      .accessibilityAction {
        if UIAccessibility.isVoiceOverRunning && !screenReaderAcknowledged {
          askScreenReader = true
        } else if revealed {
          hide()
        } else {
          revealed = true
        }
      }
  }

  private func press() {
    guard !pressing else { return }
    pressing = true
    if UIAccessibility.isVoiceOverRunning && !screenReaderAcknowledged {
      askScreenReader = true
      return
    }
    guard !capture.isCaptured else { return }
    revealTask = Task { @MainActor in
      try? await Task.sleep(nanoseconds: Self.revealDelayNanos)
      guard !Task.isCancelled else { return }
      revealed = true
      Haptics.key()
    }
  }

  private func release() {
    pressing = false
    let wasShown = revealed
    hide()
    if wasShown { Haptics.soft() }
  }

  /// Instant, never animated: on release, when the app leaves the foreground, or when a timer runs out.
  private func hide() {
    revealTask?.cancel()
    revealTask = nil
    revealed = false
  }
}

enum SeedCheckOutcome { case passed, failed, dismissed }

/// Asks for three words by position to prove the paper copy matches: a slot for each asked
/// position and a set of word pills. A right word lights up green and drops into its slot; a wrong
/// one flashes red, the slots shake and the message names the position.
struct WordCheckView: View {
  let phrase: [Int]
  let lookup: WordLookup
  let finish: (SeedCheckOutcome) -> Void

  @State private var check: WordCheck
  @State private var step = 0
  @State private var wrongTaps = 0
  @State private var correctChips: Set<Int> = []
  /// The word index in each filled slot, drawn from the list only when shown.
  @State private var filled: [Int: Int] = [:]
  @State private var message: String?
  @State private var wrongChip: Int?
  @State private var shakes: CGFloat = 0
  @StateObject private var capture = CaptureMonitor()
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.dynamicTypeSize) private var typeSize

  private static let slotWidth: CGFloat = 92
  private static let slotHeight: CGFloat = 44
  private static let slotRingOpacity = 0.35
  private static let slotRingWidth: CGFloat = 1
  private static let wrongFlashSeconds = 0.5

  init(phrase: [Int], lookup: WordLookup, finish: @escaping (SeedCheckOutcome) -> Void) {
    self.phrase = phrase
    self.lookup = lookup
    self.finish = finish
    var generator = SystemRandomNumberGenerator()
    _check = State(initialValue: WordCheckFactory.create(phrase: phrase, using: &generator))
  }

  /// "#4, #8, then #12": the positions in the order they are asked.
  private var asked: String {
    let marks = check.positions.map { "#\($0 + 1)" }
    guard marks.count > 1 else { return marks.joined() }
    return marks.dropLast().joined(separator: ", ") + ", then " + (marks.last ?? "")
  }

  private var columns: [GridItem] {
    let count = typeSize >= .xxxLarge ? 2 : 3
    return Array(repeating: GridItem(.flexible(), spacing: Space.s2), count: count)
  }

  var body: some View {
    VStack(spacing: 0) {
      ScrollView { page }
      Button(Copy.cancel) { finish(.dismissed) }.buttonStyle(PillButtonStyle(kind: .ghost, size: .medium))
        .padding(EdgeInsets(top: Space.s2, leading: Space.gutter, bottom: Space.s4, trailing: Space.gutter))
    }
    .background(Palette.canvas.ignoresSafeArea())
    .opacity(capture.isCaptured ? 0 : 1)
  }

  private var page: some View {
    VStack(alignment: .leading, spacing: 0) {
      Text(Copy.checkTitle).kit(KitType.title).foregroundColor(Palette.textPrimary).accessibilityAddTraits(.isHeader)
      Text(Copy.checkBody(asked)).kit(KitType.bodyText).foregroundColor(Palette.textSecondary)
        .padding(.top, Space.s2)
        .accessibilityIdentifier("check-prompt")
      slots.frame(maxWidth: .infinity).padding(.top, Space.s8)
      LazyVGrid(columns: columns, spacing: Space.s2) {
        ForEach(check.candidates, id: \.self) { candidate in chip(candidate) }
      }
      .padding(.top, Space.s3)
      Text(message ?? "").kit(KitType.text).foregroundColor(Palette.dangerText)
        .frame(maxWidth: .infinity).multilineTextAlignment(.center)
        .padding(.top, Space.s3)
    }
    .padding(.horizontal, Space.gutter).padding(.top, Space.s6).padding(.bottom, Space.s4)
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  /// The current slot has a faint ring; filled ones hold their word in white.
  private var slots: some View {
    HStack(spacing: Space.s2) {
      ForEach(Array(check.positions.enumerated()), id: \.offset) { slot, position in
        let current = slot == step
        let ring = RoundedRectangle(cornerRadius: Radius.cell, style: .continuous)
        ZStack {
          if let word = filled[slot] {
            Text(lookup.word(word)).kit(KitType.textBold).foregroundColor(Palette.textPrimary)
              .transition(.modifier(active: PopEffect(scale: 0.8, opacity: 0.4), identity: PopEffect(scale: 1, opacity: 1)))
          } else {
            Text("#\(position + 1)").kit(KitType.textBold).monospacedDigit()
              .foregroundColor(current ? Palette.textSecondary : Palette.textTertiary)
          }
        }
        .motion(Motion.bouncy, value: filled[slot])
        .padding(.horizontal, Space.s2)
        .frame(minWidth: Self.slotWidth, minHeight: Self.slotHeight)
        .background(ring.fill(Palette.surface1))
        .overlay(
          ring.stroke(
            current ? Palette.textPrimary.opacity(Self.slotRingOpacity) : .clear, lineWidth: Self.slotRingWidth)
        )
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(filled[slot].map { "#\(position + 1), \(lookup.word($0))" } ?? "#\(position + 1)")
      }
    }
    .modifier(ShakeEffect(shakes: shakes))
  }

  private func chip(_ candidate: Int) -> some View {
    let done = correctChips.contains(candidate)
    let kind: PillKind = done ? .confirm : (wrongChip == candidate ? .danger : .secondary)
    return Button(lookup.word(candidate)) { tap(candidate) }
      .buttonStyle(PillButtonStyle(kind: kind, size: .small))
      .accessibilityAddTraits(done ? .isSelected : [])
      .accessibilityIdentifier("check-chip-\(lookup.word(candidate))")
  }

  private func tap(_ candidate: Int) {
    guard step < check.positions.count, !correctChips.contains(candidate) else { return }
    let position = check.positions[step]
    if phrase[position] == candidate {
      correctChips.insert(candidate)
      filled[step] = candidate
      message = nil
      step += 1
      if step == check.positions.count {
        Haptics.success()
        finish(.passed)
      } else {
        Haptics.selection()
      }
      return
    }
    wrongTaps += 1
    // Colour is not the only signal: the message names the position and the slots shake.
    message = Copy.wrongWord(position + 1)
    Announce.say(Copy.wrongWord(position + 1))
    wrongChip = candidate
    if !reduceMotion { withAnimation(.linear(duration: ShakeEffect.seconds)) { shakes += 1 } }
    Haptics.error()
    DispatchQueue.main.asyncAfter(deadline: .now() + Self.wrongFlashSeconds) { wrongChip = nil }
    if wrongTaps >= 3 { finish(.failed) }
  }
}

private struct PopEffect: ViewModifier {
  let scale: CGFloat
  let opacity: Double

  func body(content: Content) -> some View { content.scaleEffect(scale).opacity(opacity) }
}

/// "No": a sideways kick that rings and comes to rest where it started, as the kit plays it. The
/// kick is a velocity on a spring, so the offset is that spring's own response over time. Each
/// whole step of `shakes` is one kick.
private struct ShakeEffect: GeometryEffect {
  var shakes: CGFloat

  var animatableData: CGFloat {
    get { shakes }
    set { shakes = newValue }
  }

  // The shake-field spring's numbers and the kick in points per second, as the motion tokens give them.
  private static let stiffness = 900.0
  private static let damping = 14.0
  private static let kick = -800.0
  static let seconds = 0.8

  func effectValue(size: CGSize) -> ProjectionTransform {
    let t = Double(shakes - shakes.rounded(.down)) * Self.seconds
    let natural = Self.stiffness.squareRoot()
    let decay = Self.damping / 2
    let ringing = (natural * natural - decay * decay).squareRoot()
    let offset = Self.kick / ringing * exp(-decay * t) * sin(ringing * t)
    return ProjectionTransform(CGAffineTransform(translationX: CGFloat(offset), y: 0))
  }
}
