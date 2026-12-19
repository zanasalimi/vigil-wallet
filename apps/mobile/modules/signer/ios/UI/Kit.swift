import SwiftUI

/// Type sizes the kit uses that the type scale has no step for, on the same tight tracking.
enum KitType {
  static let pageTitle = TypeStyle(size: 30, weight: .semibold, lineHeight: 36, letterSpacing: -0.04, textStyle: .title1)
  static let title = TypeStyle(size: 28, weight: .semibold, lineHeight: 34, letterSpacing: -0.035, textStyle: .title1)
  static let pillLarge = TypeStyle(size: 17, weight: .semibold, lineHeight: 22, letterSpacing: -0.015, textStyle: .body)
  static let pillMedium = TypeStyle(size: 16, weight: .semibold, lineHeight: 22, letterSpacing: -0.015, textStyle: .body)
  static let pillSmall = TypeStyle(size: 14, weight: .semibold, lineHeight: 20, letterSpacing: -0.015, textStyle: .subheadline)
  static let rowTitle = TypeStyle(size: 16.5, weight: .semibold, lineHeight: 22, letterSpacing: -0.015, textStyle: .body)
  static let rowSub = TypeStyle(size: 14, weight: .medium, lineHeight: 20, letterSpacing: -0.01, textStyle: .subheadline)
  static let text = TypeStyle(size: 14, weight: .medium, lineHeight: 20, letterSpacing: -0.01, textStyle: .subheadline)
  static let textBold = TypeStyle(size: 14, weight: .semibold, lineHeight: 20, letterSpacing: -0.01, textStyle: .subheadline)
  static let bodyText = TypeStyle(size: 16, weight: .medium, lineHeight: 22, letterSpacing: -0.01, textStyle: .body)
  static let sectionTitle = TypeStyle(size: 16.5, weight: .semibold, lineHeight: 22, letterSpacing: -0.01, textStyle: .body)
  static let status = TypeStyle(size: 14.5, weight: .medium, lineHeight: 20, letterSpacing: -0.01, textStyle: .subheadline)
  static let checkTitle = TypeStyle(size: 15.5, weight: .medium, lineHeight: 20, letterSpacing: -0.01, textStyle: .callout)
  static let badge = TypeStyle(size: 12.5, weight: .semibold, lineHeight: 16, letterSpacing: -0.01, textStyle: .caption1)
  static let sectionHeading = TypeStyle(size: 13, weight: .semibold, lineHeight: 18, letterSpacing: -0.01, textStyle: .footnote)
  static let bannerTitle = TypeStyle(size: 15, weight: .semibold, lineHeight: 20, letterSpacing: -0.01, textStyle: .callout)
  static let bannerBody = TypeStyle(size: 13.5, weight: .medium, lineHeight: 19, letterSpacing: -0.01, textStyle: .footnote)
}

extension Text {
  /// A style from the type scale, with the kit's tracking.
  func kit(_ style: TypeStyle) -> Text { font(style.font).kerning(style.kern) }
}

extension View {
  /// The same for a label that is not known to be text.
  func kitStyle(_ style: TypeStyle) -> some View { font(style.font).kerning(style.kern) }
}

private struct MotionModifier<Value: Equatable>: ViewModifier {
  let animation: Animation
  let value: Value
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  func body(content: Content) -> some View {
    content.animation(reduceMotion ? nil : animation, value: value)
  }
}

extension View {
  /// Animates changes of `value` on a token spring, and not at all when the user asked for less motion.
  func motion<Value: Equatable>(_ animation: Animation, value: Value) -> some View {
    modifier(MotionModifier(animation: animation, value: value))
  }
}

/// Press physics from the kit: the control sinks on the snappy spring and is let go on the bouncy
/// spring, so it overshoots a hair past full size.
struct PressStyle: ButtonStyle {
  /// Scale while pressed.
  var depth: CGFloat = Press.scaleMax

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .scaleEffect(configuration.isPressed ? depth : 1)
      .motion(configuration.isPressed ? Motion.snappy : Motion.bouncy, value: configuration.isPressed)
  }
}

enum PillKind {
  case primary, secondary, confirm, danger, dangerSoft, ghost

  fileprivate var fill: Color {
    switch self {
    case .primary: return Palette.actionPrimary
    case .secondary: return Palette.actionSecondary
    case .confirm: return Palette.confirm
    case .danger: return Palette.destructive
    case .dangerSoft: return Palette.dangerBackground
    case .ghost: return .clear
    }
  }

  fileprivate var ink: Color {
    switch self {
    case .primary: return Palette.onPrimary
    case .secondary: return Palette.onSecondary
    case .confirm: return Palette.onConfirm
    case .danger: return Palette.onDestructive
    case .dangerSoft: return Palette.danger
    case .ghost: return Palette.textSecondary
    }
  }
}

enum PillSize {
  case large, medium, small

