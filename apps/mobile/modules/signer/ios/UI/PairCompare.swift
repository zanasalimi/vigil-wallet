import SwiftUI

enum CompareOutcome { case match, differ }

/// The six digits both users compare, and the one place where the answer is given. It is hosted in
/// the secure container, so the app can neither read the digits nor say for the user that they
/// match. Closing it any other way counts as "different": a pairing nobody confirmed is discarded.
///
/// The other phone's name and progress are not known here, and text from the app is not let into
/// this window, so the live line speaks of "the other phone" rather than a name.
struct PairCompareView: View {
  let digits: String
  let finish: (CompareOutcome) -> Void

  @StateObject private var capture = CaptureMonitor()

  private static let narrowWidth: CGFloat = 370
  private static let headHeight: CGFloat = 60
  private static let codeGap: CGFloat = 34
  private static let liveGap: CGFloat = 22
  private static func digitType(_ size: CGFloat) -> TypeStyle {
    TypeStyle(size: size, weight: .semibold, lineHeight: size * 1.2, letterSpacing: 0, textStyle: .largeTitle)
  }
  private static let tile = DigitTile(width: 46, height: 62, radius: Radius.md, type: digitType(30), gap: Space.s2)
  private static let narrowTile = DigitTile(width: 42, height: 58, radius: Radius.cell, type: digitType(28), gap: Space.s1_5)

  var body: some View {
    VStack(spacing: 0) {
      GeometryReader { proxy in
        ScrollView { page(narrow: proxy.size.width < Self.narrowWidth) }
      }
      foot
    }
    .background(Palette.canvas.ignoresSafeArea())
  }

  private func page(narrow: Bool) -> some View {
    VStack(spacing: 0) {
      Text(Copy.compareTitle).font(Typography.headline.font).foregroundColor(Palette.textPrimary)
        .frame(maxWidth: .infinity, minHeight: Self.headHeight)
        .accessibilityAddTraits(.isHeader)
      Text(Copy.compareBody).kit(KitType.bodyText).foregroundColor(Palette.textSecondary)
        .multilineTextAlignment(.center).padding(.horizontal, Space.s1)
        .padding(.top, Space.s0_5)
      code(narrow ? Self.narrowTile : Self.tile).padding(.top, Self.codeGap)
      LiveChip(label: Copy.comparePeerChecking, pattern: .pulse).padding(.top, Self.liveGap)
    }
    .padding(.horizontal, Space.gutter).padding(.bottom, Space.s4)
    .frame(maxWidth: .infinity)
  }

  @ViewBuilder private func code(_ tile: DigitTile) -> some View {
    if capture.isCaptured {
      Text(Copy.recordingHidden).kit(KitType.bodyText).foregroundColor(Palette.textSecondary)
        .multilineTextAlignment(.center)
    } else {
      HStack(spacing: tile.gap) {
        ForEach(Array(digits.enumerated()), id: \.offset) { _, digit in
          Text(String(digit)).kit(tile.type).monospacedDigit()
            .foregroundColor(Palette.textPrimary)
            .lineLimit(1).minimumScaleFactor(0.5)
            .frame(width: tile.width, height: tile.height)
            .background(RoundedRectangle(cornerRadius: tile.radius, style: .continuous).fill(Palette.surface1))
        }
      }
      // Read out one digit at a time, in the two groups it is shown in.
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(Copy.spokenCode(digits))
      .accessibilityIdentifier("pair-code")
    }
  }

  private var foot: some View {
    HStack(spacing: Space.s2_5) {
      Button(Copy.codesDiffer) { finish(.differ) }.buttonStyle(PillButtonStyle(kind: .secondary))
        .accessibilityIdentifier("pair-differs")
      Button(Copy.codesMatch) { finish(.match) }.buttonStyle(PillButtonStyle())
        .disabled(capture.isCaptured)
        .accessibilityIdentifier("pair-matches")
    }
    .padding(EdgeInsets(top: Space.s2, leading: Space.gutter, bottom: Space.s4, trailing: Space.gutter))
  }
}

/// One digit of the code: its box, its corner and how it is set.
private struct DigitTile {
  let width: CGFloat
  let height: CGFloat
  let radius: CGFloat
  let type: TypeStyle
  let gap: CGFloat
}
