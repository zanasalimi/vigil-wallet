import SwiftUI

/// A result in a list of checks. The glyph and the colour always travel together.
enum CheckStatus {
  case pass, warn, fail, loading

  var symbol: String {
    switch self {
    case .pass: return "checkmark"
    case .warn: return "exclamationmark"
    case .fail: return "xmark"
    case .loading: return "ellipsis"
    }
  }

  var tint: Color {
    switch self {
    case .pass: return Palette.safe
    case .warn: return Palette.warning
    case .fail: return Palette.danger
    case .loading: return Palette.textSecondary
    }
  }

  var word: String {
    switch self {
    case .pass: return Copy.checkPassed
    case .warn: return Copy.checkWarning
    case .fail: return Copy.checkFailed
    case .loading: return Copy.checkRunning
    }
  }
}

/// One line of the checks list: a status disc, what was checked, and the answer on the right.
struct CheckRow: View {
  let status: CheckStatus
  let title: String
  var value: String?
  @ScaledMetric(relativeTo: .callout) private var disc: CGFloat = 26

  var body: some View {
    HStack(spacing: Space.s3) {
      Image(systemName: status.symbol).font(.caption.weight(.bold)).foregroundColor(Palette.textInverse)
        .frame(width: disc, height: disc).background(status.tint).clipShape(Circle())
      Text(title).font(.callout).foregroundColor(status == .loading ? Palette.textSecondary : Palette.textPrimary)
      Spacer(minLength: Space.s2)
      if let value {
        Text(value).font(.footnote).foregroundColor(status == .pass ? Palette.textSecondary : status.tint)
          .multilineTextAlignment(.trailing)
      }
    }
    .frame(minHeight: 46)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel([status.word, title, value].compactMap { $0 }.joined(separator: ". "))
  }
}

enum BannerKind { case danger, warning, neutral }

/// A banner with a round icon, a title and one sentence. Not dismissible.
struct Banner: View {
  let kind: BannerKind
  let title: String
  let message: String
  @ScaledMetric(relativeTo: .body) private var disc: CGFloat = 40

  private var look: (fill: Color, disc: Color, symbol: String, glyph: Color) {
    switch kind {
    case .danger: return (Palette.dangerBackground, Palette.danger, "xmark", Palette.textPrimary)
    case .warning: return (Palette.warningBackground, Palette.warning, "exclamationmark", Palette.textInverse)
    case .neutral: return (Palette.surface1, Palette.surface3, "info", Palette.textPrimary)
    }
  }

  var body: some View {
    HStack(spacing: Space.s3) {
      Image(systemName: look.symbol).font(.body.weight(.bold)).foregroundColor(look.glyph)
        .frame(width: disc, height: disc).background(look.disc).clipShape(Circle())
      VStack(alignment: .leading, spacing: 2) {
        Text(title).font(.subheadline.weight(.semibold)).foregroundColor(Palette.textPrimary)
        Text(message).font(.footnote).foregroundColor(Palette.textSecondary)
      }
      Spacer(minLength: 0)
    }
    .padding(Space.s3).frame(maxWidth: .infinity, alignment: .leading)
    .background(look.fill).clipShape(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("\(title). \(message)")
  }
}
