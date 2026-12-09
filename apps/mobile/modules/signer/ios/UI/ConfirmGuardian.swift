import SwiftUI

enum GuardianOutcome { case confirm, decline }

/// The guardian address of a vault found again from the seed, and the one place where the owner vouches for it. It
/// is hosted in the secure container, so the app can neither change the address shown nor answer for the user.
/// Closing it any other way counts as "no": a guardian nobody confirmed is not remembered.
struct ConfirmGuardianView: View {
  let guardian: String
  let finish: (GuardianOutcome) -> Void

  @StateObject private var capture = CaptureMonitor()

  var body: some View {
    VStack(spacing: Space.s4) {
      Text(Copy.guardianTitle).font(.title.weight(.semibold)).foregroundColor(Palette.textPrimary)
        .accessibilityAddTraits(.isHeader)
      Text(Copy.guardianBody).font(.body).foregroundColor(Palette.textSecondary)
        .multilineTextAlignment(.center)
      Spacer(minLength: Space.s4)
      Text(capture.isCaptured ? Copy.recordingHidden : guardian)
        .font(.system(.title3, design: .monospaced).weight(.bold)).foregroundColor(Palette.textPrimary)
        .multilineTextAlignment(.center)
        // The whole address is read out, never a shortened form.
        .accessibilityLabel(guardian)
      Spacer(minLength: Space.s4)
      Button(Copy.guardianConfirm) { finish(.confirm) }
        .buttonStyle(FilledButtonStyle(kind: .primary))
        .disabled(capture.isCaptured)
      Button(Copy.guardianDecline) { finish(.decline) }.buttonStyle(GhostButtonStyle())
    }
    .padding(Space.gutter)
    .background(Palette.canvas.ignoresSafeArea())
  }
}
