package app.vigil.signer.ui

import android.graphics.Color

// Values from design-system/tokens.json, the source of the app's generated theme. A test keeps
// every literal here in step with that file. Views use these names, never raw values.
internal object Palette {
  val canvas = Color.parseColor("#000000")
  val sheet = Color.parseColor("#0E0E0E")
  val surface1 = Color.parseColor("#121212")
  val surface2 = Color.parseColor("#1B1B1B")
  val surface3 = Color.parseColor("#262626")
  val surface4 = Color.parseColor("#323232")
  val textPrimary = Color.parseColor("#FFFFFF")
  val textSecondary = Color.parseColor("#A1A1A8")
  val textTertiary = Color.parseColor("#6E6E75")
  val textInverse = Color.parseColor("#000000")
  val hairline = Color.parseColor("#12FFFFFF")
  val safe = Color.parseColor("#34D35A")
  val safeBackground = Color.parseColor("#2434D35A")
  val warning = Color.parseColor("#FFB020")
  val warningBackground = Color.parseColor("#24FFB020")
  val danger = Color.parseColor("#FF4D4D")
  val dangerBackground = Color.parseColor("#24FF4D4D")
  val actionPrimary = Color.parseColor("#FFFFFF")
  val onPrimary = Color.parseColor("#000000")
  val actionSecondary = Color.parseColor("#1B1B1B")
  val onSecondary = Color.parseColor("#FFFFFF")
  val confirm = Color.parseColor("#34D35A")
  val onConfirm = Color.parseColor("#000000")
}

internal object Radius {
  const val XS = 10
  const val SM = 14
  const val MD = 18
  const val LG = 22
  const val XL = 28
}

internal object Space {
  const val S1 = 4
  const val S2 = 8
  const val S3 = 12
  const val S4 = 16
  const val S5 = 20
  const val S6 = 24
  const val S8 = 32
  const val GUTTER = 16
  const val SECTION_GAP = 24
}

internal object Sizes {
  const val TOUCH_MIN = 48
  const val BUTTON_MD = 48
  const val BUTTON_LG = 56
  const val DISABLED_ALPHA = 0.35f
  const val SCRIM_ALPHA = 0.6f
}

/** One spring from the motion tokens, as the stiffness and damping ratio Android's SpringForce takes. */
internal data class Spring(val stiffness: Float, val damping: Float) {
  val dampingRatio: Float
    get() = damping / (2f * kotlin.math.sqrt(stiffness))
}

internal object Springs {
  val snappy = Spring(520f, 36f)
  val smooth = Spring(320f, 32f)
  val bouncy = Spring(420f, 20f)
  const val REDUCED_FADE_MILLIS = 150L
}
