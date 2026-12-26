package app.vigil.signer.ui

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorFilter
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.RectF
import android.graphics.drawable.Drawable
import android.os.SystemClock
import android.util.TypedValue
import android.view.Choreographer
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.view.ViewCompat
import androidx.dynamicanimation.animation.DynamicAnimation
import app.vigil.signer.logic.HoldGesture
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.sin
import kotlin.random.Random

/** The two looks of the hold control: white for a clear request, red for one that needs a second thought. */
internal enum class HoldKind(val fill: () -> Int, val ink: () -> Int, val shade: Int) {
  Primary({ Palette.actionPrimary }, { Palette.onPrimary }, PRIMARY_SHADE),
  Danger({ Palette.destructive }, { Palette.onDestructive }, DANGER_SHADE),
}

// The bar that runs across the pill is a shade of black over the button's own colour, as in the kit.
private const val PRIMARY_SHADE = 0x1A000000
private const val DANGER_SHADE = 0x2E000000

/**
 * Hold to confirm, as the kit draws it: a pill with a ring of dots and a label. Progress is linear
 * because it is a timer. While the finger is down the label reads "Keep holding", a bar runs
 * across the pill and the ring fills; a release before the end springs both back on the smooth
 * spring. At the end the ring turns into a check, the label says it is done, the pill pops on the
 * bouncy spring and a success haptic plays. A screen reader, Switch Access or Voice Access cannot
 * hold, so the sheet swaps this for a two-step button, and until it has, the "Sign" action and a
 * plain click both go to [onAssistiveSign].
 */
internal class HoldButton(
  context: Context,
  private val label: String,
  durationMillis: Long = HoldGesture.HOLD_MILLIS,
  private val onAssistiveSign: () -> Unit,
  private val kind: HoldKind = HoldKind.Primary,
  private val busyLabel: String = Copy.KEEP_HOLDING,
  private val doneLabel: String = label,
  private val onCompleted: () -> Unit,
) : FrameLayout(context) {
  private val gesture = HoldGesture(durationMillis)
  private val reduced = context.reducedMotion()
  private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = kind.shade }
  private val pill = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = kind.fill() }
  private val bounds = RectF()
  private val clip = Path()
  private val ring = DotsView(context, RING_DOTS, kind.ink(), floor = RING_FLOOR, pattern = DotPattern.Ring)
  private val text = MorphLabel(context, label, kind.ink())
  private val drain = ValueSpring(0f, Springs.smooth)
  private val drainLoop = FrameLoop(this) { seconds, _ ->
    val moving = drain.step(seconds)
    show(drain.value)
    moving
  }
  private var progress = 0f
  private var done = false

  private val frame = object : Runnable {
    override fun run() {
      // The kit ticks softly at each quarter; on Android a tick that light is a buzz, so it is left out.
      val now = SystemClock.uptimeMillis()
      show(gesture.progress(now))
      if (gesture.completed(now)) finish() else if (gesture.holding) postOnAnimation(this)
    }
  }

  init {
    setWillNotDraw(false)
    minimumHeight = context.dp(Sizes.BUTTON_LG)
    val row = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER
      addView(ring, LinearLayout.LayoutParams(context.dp(RING_SIZE), context.dp(RING_SIZE)))
      addView(
        text,
        LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginStart = context.dp(Space.S2) },
      )
      importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
    }
    addView(row, LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER))
    isClickable = true
    isFocusable = true
    contentDescription = label
    asButton()
    // A touch is handled in onTouchEvent, so this only runs for an accessibility click.
    setOnClickListener { onAssistiveSign() }
    ViewCompat.addAccessibilityAction(this, Copy.SIGN) { _, _ ->
      onAssistiveSign()
      true
    }
  }

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    super.onMeasure(widthMeasureSpec, heightMeasureSpec)
    // The label is in sp, so the pill grows with the system font size instead of clipping it.
    val tall = maxOf(context.dp(Sizes.BUTTON_LG), getChildAt(0).measuredHeight + 2 * context.dp(Space.S3))
    setMeasuredDimension(measuredWidth, tall)
  }

  override fun setEnabled(enabled: Boolean) {
    super.setEnabled(enabled)
    alpha = if (enabled) 1f else Sizes.DISABLED_ALPHA
  }

  override fun onTouchEvent(event: MotionEvent): Boolean {
    if (!isEnabled || done) return true
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> press()
      MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> release()
    }
    return true
  }

  private fun press() {
    drainLoop.stop()
    // Resume from wherever a drain left the bar, so a quick re-press does not start from zero.
    gesture.press(SystemClock.uptimeMillis() - (progress * gesture.durationMillis).toLong())
    text.morph(busyLabel, direction = 1)
    haptic(Haptic.Light)
    spring(DynamicAnimation.SCALE_X, Press.SCALE_MAX, Springs.snappy)
    spring(DynamicAnimation.SCALE_Y, Press.SCALE_MAX, Springs.snappy)
    postOnAnimation(frame)
  }

  private fun release() {
    spring(DynamicAnimation.SCALE_X, 1f, Springs.bouncy)
    spring(DynamicAnimation.SCALE_Y, 1f, Springs.bouncy)
    if (!gesture.holding) return
    gesture.release()
    removeCallbacks(frame)
    text.morph(label, direction = -1)
    if (reduced) {
      show(0f)
      return
    }
    drain.set(progress)
    drain.to(0f)
    drainLoop.start()
  }

  private fun finish() {
    done = true
    show(1f)
    ring.pattern = DotPattern.Check
    text.morph(doneLabel, direction = 1)
    contentDescription = doneLabel
    haptic(Haptic.Success)
    if (!reduced) {
      scaleX = POP_FROM
      scaleY = POP_FROM
      spring(DynamicAnimation.SCALE_X, 1f, Springs.bouncy)
      spring(DynamicAnimation.SCALE_Y, 1f, Springs.bouncy)
      Burst.from(this)
    }
    onCompleted()
  }

  private fun show(value: Float) {
    progress = value.coerceIn(0f, 1f)
    ring.progress = progress
    invalidate()
  }

  override fun onDetachedFromWindow() {
    removeCallbacks(frame)
    drainLoop.stop()
    super.onDetachedFromWindow()
  }

  override fun onDraw(canvas: Canvas) {
    bounds.set(0f, 0f, width.toFloat(), height.toFloat())
    val radius = height / 2f
    canvas.drawRoundRect(bounds, radius, radius, pill)
    if (progress > 0f) {
      clip.reset()
      clip.addRoundRect(bounds, radius, radius, Path.Direction.CW)
      val save = canvas.save()
      canvas.clipPath(clip)
      canvas.drawRect(0f, 0f, width * progress, height.toFloat(), fill)
      canvas.restoreToCount(save)
    }
  }

  private companion object {
    const val RING_DOTS = 9
    const val RING_SIZE = 24
    const val RING_FLOOR = 0.18f
    const val POP_FROM = 0.97f
  }
}

