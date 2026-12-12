import SwiftUI

enum GuardianOutcome { case confirm, decline }

/// The guardian address of a vault found again from the seed, and the one place where the owner vouches for it. It
/// is hosted in the secure container, so the app can neither change the address shown nor answer for the user.
/// Closing it any other way counts as "no": a guardian nobody confirmed is not remembered.
struct ConfirmGuardianView: View {
  /// The same window asks three questions about an address: a guardian, the main phone, or the vault to forget.
  enum Words {
    case guardian, owner, forget

    var title: String {
      switch self {
      case .guardian: return Copy.guardianTitle
      case .owner: return Copy.ownerTitle
      case .forget: return Copy.forgetTitle
      }
    }
    var body: String {
      switch self {
      case .guardian: return Copy.guardianBody
      case .owner: return Copy.ownerBody
      case .forget: return Copy.forgetBody
      }
    }
    var confirm: String {
      switch self {
      case .guardian: return Copy.guardianConfirm
      case .owner: return Copy.ownerConfirm
      case .forget: return Copy.forgetConfirm
      }
    }
    var decline: String { self == .forget ? Copy.forgetDecline : Copy.guardianDecline }
  }

  let guardian: String
  var words: Words = .guardian
  let finish: (GuardianOutcome) -> Void

  @StateObject private var capture = CaptureMonitor()

  var body: some View {
    VStack(spacing: Space.s4) {
      Text(words.title).font(.title.weight(.semibold)).foregroundColor(Palette.textPrimary)
        .accessibilityAddTraits(.isHeader)
      Text(words.body).font(.body).foregroundColor(Palette.textSecondary)
        .multilineTextAlignment(.center)
      Spacer(minLength: Space.s4)
      Text(capture.isCaptured ? Copy.recordingHidden : guardian)
        .font(.system(.title3, design: .monospaced).weight(.bold)).foregroundColor(Palette.textPrimary)
        .multilineTextAlignment(.center)
        // The whole address is read out, never a shortened form.
        .accessibilityLabel(guardian)
      Spacer(minLength: Space.s4)
      Button(words.confirm) { finish(.confirm) }
        .buttonStyle(FilledButtonStyle(kind: .primary))
        .disabled(capture.isCaptured)
      Button(words.decline) { finish(.decline) }.buttonStyle(GhostButtonStyle())
    }
    .padding(Space.gutter)
    .background(Palette.canvas.ignoresSafeArea())
  }
}
