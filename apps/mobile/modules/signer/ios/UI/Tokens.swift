import SwiftUI
import UIKit

// Generated from design-system/tokens.json by apps/mobile/scripts/generate-theme.mjs.
// Do not edit by hand: change the tokens and run the script again.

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
  static let dialog = Color(hex: 0x1C1C1E)
  static let dialogMaterial = Color(hex: 0x232323)
  static let snackbar = Color(hex: 0x2B2B2B)
  static let navigation = Color(hex: 0x141414)
  static let island = Color(hex: 0x000000)
  static let indicator = Color(hex: 0xFFFFFF29, alpha: true)
  static let tabBar = Color(hex: 0x2626284D, alpha: true)
  static let tabThumb = Color(hex: 0xFFFFFF21, alpha: true)
  static let glass = Color(hex: 0x2C2C2E8C, alpha: true)
  static let textPrimary = Color(hex: 0xFFFFFF)
  static let textTabInactive = Color(hex: 0xFFFFFF9E, alpha: true)
  static let textSecondary = Color(hex: 0xA1A1A8)
  static let textTertiary = Color(hex: 0x6E6E75)
  static let textDisabled = Color(hex: 0x4A4A50)
  static let textInverse = Color(hex: 0x000000)
  static let textLink = Color(hex: 0x9EC1FF)
  static let hairline = Color(hex: 0xFFFFFF12, alpha: true)
  static let borderGlass = Color(hex: 0xFFFFFF1A, alpha: true)
  static let borderControl = Color(hex: 0x6E6E75)
  static let safe = Color(hex: 0x34D35A)
  static let safeBackground = Color(hex: 0x34D35A24, alpha: true)
  static let warning = Color(hex: 0xFFB020)
  static let warningBackground = Color(hex: 0xFFB02024, alpha: true)
  static let warningText = Color(hex: 0xE8C277)
  static let danger = Color(hex: 0xFF4D4D)
  static let dangerBackground = Color(hex: 0xFF4D4D24, alpha: true)
  static let dangerText = Color(hex: 0xF2A3A3)
  static let info = Color(hex: 0x4C8DFF)
  static let asleep = Color(hex: 0x8A8A90)
  static let actionPrimary = Color(hex: 0xFFFFFF)
  static let onPrimary = Color(hex: 0x000000)
  static let actionSecondary = Color(hex: 0x1B1B1B)
  static let onSecondary = Color(hex: 0xFFFFFF)
  static let destructive = Color(hex: 0xFF4D4D)
  static let onDestructive = Color(hex: 0xFFFFFF)
  static let confirm = Color(hex: 0x34D35A)
  static let onConfirm = Color(hex: 0x000000)
}

enum Radius {
  static let xs: CGFloat = 10
  static let sm: CGFloat = 14
  static let cell: CGFloat = 16
  static let md: CGFloat = 18
  static let lg: CGFloat = 22
  static let tile: CGFloat = 24
  static let hero: CGFloat = 26
  static let xl: CGFloat = 28
  static let plate: CGFloat = 36
  static let row: CGFloat = 20
  static let snackbar: CGFloat = 16
  static let dialog: CGFloat = 30
  static let tabThumb: CGFloat = 27
  static let qrSm: CGFloat = 30
  static let skeleton: CGFloat = 8
  static let full: CGFloat = 9999
}

enum Space {
  static let s0: CGFloat = 0
  static let s0_5: CGFloat = 2
  static let s0_75: CGFloat = 3
  static let s1: CGFloat = 4
  static let s1_25: CGFloat = 5
  static let s1_5: CGFloat = 6
  static let s1_75: CGFloat = 7
  static let s2: CGFloat = 8
  static let s2_5: CGFloat = 10
  static let s3: CGFloat = 12
  static let s3_5: CGFloat = 14
  static let s4: CGFloat = 16
  static let s4_5: CGFloat = 18
  static let s5: CGFloat = 20
  static let s6: CGFloat = 24
  static let s8: CGFloat = 32
  static let s10: CGFloat = 40
  static let s12: CGFloat = 48
  static let gutter: CGFloat = 16
  static let sectionGap: CGFloat = 24
}

