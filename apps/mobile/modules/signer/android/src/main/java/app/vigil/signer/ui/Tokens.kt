package app.vigil.signer.ui

import android.graphics.Color

// Generated from design-system/tokens.json by apps/mobile/scripts/generate-theme.mjs.
// Do not edit by hand: change the tokens and run the script again.

internal object Palette {
  val canvas = Color.parseColor("#000000")
  val sheet = Color.parseColor("#0E0E0E")
  val surface1 = Color.parseColor("#121212")
  val surface2 = Color.parseColor("#1B1B1B")
  val surface3 = Color.parseColor("#262626")
  val surface4 = Color.parseColor("#323232")
  val dialog = Color.parseColor("#1C1C1E")
  val dialogMaterial = Color.parseColor("#232323")
  val snackbar = Color.parseColor("#2B2B2B")
  val navigation = Color.parseColor("#141414")
  val island = Color.parseColor("#000000")
  val indicator = Color.parseColor("#29FFFFFF")
  val tabBar = Color.parseColor("#4D262628")
  val tabThumb = Color.parseColor("#21FFFFFF")
  val glass = Color.parseColor("#8C2C2C2E")
  val textPrimary = Color.parseColor("#FFFFFF")
  val textTabInactive = Color.parseColor("#9EFFFFFF")
  val textSecondary = Color.parseColor("#A1A1A8")
  val textTertiary = Color.parseColor("#6E6E75")
  val textDisabled = Color.parseColor("#4A4A50")
  val textInverse = Color.parseColor("#000000")
  val textLink = Color.parseColor("#9EC1FF")
  val hairline = Color.parseColor("#12FFFFFF")
  val borderGlass = Color.parseColor("#1AFFFFFF")
  val borderControl = Color.parseColor("#6E6E75")
  val safe = Color.parseColor("#34D35A")
  val safeBackground = Color.parseColor("#2434D35A")
  val warning = Color.parseColor("#FFB020")
  val warningBackground = Color.parseColor("#24FFB020")
  val warningText = Color.parseColor("#E8C277")
  val danger = Color.parseColor("#FF4D4D")
  val dangerBackground = Color.parseColor("#24FF4D4D")
  val dangerText = Color.parseColor("#F2A3A3")
  val info = Color.parseColor("#4C8DFF")
  val asleep = Color.parseColor("#8A8A90")
  val actionPrimary = Color.parseColor("#FFFFFF")
  val onPrimary = Color.parseColor("#000000")
  val actionSecondary = Color.parseColor("#1B1B1B")
  val onSecondary = Color.parseColor("#FFFFFF")
  val destructive = Color.parseColor("#FF4D4D")
  val onDestructive = Color.parseColor("#FFFFFF")
  val confirm = Color.parseColor("#34D35A")
  val onConfirm = Color.parseColor("#000000")
}

internal object Radius {
  const val XS = 10
  const val SM = 14
  const val CELL = 16
  const val MD = 18
  const val LG = 22
  const val TILE = 24
  const val HERO = 26
  const val XL = 28
  const val PLATE = 36
  const val ROW = 20
  const val SNACKBAR = 16
  const val DIALOG = 30
  const val TAB_THUMB = 27
  const val QR_SM = 30
  const val SKELETON = 8
  const val FULL = 9999
}

internal object Space {
  const val S0 = 0
  const val S0_5 = 2
  const val S0_75 = 3
  const val S1 = 4
  const val S1_25 = 5
  const val S1_5 = 6
  const val S1_75 = 7
  const val S2 = 8
  const val S2_5 = 10
  const val S3 = 12
  const val S3_5 = 14
  const val S4 = 16
  const val S4_5 = 18
  const val S5 = 20
  const val S6 = 24
  const val S8 = 32
  const val S10 = 40
  const val S12 = 48
  const val GUTTER = 16
  const val SECTION_GAP = 24
}

internal object Sizes {
  const val TOUCH_MIN = 48
  const val BUTTON_LG = 56
  const val BUTTON_MD = 48
  const val BUTTON_SM = 36
  const val ROW_MIN = 60
  const val ICON_SM = 18
  const val ICON_BASE = 24
  const val ICON_MD = 22
  const val ICON_LG = 26
  const val AVATAR_TOKEN = 40
  const val AVATAR_CHAIN_BADGE = 16
  const val FIELD_MIN = 52
  const val ICON_FIELD = 20
  const val FIELD_PILL = 58
  const val BIO_PLATE_SM = 60
  const val BIO_PLATE = 74
  const val SHEET_HANDLE_WIDTH = 38
  const val SHEET_HANDLE_HEIGHT = 5
  const val CHECKBOX = 26
  const val ACTION_TILE = 72
  const val QR_CODE_SM = 196
  const val SHEET_BOTTOM = 40
  const val SHEET_BOTTOM_SM = 28
  const val QR_CODE = 228
  const val SCAN_FRAME = 240
  const val FRAME_DOT_WIDTH = 22
  const val CHART_HEIGHT = 200
  const val STATUS_BAR_ANDROID = 40
  const val STATUS_BAR_IOS = 54
  const val TAB_BAR = 64
  const val NAV_BAR = 72
  const val GUARD_PILL = 30
  const val GUARDIAN_BADGE = 26
  const val GUARDIAN_SM = 56
  const val GUARDIAN_COMPACT = 132
  const val GUARDIAN_MD = 96
  const val GUARDIAN_SHEET = 120
  const val GUARDIAN_LG = 168
  const val GUARDIAN_XL = 200
  const val GUARDIAN_HERO = 240
  const val ICON_XL = 56
  const val ICON_PLATE = 112
  const val WALLET_CHIP = 30
  const val TAG = 22
  const val TAB_BAR_OFFSET = 28
  const val TAB_FADE = 170
  const val ICON_BIO = 28
  const val DISABLED_ALPHA = 0.35f
  const val SCRIM_ALPHA = 0.5f
  const val DIMMED_ALPHA = 0.6f
}

