import SwiftUI

/// A result in a list of checks. The mark, the colour and the word always travel together.
enum CheckStatus {
  case pass, warn, fail, loading

  var pattern: DotPattern {
    switch self {
    case .pass: return .check
    case .warn: return .bang
    case .fail: return .cross
    case .loading: return .scan
    }
  }

  var tint: Color {
    switch self {
    case .pass: return Palette.safe
    case .warn: return Palette.warning
    case .fail: return Palette.danger
    case .loading: return Palette.textPrimary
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

/// One line of the kit's checks list: a dot matrix that scans while the check runs and then turns
/// into a check, a bang or a cross, what was checked, and the answer sliding in on the right.
struct CheckRow: View {
  let status: CheckStatus
  let title: String
  var value: String?

  private static let dots = 7
  private static let dotSize: CGFloat = 26
  private static let rowHeight: CGFloat = 46
  private static let answerTravel: CGFloat = 8

  private var resolved: Bool { status != .loading }

  private var answerTint: Color {
    switch status {
    case .warn: return Palette.warning
    case .fail: return Palette.danger
    default: return Palette.textSecondary
    }
  }

  var body: some View {
    HStack(spacing: Space.s3) {
      DotsView(count: Self.dots, color: status.tint, pattern: status.pattern)
        .frame(width: Self.dotSize, height: Self.dotSize)
      // The label keeps one line; a long answer wraps under its right side.
      Text(title).kit(KitType.checkTitle).foregroundColor(resolved ? Palette.textPrimary : Palette.textTertiary)
        .lineLimit(1).fixedSize(horizontal: true, vertical: false)
      Text(value ?? "").kit(KitType.rowSub).monospacedDigit().foregroundColor(answerTint)
        .multilineTextAlignment(.trailing).frame(maxWidth: .infinity, alignment: .trailing)
        .offset(x: resolved ? 0 : -Self.answerTravel)
        .opacity(resolved ? 1 : 0)
    }
    .motion(Motion.smooth, value: resolved)
    .padding(.vertical, Space.s2)
    .frame(minHeight: Self.rowHeight)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel([status.word, title, value.flatMap { $0.isEmpty ? nil : $0 }].compactMap { $0 }.joined(separator: ". "))
  }
}

enum BannerKind {
  case danger, warning, neutral

  fileprivate var glyph: Glyph {
    switch self {
    case .danger: return .blocked
    case .warning: return .alert
    case .neutral: return .info
    }
  }
}

/// The kit's banner: a round icon, a title and one sentence in the banner's own tint. Not dismissible.
struct Banner: View {
  let kind: BannerKind
  let title: String
  let message: String

  private static let disc: CGFloat = 40

  private var fill: Color {
    switch kind {
    case .danger: return Palette.dangerBackground
    case .warning: return Palette.warningBackground
    case .neutral: return Palette.surface1
    }
  }

  private var discFill: Color {
    switch kind {
    case .danger: return Palette.danger
    case .warning: return Palette.warning
    case .neutral: return Palette.surface3
    }
  }

  private var ink: Color { kind == .warning ? Palette.textInverse : Palette.textPrimary }

  private var bodyInk: Color {
    switch kind {
    case .danger: return Palette.dangerText
    case .warning: return Palette.warningText
    case .neutral: return Palette.textSecondary
    }
  }

  var body: some View {
    HStack(spacing: Space.s3) {
      ZStack {
        Circle().fill(discFill)
        GlyphView(glyph: kind.glyph, color: ink, size: Size.iconField)
      }
      .frame(width: Self.disc, height: Self.disc)
      VStack(alignment: .leading, spacing: Space.s0_5) {
        Text(title).kit(KitType.bannerTitle).foregroundColor(Palette.textPrimary)
        Text(message).kit(KitType.bannerBody).foregroundColor(bodyInk)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .padding(EdgeInsets(top: Space.s3, leading: Space.s3_5, bottom: Space.s3, trailing: Space.s3))
    .background(RoundedRectangle(cornerRadius: Radius.tile, style: .continuous).fill(fill))
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("\(title). \(message)")
  }
}