enum Size {
  static let touchMin: CGFloat = 44
  static let buttonLg: CGFloat = 56
  static let buttonMd: CGFloat = 48
  static let buttonSm: CGFloat = 36
  static let rowMin: CGFloat = 60
  static let iconSm: CGFloat = 18
  static let iconBase: CGFloat = 24
  static let iconMd: CGFloat = 22
  static let iconLg: CGFloat = 26
  static let avatarToken: CGFloat = 40
  static let avatarChainBadge: CGFloat = 16
  static let fieldMin: CGFloat = 52
  static let iconField: CGFloat = 20
  static let fieldPill: CGFloat = 58
  static let bioPlateSm: CGFloat = 60
  static let bioPlate: CGFloat = 74
  static let sheetHandleWidth: CGFloat = 38
  static let sheetHandleHeight: CGFloat = 5
  static let checkbox: CGFloat = 26
  static let actionTile: CGFloat = 72
  static let qrCodeSm: CGFloat = 196
  static let sheetBottom: CGFloat = 40
  static let sheetBottomSm: CGFloat = 28
  static let qrCode: CGFloat = 228
  static let scanFrame: CGFloat = 240
  static let frameDotWidth: CGFloat = 22
  static let chartHeight: CGFloat = 200
  static let statusBarAndroid: CGFloat = 40
  static let statusBarIos: CGFloat = 54
  static let tabBar: CGFloat = 64
  static let navBar: CGFloat = 72
  static let guardPill: CGFloat = 30
  static let guardianBadge: CGFloat = 26
  static let guardianSm: CGFloat = 56
  static let guardianCompact: CGFloat = 132
  static let guardianMd: CGFloat = 96
  static let guardianSheet: CGFloat = 120
  static let guardianLg: CGFloat = 168
  static let guardianXl: CGFloat = 200
  static let guardianHero: CGFloat = 240
  static let iconXl: CGFloat = 56
  static let iconPlate: CGFloat = 112
  static let walletChip: CGFloat = 30
  static let tag: CGFloat = 22
  static let tabBarOffset: CGFloat = 28
  static let tabFade: CGFloat = 170
  static let iconBio: CGFloat = 28
  static let disabledOpacity: Double = 0.35
  static let scrim: Double = 0.5
  static let dimmedOpacity: Double = 0.6
}

enum Press {
  static let scaleMin: CGFloat = 0.94
  static let scaleMax: CGFloat = 0.985
}

/// The typeface of the type scale, by the PostScript names of the font files the app bundles.
enum Fonts {
  static let family = "Geist"
  static let names: [UIFont.Weight: String] = [.regular: "Geist-Regular", .medium: "Geist-Medium", .semibold: "Geist-SemiBold"]

  /// The bundled face for a weight, or the system face when the file is not in the app.
  static func face(size: CGFloat, weight: UIFont.Weight) -> UIFont {
    names[weight].flatMap { UIFont(name: $0, size: size) } ?? .systemFont(ofSize: size, weight: weight)
  }
}

/// A text style from the type scale. `size` is the design size at the default text size; the
/// text style makes it follow the user's Dynamic Type setting.
struct TypeStyle {
  let size: CGFloat
  let weight: UIFont.Weight
  let lineHeight: CGFloat
  /// In em, as in the tokens.
  let letterSpacing: CGFloat
  let textStyle: UIFont.TextStyle

  private var metrics: UIFontMetrics { UIFontMetrics(forTextStyle: textStyle) }

  var uiFont: UIFont { metrics.scaledFont(for: Fonts.face(size: size, weight: weight)) }
  var font: Font { Font(uiFont as CTFont) }
  var scaledLineHeight: CGFloat { metrics.scaledValue(for: lineHeight) }
  var kern: CGFloat { letterSpacing * uiFont.pointSize }
}