/**
 * A label that changes words without jumping: the old words lift out and fade while the new ones
 * rise in from below, on the smooth spring, and the width travels between them on the same
 * spring. Going back runs the other way. Under reduced motion it simply swaps.
 */
internal class MorphLabel(context: Context, initial: String, color: Int, sizeSp: Float = LABEL_SP) : View(context) {
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    this.color = color
    typeface = context.face(WEIGHT_SEMIBOLD)
    textSize = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, sizeSp, resources.displayMetrics)
    letterSpacing = LABEL_TRACKING
  }
  private var current = initial
  private var previous: String? = null
  private var direction = 1
  private val swap = ValueSpring(1f, Springs.smooth)
  private val loop = FrameLoop(this) { seconds, _ ->
    val moving = swap.step(seconds)
    if (!moving) previous = null
    requestLayout()
    moving
  }

  init {
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
  }

  fun morph(next: String, direction: Int) {
    if (next == current) return
    previous = current
    current = next
    this.direction = direction
    if (context.reducedMotion()) {
      previous = null
      requestLayout()
      invalidate()
      return
    }
    swap.set(0f)
    swap.to(1f)
    loop.start()
  }

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    val now = paint.measureText(current)
    val before = previous?.let { paint.measureText(it) } ?: now
    val wide = before + (now - before) * swap.value.coerceIn(0f, 1f)
    val tall = paint.fontMetrics.let { it.descent - it.ascent }
    setMeasuredDimension(ceil(wide).toInt(), ceil(tall).toInt())
  }

  override fun onDraw(canvas: Canvas) {
    val metrics = paint.fontMetrics
    val baseline = height / 2f - (metrics.ascent + metrics.descent) / 2f
    val t = swap.value.coerceIn(0f, 1f)
    val travel = height * TRAVEL
    previous?.let {
      // The old words leave a little faster than the new ones arrive.
      val out = (t / OUT_SHARE).coerceAtMost(1f)
      paint.alpha = ((1f - out) * OPAQUE).toInt()
      canvas.drawText(it, (width - paint.measureText(it)) / 2f, baseline - travel * direction * out, paint)
    }
    paint.alpha = (t * OPAQUE).toInt()
    canvas.drawText(current, (width - paint.measureText(current)) / 2f, baseline + travel * direction * (1f - t), paint)
    paint.alpha = OPAQUE.toInt()
  }

  private companion object {
    const val LABEL_SP = 17f
    const val LABEL_TRACKING = -0.015f
    const val TRAVEL = 0.55f
    const val OUT_SHARE = 0.7f
    const val OPAQUE = 255f
  }
}