internal object Press {
  const val SCALE_MIN = 0.94f
  const val SCALE_MAX = 0.985f
}

/** A text style from the type scale. Sizes are sp, so they follow the system font scale. */
internal data class TypeStyle(
  val size: Float,
  val weight: Int,
  val lineHeight: Float,
  /** In em, as in the tokens; TextView.setLetterSpacing takes the same unit. */
  val letterSpacing: Float,
)

/** One spring from the motion tokens, as the stiffness and damping ratio Android's SpringForce takes. */
internal data class Spring(val stiffness: Float, val damping: Float, val mass: Float = 1f) {
  /** SpringForce assumes a unit mass, so a heavier spring is the same one with its stiffness divided by the mass. */
  val forceStiffness: Float
    get() = stiffness / mass

  val dampingRatio: Float
    get() = damping / (2f * kotlin.math.sqrt(stiffness * mass))
}

/** The typeface of the type scale, as the font files the app bundles: one file per weight. */
internal object Fonts {
  const val FAMILY = "Geist"
  val files = mapOf(400 to "fonts/Geist-Regular.ttf", 500 to "fonts/Geist-Medium.ttf", 600 to "fonts/Geist-SemiBold.ttf")
}

internal object Typography {
  val displayLg = TypeStyle(52f, 600, 56f, -0.05f)
  val displayMd = TypeStyle(40f, 600, 42f, -0.045f)
  val display = TypeStyle(44f, 600, 48f, -0.045f)
  val displaySm = TypeStyle(34f, 600, 36f, -0.045f)
  val titleSm = TypeStyle(24f, 600, 29f, -0.035f)
  val title1 = TypeStyle(28f, 600, 34f, -0.035f)
  val pageTitle = TypeStyle(30f, 600, 39f, -0.04f)
  val pageTitleSm = TypeStyle(28f, 600, 36f, -0.04f)
  val title2 = TypeStyle(22f, 600, 28f, -0.03f)
  val sheetTitle = TypeStyle(19f, 600, 24f, -0.025f)
  val title3 = TypeStyle(18f, 600, 24f, -0.01f)
  val headline = TypeStyle(17f, 600, 22f, -0.015f)
  val body = TypeStyle(16f, 400, 22f, -0.01f)
  val itemTitle = TypeStyle(15.5f, 600, 22f, -0.015f)
  val rowTitle = TypeStyle(16.5f, 500, 23f, -0.015f)
  val callout = TypeStyle(15f, 400, 20f, -0.01f)
  val lead = TypeStyle(16f, 400, 23f, -0.01f)
  val sub = TypeStyle(15f, 400, 22f, -0.01f)
  val message = TypeStyle(14.5f, 400, 21f, -0.01f)
  val subhead = TypeStyle(14f, 400, 20f, -0.01f)
  val detail = TypeStyle(13.5f, 400, 19f, -0.01f)
  val footnote = TypeStyle(13f, 400, 18f, -0.01f)
  val caption = TypeStyle(12f, 400, 16f, -0.01f)
  val tokenAmount = TypeStyle(34f, 600, 39f, -0.04f)
  val amountEntrySm = TypeStyle(50f, 600, 53f, -0.05f)
  val amountEntry = TypeStyle(64f, 600, 67f, -0.05f)
  val address = TypeStyle(17f, 500, 22f, -0.01f)
  val addressSm = TypeStyle(15.5f, 500, 20f, -0.01f)
  val label = TypeStyle(12.5f, 400, 17f, -0.01f)
  val tag = TypeStyle(11.5f, 600, 16f, -0.01f)
}

internal object Durations {
  const val FADE_MILLIS = 160L
  const val CROSSFADE_MILLIS = 200L
  const val HOLD_TO_CONFIRM_MILLIS = 1200L
  const val TOAST_CAPSULE_MILLIS = 2600L
  const val TOAST_SNACKBAR_MILLIS = 3400L
  const val REDUCED_MILLIS = 150L
}

internal object Springs {
  val snappy = Spring(520f, 36f, 1f)
  val smooth = Spring(320f, 32f, 1f)
  val bouncy = Spring(420f, 20f, 1f)
  val gentle = Spring(170f, 24f, 1f)
  val jelly = Spring(300f, 15f, 1f)
  val stretchLead = Spring(620f, 34f, 1f)
  val stretchTrail = Spring(260f, 24f, 1f)
  val heavy = Spring(220f, 30f, 1.6f)
  val shakeField = Spring(900f, 14f, 1f)
  val shakePin = Spring(1000f, 12f, 1f)
  val blink = Spring(1100f, 42f, 1f)
  val shake = Spring(700f, 7f, 1f)
  const val REDUCED_FADE_MILLIS = Durations.REDUCED_MILLIS
}