  fileprivate var height: CGFloat {
    switch self {
    case .large: return Size.buttonLg
    case .medium: return Size.buttonMd
    case .small: return Size.buttonSm
    }
  }

  fileprivate var style: TypeStyle {
    switch self {
    case .large: return KitType.pillLarge
    case .medium: return KitType.pillMedium
    case .small: return KitType.pillSmall
    }
  }

  fileprivate var padding: CGFloat {
    switch self {
    case .large: return Space.s6
    case .medium: return Space.s5
    case .small: return Space.s4
    }
  }

  fileprivate var icon: CGFloat {
    switch self {
    case .large: return Size.iconMd
    case .medium: return Size.iconField
    case .small: return Size.iconSm
    }
  }

  /// Bigger controls sink less in absolute terms, so they feel heavier.
  fileprivate var depth: CGFloat {
    min(max(1 - pressTravel / height, Press.scaleMin), Press.scaleMax)
  }
}

private let pressTravel: CGFloat = 2

/// What a pill looks like, without any touch handling: a label with an optional leading icon on
/// a capsule, at least as tall as its size says.
struct PillFace<Label: View>: View {
  let kind: PillKind
  let size: PillSize
  let glyph: Glyph?
  let fills: Bool
  let label: Label

  init(
    kind: PillKind = .primary, size: PillSize = .large, glyph: Glyph? = nil, fills: Bool = true,
    @ViewBuilder label: () -> Label
  ) {
    self.kind = kind
    self.size = size
    self.glyph = glyph
    self.fills = fills
    self.label = label()
  }

  var body: some View {
    HStack(spacing: Space.s2) {
      if let glyph { GlyphView(glyph: glyph, color: kind.ink, size: size.icon) }
      label.kitStyle(size.style).foregroundColor(kind.ink).lineLimit(2).multilineTextAlignment(.center)
    }
    .padding(.horizontal, size.padding)
    .frame(maxWidth: fills ? .infinity : nil, minHeight: size.height)
    .background(Capsule().fill(kind.fill))
  }
}

/// The kit's pill as a button style: full width of its column unless told otherwise, sinking
/// under the finger. A small pill is drawn at its own height inside a full touch target.
struct PillButtonStyle: ButtonStyle {
  var kind: PillKind = .primary
  var size: PillSize = .large
  var glyph: Glyph?
  var fills = true

  func makeBody(configuration: Configuration) -> some View {
    PillBody(configuration: configuration, style: self)
  }

  private struct PillBody: View {
    let configuration: ButtonStyleConfiguration
    let style: PillButtonStyle
    @Environment(\.isEnabled) private var isEnabled

    var body: some View {
      PillFace(kind: style.kind, size: style.size, glyph: style.glyph, fills: style.fills) { configuration.label }
        .scaleEffect(configuration.isPressed ? style.size.depth : 1)
        .motion(configuration.isPressed ? Motion.snappy : Motion.bouncy, value: configuration.isPressed)
        .frame(minHeight: max(style.size.height, Size.touchMin))
        .contentShape(Rectangle())
        .opacity(isEnabled ? 1 : Size.disabledOpacity)
    }
  }
}

/// The kit's round icon button: a disc inside a full touch target, named for screen readers.
struct IconButton: View {
  let glyph: Glyph
  let label: String
  var small = false
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      ZStack {
        Circle().fill(Palette.surface2)
        GlyphView(glyph: glyph, color: Palette.textPrimary, size: small ? Size.iconSm : Size.iconField)
      }
      .frame(width: small ? Size.buttonSm : Size.touchMin, height: small ? Size.buttonSm : Size.touchMin)
      .frame(minWidth: Size.touchMin, minHeight: Size.touchMin)
      .contentShape(Rectangle())
    }
    .buttonStyle(PressStyle())
    .accessibilityLabel(label)
  }
}

/// A small pill of status: a word and an icon in the same colour.
struct Badge: View {
  let label: String
  let glyph: Glyph
  /// The kit's small chip, for a note beside a heading, instead of the tall one.
  var compact = false

  private static let height: CGFloat = 34
  private static let compactHeight: CGFloat = 26
  private static let compactIcon: CGFloat = 14
  private static let gap = Space.s1_5

  var body: some View {
    HStack(spacing: Self.gap) {
      GlyphView(glyph: glyph, color: Palette.textSecondary, size: compact ? Self.compactIcon : Size.iconSm)
      Text(label).kit(KitType.badge).foregroundColor(Palette.textSecondary)
    }
    .padding(.horizontal, compact ? Space.s2_5 : Space.s3_5)
    .frame(minHeight: compact ? Self.compactHeight : Self.height)
    .background(Capsule().fill(Palette.surface2))
  }
}

/// The kit's grouped card: surface-1, radius 24, rows inside.
struct Card<Content: View>: View {
  let fill: Color
  let content: Content

