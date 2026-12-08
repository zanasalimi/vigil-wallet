import SwiftUI

enum GuardianMood {
  case idle, warn, ok

  fileprivate var halfWidth: CGFloat { self == .idle ? 1.12 : (self == .warn ? 1.15 : 1.3) }
  fileprivate var halfHeight: CGFloat { self == .idle ? 2.0 : (self == .warn ? 1.8 : 1.75) }
  fileprivate var gap: CGFloat { self == .idle ? 4.3 : (self == .warn ? 4.4 : 4.5) }
  fileprivate var colour: Color { self == .idle ? Palette.textPrimary : (self == .warn ? Palette.warning : Palette.safe) }
}

/// The guardian's two pill eyes, drawn from the design system's proportions where one unit is a seventh of
/// the view's height. The mood is always paired with text elsewhere on the screen, so it is never
/// the only signal.
struct GuardianView: View {
  var mood: GuardianMood = .idle

  var body: some View {
    Canvas { context, size in
      let unit = size.height / 7
      let halfWidth = mood.halfWidth * unit
      let halfHeight = mood.halfHeight * unit
      for side in [-1.0, 1.0] {
        let centre = size.width / 2 + CGFloat(side) * mood.gap * unit / 2
        let eye = CGRect(
          x: centre - halfWidth, y: size.height / 2 - halfHeight, width: halfWidth * 2, height: halfHeight * 2)
        context.fill(Path(roundedRect: eye, cornerRadius: halfWidth), with: .color(mood.colour))
      }
    }
    .frame(width: 168, height: 92)
    // Decorative: the screen's text says everything the eyes show.
    .accessibilityHidden(true)
  }
}
