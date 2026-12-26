package app.vigil.signer.ui

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.RectF
import android.view.View
import app.vigil.signer.logic.Gaze
import app.vigil.signer.logic.GazeLink
import app.vigil.signer.logic.GazeSink
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.random.Random

/** The guardian's expressions, as the kit's numbers: half-width, half-height, smile, worry and gap. */
internal enum class GuardianMood(
  val halfWidth: Float,
  val halfHeight: Float,
  val smile: Float,
  val tilt: Float,
  val gap: Float,
) {
  Idle(1.12f, 2.0f, 0f, 0f, 4.3f),
  Happy(1.3f, 1.75f, 1f, 0f, 4.5f),
  Scan(1.0f, 1.6f, 0f, 0f, 4.1f),
  Warn(1.15f, 1.8f, 0f, 0.55f, 4.4f),
  Alarm(1.5f, 2.3f, 0f, 0f, 4.9f),
  Sleep(1.3f, 0.2f, 0f, 0f, 4.5f),
  Ok(1.3f, 1.75f, 1f, 0f, 4.5f),
  ;

  val color: Int
    get() = when (this) {
      Warn -> Palette.warning
      Alarm -> Palette.danger
      Sleep -> Palette.asleep
      Ok -> Palette.safe
      else -> Palette.textPrimary
    }

  companion object {
    /** The mood a screen names by key; anything unknown is the calm default. */
    fun fromWire(key: String): GuardianMood =
      when (key) {
        "happy" -> Happy
        "scan" -> Scan
        "warn" -> Warn
        "alarm" -> Alarm
        "sleep" -> Sleep
        "ok" -> Ok
        else -> Idle
      }
  }
}

/** Joins the lock screen's password field to the eyes beside it. */
internal val unlockGaze = GazeLink()

/**
 * The guardian's two pill eyes. Every part of an expression sits on its own spring, so moods melt
 * into each other instead of cutting: the shape on bouncy, the gaze on jelly, the lids on the
 * blink spring, and an alarm rings on the shake spring. One unit is a seventh of the height.
 * Decorative: the screen's text always says what the eyes show. A size of zero takes whatever
 * room the parent gives; the eyes keep their proportions either way.
 *
 * As a [GazeSink] the idle eyes can be turned towards a direction and drift back to the middle
 * on their own; that is how the lock screen's eyes follow the password being typed, without the
 * app's JavaScript ever being told.
 */
