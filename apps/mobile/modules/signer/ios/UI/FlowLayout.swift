import SwiftUI

/// Children in rows that wrap at the proposed width, as the kit's flex-wrap chips do. The row gap
/// may be negative, so a chip drawn inside a larger touch target still sits the kit's distance
/// from the next row.
struct FlowLayout: Layout {
  var spacing: CGFloat
  var lineSpacing: CGFloat

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let sizes = subviews.map { $0.sizeThatFits(.unspecified) }
    let available = proposal.width ?? .infinity
    let rows = FlowRows.rows(widths: sizes.map(\.width), available: available, gap: spacing)
    var height: CGFloat = 0
    var widest: CGFloat = 0
    for (number, row) in rows.enumerated() {
      if number > 0 { height += lineSpacing }
      height += row.map { sizes[$0].height }.max() ?? 0
      widest = max(widest, row.map { sizes[$0].width }.reduce(0, +) + spacing * CGFloat(row.count - 1))
    }
    return CGSize(width: widest, height: height)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    let sizes = subviews.map { $0.sizeThatFits(.unspecified) }
    var y = bounds.minY
    for row in FlowRows.rows(widths: sizes.map(\.width), available: bounds.width, gap: spacing) {
      var x = bounds.minX
      for index in row {
        subviews[index].place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(sizes[index]))
        x += sizes[index].width + spacing
      }
      y += (row.map { sizes[$0].height }.max() ?? 0) + lineSpacing
    }
  }
}

enum ChipLook { case rest, selected, refused }

/// The kit's chip: a 38 high pill on the raised surface, white with dark text once chosen, and
/// grey and struck through once the core has refused it as a decoy.
struct IntentChipStyle: ButtonStyle {
  static let visualHeight: CGFloat = 38
  let look: ChipLook
  @Environment(\.isEnabled) private var isEnabled

  private var textColor: Color {
    switch look {
    case .rest: return Palette.textSecondary
    case .selected: return Palette.onPrimary
    case .refused: return Palette.textDisabled
    }
  }

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(KitType.textBold.font)
      .foregroundColor(textColor)
      .strikethrough(look == .refused)
      .multilineTextAlignment(.leading)
      .padding(.horizontal, Space.s3_5)
      // A long label wraps inside the pill, which then grows past the kit's 38.
      .padding(.vertical, Space.s1_5)
      .frame(minHeight: Self.visualHeight)
      .background(Capsule().fill(look == .selected ? Palette.actionPrimary : Palette.surface1))
      .scaleEffect(configuration.isPressed ? Press.scaleMax : 1)
      .motion(configuration.isPressed ? Motion.snappy : Motion.bouncy, value: configuration.isPressed)
      .frame(minHeight: Size.touchMin)
      .contentShape(Rectangle())
  }
}
