import SwiftUI

// Values copied from design-system/tokens.json, the same source as the app's generated theme.
// Views use these names only, never raw colours or sizes.

extension Color {
  /// 0xRRGGBB, or 0xRRGGBBAA when `alpha` is true.
  init(hex: UInt32, alpha: Bool = false) {
    let a = alpha ? Double(hex & 0xff) / 255 : 1
    let rgb = alpha ? hex >> 8 : hex
    self.init(
      .sRGB, red: Double(rgb >> 16 & 0xff) / 255, green: Double(rgb >> 8 & 0xff) / 255,
      blue: Double(rgb & 0xff) / 255, opacity: a)
  }
}

enum Palette {
  static let canvas = Color(hex: 0x000000)
  static let sheet = Color(hex: 0x0E0E0E)
  static let surface1 = Color(hex: 0x121212)
  static let surface2 = Color(hex: 0x1B1B1B)
  static let surface3 = Color(hex: 0x262626)
  static let surface4 = Color(hex: 0x323232)
  static let textPrimary = Color(hex: 0xFFFFFF)
  static let textSecondary = Color(hex: 0xA1A1A8)
  static let textTertiary = Color(hex: 0x6E6E75)
  static let textDisabled = Color(hex: 0x4A4A50)
  static let textInverse = Color(hex: 0x000000)
  static let hairline = Color(hex: 0xFFFFFF12, alpha: true)
  static let safe = Color(hex: 0x34D35A)
  static let safeBackground = Color(hex: 0x34D35A24, alpha: true)
  static let warning = Color(hex: 0xFFB020)
  static let warningBackground = Color(hex: 0xFFB02024, alpha: true)
  static let danger = Color(hex: 0xFF4D4D)
  static let dangerBackground = Color(hex: 0xFF4D4D24, alpha: true)
  static let actionPrimary = Color(hex: 0xFFFFFF)
  static let onPrimary = Color(hex: 0x000000)
  static let actionSecondary = Color(hex: 0x1B1B1B)
  static let onSecondary = Color(hex: 0xFFFFFF)
  static let confirm = Color(hex: 0x34D35A)
  static let onConfirm = Color(hex: 0x000000)
}

enum Radius {
  static let xs: CGFloat = 10
  static let sm: CGFloat = 14
  static let md: CGFloat = 18
  static let lg: CGFloat = 22
  static let xl: CGFloat = 28
}

enum Space {
  static let s1: CGFloat = 4
  static let s2: CGFloat = 8
  static let s3: CGFloat = 12
  static let s4: CGFloat = 16
  static let s5: CGFloat = 20
  static let s6: CGFloat = 24
  static let s8: CGFloat = 32
  static let gutter: CGFloat = 16
  static let sectionGap: CGFloat = 24
}

enum Size {
  static let touchMin: CGFloat = 44
  static let buttonMd: CGFloat = 48
  static let buttonLg: CGFloat = 56
  static let scrim: Double = 0.6
  static let disabledOpacity: Double = 0.35
}

enum Motion {
  static let holdSeconds = Double(HoldGesture.holdMillis) / 1000
  static let reducedSeconds = 0.15
  // spring.smooth and spring.snappy from the motion tokens, as SwiftUI response and damping.
  static let smooth = Animation.interpolatingSpring(mass: 1, stiffness: 320, damping: 32)
  static let snappy = Animation.interpolatingSpring(mass: 1, stiffness: 520, damping: 36)
}