/**
 * The kit's small particle burst on a real success: dots thrown up from the control that fall back
 * under gravity and fade. Drawn in the window's overlay so they can leave the control's bounds,
 * and removed when the last one has faded.
 */
internal class Burst private constructor(private val host: View, originX: Float, originY: Float, spread: Float) : Drawable() {
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
  private val density = host.resources.displayMetrics.density
  private val particles = List(PARTICLES) { index ->
    val angle = -Math.PI / 2 + (Random.nextDouble() - HALF) * SPREAD_ANGLE
    val speed = (SPEED_MIN + Random.nextDouble() * SPEED_RANGE) * density
    Particle(
      x = originX + (Random.nextFloat() - HALF.toFloat()) * spread * HALF.toFloat(),
      y = originY,
      vx = (cos(angle) * speed).toFloat(),
      vy = (sin(angle) * speed).toFloat(),
      radius = (RADIUS_MIN + Random.nextFloat() * RADIUS_RANGE) * density,
      color = if (index % 2 == 0) Color.WHITE else Palette.safe,
    )
  }
  private val tick = object : Choreographer.FrameCallback {
    override fun doFrame(frameTimeNanos: Long) {
      particles.forEach { it.advance(density) }
      invalidateSelf()
      if (particles.any { it.life > 0f }) {
        Choreographer.getInstance().postFrameCallback(this)
      } else {
        host.rootView.overlay.remove(this@Burst)
      }
    }
  }

  override fun draw(canvas: Canvas) {
    for (particle in particles) {
      if (particle.life <= 0f) continue
      paint.color = particle.color
      paint.alpha = (particle.life * OPAQUE).toInt()
      canvas.drawCircle(particle.x, particle.y, particle.radius, paint)
    }
  }

  override fun setAlpha(alpha: Int) = Unit

  override fun setColorFilter(colorFilter: ColorFilter?) = Unit

  @Deprecated("Deprecated in Java")
  override fun getOpacity(): Int = PixelFormat.TRANSLUCENT

  private class Particle(var x: Float, var y: Float, var vx: Float, var vy: Float, val radius: Float, val color: Int) {
    var life = 1f

    // The kit steps its particles once per frame with these constants.
    fun advance(density: Float) {
      vy += GRAVITY * density
      vx *= DRAG
      vy *= DRAG
      x += vx
      y += vy
      life -= FADE
    }
  }

  companion object {
    fun from(view: View) {
      val root = view.rootView
      val here = IntArray(2)
      val origin = IntArray(2)
      view.getLocationInWindow(here)
      root.getLocationInWindow(origin)
      val burst = Burst(view, here[0] - origin[0] + view.width / 2f, here[1] - origin[1] + view.height / 2f, view.width.toFloat())
      burst.setBounds(0, 0, root.width, root.height)
      root.overlay.add(burst)
      Choreographer.getInstance().postFrameCallback(burst.tick)
    }

    private const val PARTICLES = 22
    private const val HALF = 0.5
    private const val SPREAD_ANGLE = 2.2
    private const val SPEED_MIN = 2.5
    private const val SPEED_RANGE = 5.0
    private const val RADIUS_MIN = 1.4f
    private const val RADIUS_RANGE = 1.8f
    private const val GRAVITY = 0.28f
    private const val DRAG = 0.96f
    private const val FADE = 0.022f
    private const val OPAQUE = 255f
  }
}

/** A filled pill button in the kit's look, for the windows that pass their own colours. */
internal fun Context.primaryButton(
  label: String,
  background: Int = Palette.actionPrimary,
  foreground: Int = Palette.onPrimary,
  onTap: () -> Unit,
): TextView =
  text(label, ButtonSize.Large.textSp, foreground, bold = true, gravity = Gravity.CENTER).apply {
    this.background = roundedBackground(background, Radius.FULL)
    minHeight = dp(Sizes.BUTTON_LG)
    setPadding(dp(Space.S6), 0, dp(Space.S6), 0)
    isClickable = true
    isFocusable = true
    asButton()
    setOnClickListener { onTap() }
    pressable()
  }