enum Typography {
  static let displayLg = TypeStyle(size: 52, weight: .semibold, lineHeight: 56, letterSpacing: -0.05, textStyle: .largeTitle)
  static let displayMd = TypeStyle(size: 40, weight: .semibold, lineHeight: 42, letterSpacing: -0.045, textStyle: .largeTitle)
  static let display = TypeStyle(size: 44, weight: .semibold, lineHeight: 48, letterSpacing: -0.045, textStyle: .largeTitle)
  static let displaySm = TypeStyle(size: 34, weight: .semibold, lineHeight: 36, letterSpacing: -0.045, textStyle: .largeTitle)
  static let titleSm = TypeStyle(size: 24, weight: .semibold, lineHeight: 29, letterSpacing: -0.035, textStyle: .title2)
  static let title1 = TypeStyle(size: 28, weight: .semibold, lineHeight: 34, letterSpacing: -0.035, textStyle: .title1)
  static let pageTitle = TypeStyle(size: 30, weight: .semibold, lineHeight: 39, letterSpacing: -0.04, textStyle: .title1)
  static let pageTitleSm = TypeStyle(size: 28, weight: .semibold, lineHeight: 36, letterSpacing: -0.04, textStyle: .title1)
  static let title2 = TypeStyle(size: 22, weight: .semibold, lineHeight: 28, letterSpacing: -0.03, textStyle: .title2)
  static let sheetTitle = TypeStyle(size: 19, weight: .semibold, lineHeight: 24, letterSpacing: -0.025, textStyle: .title3)
  static let title3 = TypeStyle(size: 18, weight: .semibold, lineHeight: 24, letterSpacing: -0.01, textStyle: .title3)
  static let headline = TypeStyle(size: 17, weight: .semibold, lineHeight: 22, letterSpacing: -0.015, textStyle: .headline)
  static let body = TypeStyle(size: 16, weight: .regular, lineHeight: 22, letterSpacing: -0.01, textStyle: .body)
  static let itemTitle = TypeStyle(size: 15.5, weight: .semibold, lineHeight: 22, letterSpacing: -0.015, textStyle: .callout)
  static let rowTitle = TypeStyle(size: 16.5, weight: .medium, lineHeight: 23, letterSpacing: -0.015, textStyle: .headline)
  static let callout = TypeStyle(size: 15, weight: .regular, lineHeight: 20, letterSpacing: -0.01, textStyle: .callout)
  static let lead = TypeStyle(size: 16, weight: .regular, lineHeight: 23, letterSpacing: -0.01, textStyle: .callout)
  static let sub = TypeStyle(size: 15, weight: .regular, lineHeight: 22, letterSpacing: -0.01, textStyle: .subheadline)
  static let message = TypeStyle(size: 14.5, weight: .regular, lineHeight: 21, letterSpacing: -0.01, textStyle: .subheadline)
  static let subhead = TypeStyle(size: 14, weight: .regular, lineHeight: 20, letterSpacing: -0.01, textStyle: .subheadline)
  static let detail = TypeStyle(size: 13.5, weight: .regular, lineHeight: 19, letterSpacing: -0.01, textStyle: .footnote)
  static let footnote = TypeStyle(size: 13, weight: .regular, lineHeight: 18, letterSpacing: -0.01, textStyle: .footnote)
  static let caption = TypeStyle(size: 12, weight: .regular, lineHeight: 16, letterSpacing: -0.01, textStyle: .caption1)
  static let tokenAmount = TypeStyle(size: 34, weight: .semibold, lineHeight: 39, letterSpacing: -0.04, textStyle: .largeTitle)
  static let amountEntrySm = TypeStyle(size: 50, weight: .semibold, lineHeight: 53, letterSpacing: -0.05, textStyle: .largeTitle)
  static let amountEntry = TypeStyle(size: 64, weight: .semibold, lineHeight: 67, letterSpacing: -0.05, textStyle: .largeTitle)
  static let address = TypeStyle(size: 17, weight: .medium, lineHeight: 22, letterSpacing: -0.01, textStyle: .headline)
  static let addressSm = TypeStyle(size: 15.5, weight: .medium, lineHeight: 20, letterSpacing: -0.01, textStyle: .callout)
  static let label = TypeStyle(size: 12.5, weight: .regular, lineHeight: 17, letterSpacing: -0.01, textStyle: .footnote)
  static let tag = TypeStyle(size: 11.5, weight: .semibold, lineHeight: 16, letterSpacing: -0.01, textStyle: .caption1)
}

enum Motion {
  static let fadeSeconds = 0.16
  static let crossfadeSeconds = 0.2
  static let reducedSeconds = 0.15
  static let holdSeconds = 1.2
  static let toastCapsuleSeconds = 2.6
  static let toastSnackbarSeconds = 3.4
  static let snappy = Animation.interpolatingSpring(mass: 1, stiffness: 520, damping: 36)
  static let smooth = Animation.interpolatingSpring(mass: 1, stiffness: 320, damping: 32)
  static let bouncy = Animation.interpolatingSpring(mass: 1, stiffness: 420, damping: 20)
  static let gentle = Animation.interpolatingSpring(mass: 1, stiffness: 170, damping: 24)
  static let jelly = Animation.interpolatingSpring(mass: 1, stiffness: 300, damping: 15)
  static let stretchLead = Animation.interpolatingSpring(mass: 1, stiffness: 620, damping: 34)
  static let stretchTrail = Animation.interpolatingSpring(mass: 1, stiffness: 260, damping: 24)
  static let heavy = Animation.interpolatingSpring(mass: 1.6, stiffness: 220, damping: 30)
  static let shakeField = Animation.interpolatingSpring(mass: 1, stiffness: 900, damping: 14)
  static let shakePin = Animation.interpolatingSpring(mass: 1, stiffness: 1000, damping: 12)
  static let blink = Animation.interpolatingSpring(mass: 1, stiffness: 1100, damping: 42)
  static let shake = Animation.interpolatingSpring(mass: 1, stiffness: 700, damping: 7)
}
