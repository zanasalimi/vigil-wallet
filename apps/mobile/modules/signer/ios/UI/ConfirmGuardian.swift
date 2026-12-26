import SwiftUI

enum GuardianOutcome { case confirm, decline }

/// The guardian address of a vault found again from the seed, and the one place where the owner vouches for it. It
/// is hosted in the secure container, so the app can neither change the address shown nor answer for the user.
/// Closing it any other way counts as "no": a guardian nobody confirmed is not remembered.
struct ConfirmGuardianView: View {
  /// The same window asks about an address: a guardian, the main phone, or a vault to forget, remove or give up on.
  enum Words {
    case guardian, owner, forget, remove, abandon, replace

    var title: String {
      switch self {
      case .guardian: return Copy.guardianTitle
      case .owner: return Copy.ownerTitle
      case .forget: return Copy.forgetTitle
      case .remove: return Copy.removeTitle
      case .abandon, .replace: return Copy.abandonTitle
      }
    }
    var body: String {
      switch self {
      case .guardian: return Copy.guardianBody
      case .owner: return Copy.ownerBody
      case .forget: return Copy.forgetBody
      case .remove: return Copy.removeBody
      case .abandon: return Copy.abandonBody
      case .replace: return Copy.replaceBody
      }
    }
    var confirm: String {
      switch self {
      case .guardian: return Copy.guardianConfirm
      case .owner: return Copy.ownerConfirm
      case .forget: return Copy.forgetConfirm
      case .remove, .abandon, .replace: return Copy.removeConfirm
      }
    }
    var decline: String {
      switch self {
      case .forget, .remove, .abandon, .replace: return Copy.forgetDecline
      case .guardian, .owner: return Copy.guardianDecline
      }
    }
    /// Forgetting and removing end something, so the confirm button is red.
    var destructive: Bool { self == .forget || self == .remove || self == .abandon || self == .replace }
  }

  let guardian: String
  var words: Words = .guardian
  let finish: (GuardianOutcome) -> Void

  @StateObject private var capture = CaptureMonitor()

  private static let head = 6
  private static let tail = 4
  private static let addressStyle = TypeStyle(
    size: 17, weight: .medium, lineHeight: 24, letterSpacing: -0.01, textStyle: .body)

  var body: some View {
    VStack(spacing: 0) {
      ScrollView { page }
      foot
    }
    .background(Palette.canvas.ignoresSafeArea())
  }

  private var page: some View {
    VStack(alignment: .leading, spacing: 0) {
      Text(words.title).kit(KitType.title).foregroundColor(Palette.textPrimary).accessibilityAddTraits(.isHeader)
      Text(words.body).kit(KitType.bodyText).foregroundColor(Palette.textSecondary)
        .padding(.top, Space.s2).padding(.bottom, Space.s6)
      Card {
        address.padding(.vertical, Space.s3).frame(maxWidth: .infinity)
      }
    }
    .padding(.horizontal, Space.gutter).padding(.top, Space.s6).padding(.bottom, Space.s4)
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  /// The address as the kit shows one: the whole of it, with the first six and the last four
  /// characters in white, which is where look-alike addresses try to match.
  @ViewBuilder private var address: some View {
    if capture.isCaptured {
      Text(Copy.recordingHidden).kit(KitType.bodyText).foregroundColor(Palette.textSecondary)
        .multilineTextAlignment(.center)
    } else {
      let start = String(guardian.prefix(Self.head))
      let end = String(guardian.suffix(Self.tail))
      let middle = String(guardian.dropFirst(Self.head).dropLast(Self.tail))
      let marked = guardian.count > Self.head + Self.tail
      (Text(marked ? start : guardian).foregroundColor(marked ? Palette.textPrimary : Palette.textSecondary)
        + Text(marked ? middle : "").foregroundColor(Palette.textSecondary)
        + Text(marked ? end : "").foregroundColor(Palette.textPrimary))
        .font(Self.addressStyle.font).kerning(Self.addressStyle.kern).monospacedDigit()
        .multilineTextAlignment(.center)
        // The whole address is read out, never a shortened form.
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(guardian)
    }
  }

  private var foot: some View {
    VStack(spacing: Space.s2_5) {
      Button(words.confirm) { finish(.confirm) }
        .buttonStyle(PillButtonStyle(kind: words.destructive ? .danger : .primary))
        .disabled(capture.isCaptured)
      Button(words.decline) { finish(.decline) }.buttonStyle(PillButtonStyle(kind: .secondary))
    }
    .padding(EdgeInsets(top: Space.s2, leading: Space.gutter, bottom: Space.s4, trailing: Space.gutter))
  }
}