internal class GuardianView(context: Context, private val widthDp: Int = 0, private val heightDp: Int = 0) :
  View(context),
  GazeSink {
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
  private val carve = Paint(Paint.ANTI_ALIAS_FLAG).apply { xfermode = PorterDuffXfermode(PorterDuff.Mode.CLEAR) }
  private val box = RectF()
  private val path = Path()
  private val reduced = context.reducedMotion()

  private var mood = GuardianMood.Idle
  private val halfWidth = ValueSpring(mood.halfWidth, Springs.bouncy)
  private val halfHeight = ValueSpring(mood.halfHeight, Springs.bouncy)
  private val smile = ValueSpring(mood.smile, Springs.bouncy)
  private val tilt = ValueSpring(mood.tilt, Springs.bouncy)
  private val gap = ValueSpring(mood.gap, Springs.bouncy)
  private val lookX = ValueSpring(0f, Springs.jelly)
  private val lookY = ValueSpring(0f, Springs.jelly)
  private val lid = ValueSpring(0f, Springs.blink)
  private val alarm = ValueSpring(0f, Springs.shake)
  private val tint = ValueSpring(1f, Springs.smooth)
  private var fromColor = mood.color
  private var toColor = mood.color
  private val springs = listOf(halfWidth, halfHeight, smile, tilt, gap, lookX, lookY, lid, alarm, tint)
  private var clock = 0f
  private val loop = FrameLoop(this) { seconds, now ->
    clock = now
    springs.forEach { it.step(seconds) }
    // Idle and sleep breathe and scan looks around, so those keep drawing; every other mood stops at rest.
    mood == GuardianMood.Idle || mood == GuardianMood.Sleep || mood == GuardianMood.Scan || springs.any { it.moving }
  }
  private val blinker = Runnable { blinkAndSchedule() }
  private val driftBack = Runnable { aim(0f, 0f) }

  init {
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    // The carving clears pixels, which needs a layer of its own rather than the window.
    setLayerType(LAYER_TYPE_HARDWARE, null)
  }

  fun setMood(next: GuardianMood) {
    if (next == mood) return
    mood = next
    halfWidth.to(next.halfWidth)
    halfHeight.to(next.halfHeight)
    smile.to(next.smile)
    tilt.to(next.tilt)
    gap.to(next.gap)
    fromColor = currentColor()
    toColor = next.color
    tint.set(0f)
    tint.to(1f)
    lookX.to(0f)
    lookY.to(0f)
    removeCallbacks(driftBack)
    if (next == GuardianMood.Alarm) {
      alarm.set(1f)
      alarm.to(0f)
    }
    // A happy face hops: the eyes rise a little and drop back.
    if ((next == GuardianMood.Happy || next == GuardianMood.Ok) && !reduced) {
      lookY.to(HOP)
      postDelayed({ lookY.to(0f); loop.start() }, HOP_MILLIS)
    }
    if (reduced) springs.forEach { it.settle() } else loop.start()
    invalidate()
  }

  /** Only an idle face looks around; every other mood owns where the eyes are. */
  override fun look(across: Float, down: Float) {
    if (mood != GuardianMood.Idle) return
    aim(across, down)
    removeCallbacks(driftBack)
    postDelayed(driftBack, Gaze.DRIFT_BACK_MILLIS)
  }

  private fun aim(across: Float, down: Float) {
    lookX.to(across.coerceIn(-1f, 1f) * LOOK_REACH_X)
    lookY.to(down.coerceIn(-1f, 1f) * LOOK_REACH_Y)
    // With reduced motion the eyes jump to the new direction instead of travelling there.
    if (reduced) {
      lookX.settle()
      lookY.settle()
    } else {
      loop.start()
    }
    invalidate()
  }

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    if (widthDp > 0 && heightDp > 0) {
      setMeasuredDimension(context.dp(widthDp), context.dp(heightDp))
    } else {
      setMeasuredDimension(
        resolveSize(suggestedMinimumWidth, widthMeasureSpec),
        resolveSize(suggestedMinimumHeight, heightMeasureSpec),
      )
    }
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    if (!reduced) postDelayed(blinker, nextBlink())
  }

  override fun onDetachedFromWindow() {
    removeCallbacks(blinker)
    removeCallbacks(driftBack)
    super.onDetachedFromWindow()
  }

  private fun blinkAndSchedule() {
    // A sleeping face keeps its lids down.
    if (mood != GuardianMood.Sleep) blink()
    if (mood != GuardianMood.Sleep && Random.nextFloat() < DOUBLE_BLINK) postDelayed({ blink() }, DOUBLE_BLINK_GAP)
    postDelayed(blinker, nextBlink())
  }

  // A real blink is about 150 ms: shut fast and reopen at once.
  private fun blink() {
    lid.to(1f)
    loop.start()
    postDelayed({ lid.to(0f); loop.start() }, LID_SHUT_MILLIS)
  }

  private fun nextBlink(): Long = BLINK_EVERY + (Random.nextFloat() * BLINK_SPREAD).toLong()

  private fun currentColor(): Int {
    val t = tint.value.coerceIn(0f, 1f)
    return Color.rgb(
      mix(Color.red(fromColor), Color.red(toColor), t),
      mix(Color.green(fromColor), Color.green(toColor), t),
      mix(Color.blue(fromColor), Color.blue(toColor), t),
    )
  }

  private fun mix(a: Int, b: Int, t: Float): Int = (a + (b - a) * t).toInt()

  override fun onDraw(canvas: Canvas) {
    val w = width.toFloat()
    val h = height.toFloat()
    val unit = min(h / UNITS_HIGH, w / UNITS_WIDE)
    paint.color = currentColor()
    val t = if (reduced) 0f else clock
    val sideways = if (mood == GuardianMood.Scan && !reduced) sin(t * SCAN_SPEED) * SCAN_REACH else lookX.value
    val shake = alarm.value * sin(t * ALARM_SPEED) * ALARM_REACH
    val shut = lid.value.coerceIn(0f, 1f)
    val breathe = if ((mood == GuardianMood.Idle || mood == GuardianMood.Sleep) && !reduced) 1f + BREATH * sin(t * BREATH_SPEED) else 1f
    val rx = halfWidth.value * (1f + LID_WIDEN * shut) * unit
    val ry = max(MIN_HALF_HEIGHT, halfHeight.value * (1f - LID_SQUASH * shut) * breathe) * unit
    val smiling = smile.value.coerceIn(0f, SMILE_MAX)
    val worry = max(0f, tilt.value)
    for (side in intArrayOf(-1, 1)) {
      val cx = w / 2f + (side * gap.value / 2f + sideways + shake) * unit
      val cy = h / 2f + lookY.value * unit
      val save = canvas.save()
      canvas.translate(cx, cy)
      box.set(-rx, -ry, rx, ry)
      val corner = min(rx, ry)
      canvas.drawRoundRect(box, corner, corner, paint)
      if (smiling > SMALL) {
        // The happy arch: an ellipse rises from below and eats the bottom of the eye.
        val ery = ry * ARCH_HEIGHT
        val erx = rx * ARCH_WIDTH
        val below = ry + ery + ARCH_CLEAR
        val ecy = below + (ry * ARCH_TOP - below) * smiling
        box.set(-erx, ecy - ery, erx, ecy + ery)
        canvas.drawOval(box, carve)
      }
      if (worry > SMALL) {
        // Worry slices the top, lower on the outer side.
        val y0 = -ry + worry * ry * WORRY_DEPTH
        val cc = worry * rx * WORRY_SLANT
        path.reset()
        path.moveTo(-rx - ARCH_CLEAR, -ry - ARCH_CLEAR)
        path.lineTo(rx + ARCH_CLEAR, -ry - ARCH_CLEAR)
        path.lineTo(rx + ARCH_CLEAR, y0 + side * cc)
        path.lineTo(-rx - ARCH_CLEAR, y0 - side * cc)
        path.close()
        canvas.drawPath(path, carve)
      }
      canvas.restoreToCount(save)
    }
  }

  private companion object {
    const val UNITS_HIGH = 7f
    const val UNITS_WIDE = 13f
    const val HOP = -0.35f
    const val HOP_MILLIS = 380L
    const val LID_SHUT_MILLIS = 90L
    const val BLINK_EVERY = 2_400L
    const val BLINK_SPREAD = 3_400f
    const val DOUBLE_BLINK = 0.22f
    const val DOUBLE_BLINK_GAP = 240L
    // The farthest the eyes travel from the middle, in units: a little over one sideways, half down.
    const val LOOK_REACH_X = 1.1f
    const val LOOK_REACH_Y = 0.6f
    const val SCAN_SPEED = 2.4f
    const val SCAN_REACH = 1.2f
    const val ALARM_SPEED = 55f
    const val ALARM_REACH = 0.5f
    const val BREATH = 0.03f
    const val BREATH_SPEED = 1.7f
    const val LID_WIDEN = 0.14f
    const val LID_SQUASH = 0.9f
    const val MIN_HALF_HEIGHT = 0.16f
    const val SMILE_MAX = 1.2f
    const val SMALL = 0.01f
    const val ARCH_HEIGHT = 0.85f
    const val ARCH_WIDTH = 1.25f
    const val ARCH_TOP = 0.7f
    const val ARCH_CLEAR = 3f
    const val WORRY_DEPTH = 0.55f
    const val WORRY_SLANT = 0.95f
  }
}
