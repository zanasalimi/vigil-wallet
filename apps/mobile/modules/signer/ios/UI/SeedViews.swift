import SwiftUI
import UIKit

enum SeedRevealOutcome { case done, dismissed, checkRequested }

/// Shows the recovery words as a numbered grid, only while the finger is held on the control.
/// The words are drawn from the shared list by index at the moment they are visible and are
/// never stored as text by this view.
struct SeedRevealView: View {
  let indices: [Int]
  let lookup: WordLookup
  let doneTitle: String
  let offerCheck: Bool
  let expiresAfter: TimeInterval?
  let finish: (SeedRevealOutcome) -> Void

  @StateObject private var capture = CaptureMonitor()
  @State private var revealed = false
  @State private var screenReaderAcknowledged = false
  @State private var askScreenReader = false
  @Environment(\.scenePhase) private var scenePhase
  @Environment(\.dynamicTypeSize) private var typeSize

  private var visible: Bool { revealed && !capture.isCaptured }

  var body: some View {
    VStack(spacing: Space.s4) {
      Text(Copy.revealTitle).font(.title.weight(.semibold)).foregroundColor(Palette.textPrimary)
        .accessibilityAddTraits(.isHeader)
      Text(Copy.revealBody).font(.body).foregroundColor(Palette.textSecondary)
        .multilineTextAlignment(.center)
      ScrollView { grid }
      Text(capture.isCaptured ? Copy.recordingHidden : (visible ? " " : Copy.hiddenStatus))
        .font(.footnote).foregroundColor(Palette.textSecondary)
      holdControl
      if SignerController.isDebugBuild {
        // A held touch ends before a flow could read the words, so these builds add a latch.
        Button("Keep words shown (debug build only)") { revealed.toggle() }
          .buttonStyle(GhostButtonStyle())
          .accessibilityIdentifier("seed-reveal-latch")
      }
      Button(doneTitle) { finish(.done) }
        .buttonStyle(FilledButtonStyle(kind: .primary))
      if offerCheck {
        Button(Copy.checkMyWords) { finish(.checkRequested) }.buttonStyle(GhostButtonStyle())
      }
    }
    .padding(Space.gutter)
    .background(Palette.canvas.ignoresSafeArea())
    .onChange(of: scenePhase) { phase in if phase != .active { revealed = false } }
    .onChange(of: capture.isCaptured) { captured in if captured { revealed = false } }
    .onChange(of: capture.screenshotTaken) { taken in if taken { revealed = false } }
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
      revealed = false
      finish(.dismissed)
    }
  }

  private var columns: [GridItem] {
    let count = typeSize.isAccessibilitySize ? 1 : 2
    return Array(repeating: GridItem(.flexible(), spacing: Space.s3), count: count)
  }

  private var grid: some View {
    LazyVGrid(columns: columns, spacing: Space.s3) {
      ForEach(Array(indices.enumerated()), id: \.offset) { position, index in
        HStack(spacing: Space.s2) {
          Text("\(position + 1)").font(.footnote.monospacedDigit()).foregroundColor(Palette.textSecondary)
            .frame(minWidth: Space.s6, alignment: .trailing)
          Text(visible ? lookup.word(index) : "••••••")
            .font(.body.weight(.medium)).foregroundColor(Palette.textPrimary)
          Spacer(minLength: 0)
        }
        .padding(Space.s3)
        .background(Palette.surface1)
        .clipShape(RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
        // The word is read out only while it is on screen, never from the hidden state.
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(visible ? "Word \(position + 1), \(lookup.word(index))" : "Word \(position + 1), hidden")
        // Words carry ids only while shown, and only in a build made for debugging or the flows.
        .accessibilityIdentifier(visible && SignerController.isDebugBuild ? "seed-word-\(position + 1)" : "")
      }
    }
  }

  private var holdControl: some View {
    Text(Copy.holdToReveal)
      .font(.body.weight(.semibold)).foregroundColor(Palette.textPrimary)
      .frame(maxWidth: .infinity, minHeight: Size.buttonLg)
      .background(visible ? Palette.surface3 : Palette.surface2)
      .clipShape(RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
      .gesture(
        DragGesture(minimumDistance: 0)
          .onChanged { _ in
            if UIAccessibility.isVoiceOverRunning && !screenReaderAcknowledged {
              askScreenReader = true
            } else if !capture.isCaptured {
              revealed = true
            }
          }
          .onEnded { _ in revealed = false }
      )
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(Copy.holdToReveal)
      .accessibilityAddTraits(.isButton)
      // A hold cannot be performed with VoiceOver, so activation toggles instead.
      .accessibilityAction {
        if UIAccessibility.isVoiceOverRunning && !screenReaderAcknowledged {
          askScreenReader = true
        } else {
          revealed.toggle()
        }
      }
  }
}

enum SeedCheckOutcome { case passed, failed, dismissed }

/// Asks for three words by position to prove the paper copy matches.
struct WordCheckView: View {
  let phrase: [Int]
  let lookup: WordLookup
  let finish: (SeedCheckOutcome) -> Void

  @State private var check: WordCheck
  @State private var step = 0
  @State private var wrongTaps = 0
  @State private var correctChips: Set<Int> = []
  @State private var message: String?
  @State private var shakeChip: Int?
  @StateObject private var capture = CaptureMonitor()
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  init(phrase: [Int], lookup: WordLookup, finish: @escaping (SeedCheckOutcome) -> Void) {
    self.phrase = phrase
    self.lookup = lookup
    self.finish = finish
    var generator = SystemRandomNumberGenerator()
    _check = State(initialValue: WordCheckFactory.create(phrase: phrase, using: &generator))
  }

  private var positionsText: String {
    check.positions.map { "word #\($0 + 1)" }.joined(separator: ", then ")
  }

  var body: some View {
    VStack(spacing: Space.s4) {
      Text(Copy.checkTitle).font(.title.weight(.semibold)).foregroundColor(Palette.textPrimary)
        .accessibilityAddTraits(.isHeader)
      Text(Copy.checkBody(positionsText)).font(.body).foregroundColor(Palette.textSecondary)
        .multilineTextAlignment(.center)
        .accessibilityIdentifier("check-prompt")
      LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: Space.s3), count: 3), spacing: Space.s3) {
        ForEach(check.candidates, id: \.self) { candidate in chip(candidate) }
      }
      Text(message ?? " ").font(.callout).foregroundColor(Palette.danger).multilineTextAlignment(.center)
      Spacer(minLength: 0)
      Button(Copy.cancel) { finish(.dismissed) }.buttonStyle(GhostButtonStyle())
    }
    .padding(Space.gutter)
    .background(Palette.canvas.ignoresSafeArea())
    .opacity(capture.isCaptured ? 0 : 1)
  }

  private func chip(_ candidate: Int) -> some View {
    let done = correctChips.contains(candidate)
    return Button { tap(candidate) } label: {
      HStack(spacing: Space.s1) {
        // A tick as well as the colour, so the state does not rely on colour alone.
        if done { Image(systemName: "checkmark") }
        Text(lookup.word(candidate)).lineLimit(1).minimumScaleFactor(0.7)
      }
      .font(.callout.weight(.medium))
      .foregroundColor(done ? Palette.safe : Palette.textPrimary)
      .frame(maxWidth: .infinity, minHeight: Size.buttonMd)
      .background(done ? Palette.safeBackground : (shakeChip == candidate ? Palette.dangerBackground : Palette.surface2))
      .clipShape(RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
      .offset(x: shakeChip == candidate && !reduceMotion ? 6 : 0)
    }
    .animation(reduceMotion ? nil : Motion.snappy, value: shakeChip)
    .accessibilityLabel(lookup.word(candidate))
    .accessibilityIdentifier("check-chip-\(lookup.word(candidate))")
  }

  private func tap(_ candidate: Int) {
    let position = check.positions[step]
    if phrase[position] == candidate {
      correctChips.insert(candidate)
      message = nil
      Haptics.key()
      step += 1
      if step == check.positions.count {
        Haptics.success()
        finish(.passed)
      }
      return
    }
    wrongTaps += 1
    message = Copy.wrongWord(position + 1)
    Announce.say(Copy.wrongWord(position + 1))
    shakeChip = candidate
    Haptics.error()
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { shakeChip = nil }
    if wrongTaps >= 3 { finish(.failed) }
  }
}