  init(fill: Color = Palette.surface1, @ViewBuilder content: () -> Content) {
    self.fill = fill
    self.content = content()
  }

  var body: some View {
    VStack(spacing: 0) { content }
      .padding(.horizontal, Space.s4)
      .padding(.vertical, Space.s1_5)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(RoundedRectangle(cornerRadius: Radius.tile, style: .continuous).fill(fill))
  }
}

/// The kit's address block: the whole address in groups of four on two lines of five, the first
/// and last group bold because look-alike addresses match there. It is read out as one element.
struct AddressBlock: View {
  let address: String
  var size: CGFloat = 14.5
  var alignment: HorizontalAlignment = .leading

  var body: some View {
    VStack(alignment: alignment, spacing: Space.s1) {
      ForEach(Array(AddressGroups.rows(address).enumerated()), id: \.offset) { _, row in
        Text(line(row)).font(.system(size: size, weight: .regular, design: .monospaced)).monospacedDigit()
      }
    }
    .frame(maxWidth: .infinity, alignment: Alignment(horizontal: alignment, vertical: .center))
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(address)
    .textSelection(.enabled)
  }

  private func line(_ row: [AddressGroups.Group]) -> AttributedString {
    var out = AttributedString()
    for (index, group) in row.enumerated() {
      if index > 0 { out.append(AttributedString(" ")) }
      var part = AttributedString(group.text)
      part.foregroundColor = group.emphasised ? Palette.textPrimary : Palette.textSecondary
      if group.emphasised { part.font = .system(size: size, weight: .bold, design: .monospaced) }
      out.append(part)
    }
    return out
  }
}

/// A round mark for a row: an icon on surface-2.
struct RowMark: View {
  let glyph: Glyph

  var body: some View {
    ZStack {
      Circle().fill(Palette.surface2)
      GlyphView(glyph: glyph, color: Palette.textPrimary, size: Size.iconSm)
    }
    .frame(width: ListRow.leadSize, height: ListRow.leadSize)
    .accessibilityHidden(true)
  }
}

/// One row of a card: an optional leading mark, a title with a line under it, and a value on the
/// right with its own line. Values never truncate; an address or amount wraps instead.
struct ListRow: View {
  let title: String
  var sub: String?
  var value: String?
  var valueSub: String?
  var valueColor = Palette.textPrimary
  var lead: Glyph?

  static let leadSize: CGFloat = 32
  private static let rowGap: CGFloat = 3

  var body: some View {
    HStack(spacing: 0) {
      if let lead {
        RowMark(glyph: lead).padding(.trailing, Space.s3_5)
      }
      VStack(alignment: .leading, spacing: Self.rowGap) {
        Text(title).kit(KitType.rowTitle).foregroundColor(Palette.textPrimary)
        if let sub { Text(sub).kit(KitType.rowSub).foregroundColor(Palette.textSecondary) }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .fixedSize(horizontal: false, vertical: true)
      if let value {
        VStack(alignment: .trailing, spacing: Self.rowGap) {
          Text(value).kit(KitType.rowTitle).monospacedDigit().foregroundColor(valueColor)
          if let valueSub { Text(valueSub).kit(KitType.rowSub).monospacedDigit().foregroundColor(Palette.textSecondary) }
        }
        .multilineTextAlignment(.trailing)
        .fixedSize(horizontal: false, vertical: true)
        .padding(.leading, Space.s3)
      }
    }
    .padding(.vertical, Space.s2_5)
    .frame(minHeight: Size.rowMin)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel([title, sub, value, valueSub].compactMap { $0 }.joined(separator: ", "))
  }
}

/// A small grey heading over a group, as the kit's section header.
struct SectionHeading: View {
  let label: String

  var body: some View {
    Text(label).kit(KitType.sectionHeading).foregroundColor(Palette.textTertiary)
      .padding(.top, Space.s6).padding(.bottom, Space.s2).padding(.leading, Space.s1)
      .frame(maxWidth: .infinity, alignment: .leading)
      .accessibilityAddTraits(.isHeader)
  }
}

/// The kit's live status chip: a small dot matrix and a short line that says what is happening.
struct LiveChip: View {
  let label: String
  let pattern: DotPattern

  private static let dots = 7
  private static let dotSize: CGFloat = 22
  private static let height: CGFloat = 34

  var body: some View {
    HStack(spacing: Space.s2) {
      DotsView(count: Self.dots, color: Palette.textPrimary, pattern: pattern)
        .frame(width: Self.dotSize, height: Self.dotSize)
      Text(label).kit(KitType.textBold).foregroundColor(Palette.textSecondary)
    }
    .padding(.leading, Space.s2)
    .padding(.trailing, Space.s3_5)
    .frame(minHeight: Self.height)
    .background(Capsule().fill(Palette.surface1))
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(label)
  }
}
