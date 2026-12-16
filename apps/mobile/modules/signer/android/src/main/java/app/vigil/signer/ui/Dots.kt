package app.vigil.signer.ui

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.view.View
import kotlin.math.PI
import kotlin.math.atan2
import kotlin.math.exp
import kotlin.math.hypot
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin

/** What a dot matrix shows. The moving ones animate on their own; the rest are still marks. */
internal enum class DotPattern(val moves: Boolean) {
  Scan(true), Pulse(true), Spin(true), Ring(false), Check(false), Bang(false), Cross(false), Off(false),
}

/**
 * The kit's dot matrix: an n by n grid clipped to a circle, each dot as bright as the pattern says
 * at that spot. Coordinates run from -1 to 1. Kept apart from the view so the marks are tested.
 */
internal object DotField {
  fun brightness(pattern: DotPattern, x: Float, y: Float, seconds: Float, progress: Float): Float =
    when (pattern) {
      DotPattern.Pulse -> 0.5f + 0.5f * sin(seconds * 4f - hypot(x, y) * 6f)
      DotPattern.Scan -> {
        val d = y - sin(seconds * 3.2f) * 1.15f
        exp(-d * d * 12f)
      }
      DotPattern.Spin -> {
        val r = hypot(x, y)
        if (r < 0.45f || r > 1.05f) {
          0f
        } else {
          var d = (seconds * 7f - atan2(y, x)) % TAU
          if (d < 0) d += TAU
          if (d < 2.4f) 1f - d / 2.4f else 0f
        }
      }
      DotPattern.Ring -> {
        val r = hypot(x, y)
        if (r < 0.58f) 0f else if (((atan2(x, -y) / TAU) + 1f) % 1f <= progress) 1f else 0f
      }
      DotPattern.Check -> if (min(segment(x, y, -0.62f, 0.02f, -0.16f, 0.46f), segment(x, y, -0.16f, 0.46f, 0.62f, -0.48f)) < 0.21f) 1f else 0f
      DotPattern.Cross -> if (segment(x, y, -0.55f, -0.55f, 0.55f, 0.55f) < 0.21f || segment(x, y, -0.55f, 0.55f, 0.55f, -0.55f) < 0.21f) 1f else 0f
      DotPattern.Bang -> if (segment(x, y, 0f, -0.7f, 0f, 0.2f) < 0.2f || hypot(x, y - 0.62f) < 0.2f) 1f else 0f
      DotPattern.Off -> 0f
    }

  private fun segment(px: Float, py: Float, ax: Float, ay: Float, bx: Float, by: Float): Float {
    val dx = bx - ax
    val dy = by - ay
    val t = (((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)).coerceIn(0f, 1f)
    return hypot(px - ax - t * dx, py - ay - t * dy)
  }

  const val TAU = (2 * PI).toFloat()
}

/**
 * A dot matrix that morphs between patterns the way the kit does: each dot eases from what it
 * showed to the new pattern over 280 ms, the outer dots a little later than the centre, so the
 * change ripples outwards. Decorative: the text next to it says the same thing.
 */
internal class DotsView(
  context: Context,
  private val count: Int,
  color: Int,
  private val floor: Float = DEFAULT_FLOOR,
  pattern: DotPattern = DotPattern.Off,
) : View(context) {
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { this.color = color }
  private val points = buildList {
    for (i in 0 until count) for (j in 0 until count) {
      val x = i / (count - 1f) * 2f - 1f
      val y = j / (count - 1f) * 2f - 1f
      if (x * x + y * y <= CIRCLE) add(Dot(x, y))
    }
  }
  private val loop = FrameLoop(this) { _, _ -> animating() }
  private var changedAt: Long? = null
  private val reduced = context.reducedMotion()

  var pattern: DotPattern = pattern
    set(value) {
      if (value == field) return
      points.forEach { it.from = it.shown }
      changedAt = System.nanoTime()
      field = value
      loop.start()
      invalidate()
    }

  var color: Int
    get() = paint.color
    set(value) {
      paint.color = value
      invalidate()
    }

  /** For the ring: how much of it is filled, 0 to 1. */
  var progress: Float = 0f
    set(value) {
      field = value
      invalidate()
    }

  init {
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
  }

  private fun animating(): Boolean {
    val since = changedAt?.let { (System.nanoTime() - it) / NANOS_PER_MS } ?: 0f
    if (since > SETTLE_MS) changedAt = null
    return !reduced && (pattern.moves || changedAt != null)
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    loop.start()
  }

  override fun onDraw(canvas: Canvas) {
    val size = min(width, height).toFloat()
    val step = size / count
    val radius = step * DOT_RADIUS
    // A still frame under reduced motion: the moving patterns are drawn at rest.
    val seconds = if (reduced) 0f else System.nanoTime() / NANOS_PER_S
    val since = changedAt?.let { (System.nanoTime() - it) / NANOS_PER_MS }
    for (dot in points) {
      var v = DotField.brightness(pattern, dot.x, dot.y, seconds, progress).coerceIn(0f, 1f)
      if (since != null && !reduced) {
        val k = (since - dot.r * RIPPLE_MS) / MORPH_MS
        if (k < 1f) {
          val eased = if (k < 0f) 0f else 1f - (1f - k).pow(3)
          v = dot.from + (v - dot.from) * eased
        }
      }
      dot.shown = v
      val cx = (dot.x + 1f) / 2f * (size - step) + step / 2f
      val cy = (dot.y + 1f) / 2f * (size - step) + step / 2f
      // Large matrices get a faint halo around their bright dots, as the kit draws them.
      if (v > HALO_FROM && size > context.dp(HALO_MIN_DP)) {
        paint.alpha = (v * HALO_ALPHA * OPAQUE).toInt()
        canvas.drawCircle(cx, cy, radius * HALO_SCALE, paint)
      }
      paint.alpha = ((floor + (1f - floor) * v) * OPAQUE).toInt()
      canvas.drawCircle(cx, cy, radius * (MIN_SCALE + (1f - MIN_SCALE) * v), paint)
    }
    paint.alpha = OPAQUE.toInt()
  }

  private class Dot(val x: Float, val y: Float) {
    val r: Float = hypot(x, y)
    var from = 0f
    var shown = 0f
  }

  private companion object {
    const val DEFAULT_FLOOR = 0.1f
    const val CIRCLE = 1.12f
    const val DOT_RADIUS = 0.34f
    const val MIN_SCALE = 0.7f
    const val HALO_FROM = 0.45f
    const val HALO_ALPHA = 0.16f
    const val HALO_SCALE = 2.1f
    const val HALO_MIN_DP = 40
    const val RIPPLE_MS = 200f
    const val MORPH_MS = 280f
    const val SETTLE_MS = 900f
    const val NANOS_PER_MS = 1_000_000f
    const val NANOS_PER_S = 1_000_000_000f
    const val OPAQUE = 255f
  }
}
