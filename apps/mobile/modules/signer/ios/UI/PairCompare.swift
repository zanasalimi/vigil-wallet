import SwiftUI

enum CompareOutcome { case match, differ }

/// The six digits both users compare, and the one place where the answer is given. It is hosted in
/// the secure container, so the app can neither read the digits nor say for the user that they
/// match. Closing it any other way counts as "different": a pairing nobody confirmed is discarded.
struct PairCompareView: View {
  let digits: String
  let finish: (CompareOutcome) -> Void

  @StateObject private var capture = CaptureMonitor()
  @ScaledMetric(relativeTo: .largeTitle) private var codeSize: CGFloat = 44

  var body: some View {
    VStack(spacing: Space.s4) {
      Text(Copy.compareTitle).font(.title.weight(.semibold)).foregroundColor(Palette.textPrimary)
        .accessibilityAddTraits(.isHeader)
      Text(Copy.compareBody).font(.body).foregroundColor(Palette.textSecondary)
        .multilineTextAlignment(.center)
      Spacer(minLength: Space.s4)
      Text(capture.isCaptured ? Copy.recordingHidden : Copy.groupedCode(digits))
        .font(.system(size: codeSize, weight: .bold, design: .monospaced)).foregroundColor(Palette.textPrimary)
        .minimumScaleFactor(0.5).lineLimit(1)
        // Read one digit at a time, in the two groups it is shown in.
        .accessibilityLabel(Copy.spokenCode(digits))
      Spacer(minLength: Space.s4)
      Button(Copy.codesMatch) { finish(.match) }
        .buttonStyle(FilledButtonStyle(kind: .primary))
        .disabled(capture.isCaptured)
      Button(Copy.codesDiffer) { finish(.differ) }.buttonStyle(GhostButtonStyle())
    }
    .padding(Space.gutter)
    .background(Palette.canvas.ignoresSafeArea())
  }
}
