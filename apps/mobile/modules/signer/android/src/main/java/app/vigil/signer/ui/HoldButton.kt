package app.vigil.signer.ui

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.os.SystemClock
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import androidx.dynamicanimation.animation.FloatValueHolder
import androidx.dynamicanimation.animation.SpringAnimation
import androidx.dynamicanimation.animation.SpringForce
import app.vigil.signer.logic.HoldGesture

/**
 * Hold to confirm. The fill follows a clock, so the hold is real time; an early release
 * drains back on the smooth spring, and with reduced motion the fill just clears. A screen
 * reader cannot hold, so the sheet swaps this for a two-step button instead.
 */
internal class HoldButton(
  context: Context,
  private val label: String,
  durationMillis: Long = HoldGesture.HOLD_MILLIS,
  private val onCompleted: () -> Unit,
) : View(context) {
  private val gesture = HoldGesture(durationMillis)
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
  private val bounds = RectF()
  private var progress = 0f
  private var drain: SpringAnimation? = null
  private val frame = object : Runnable {
    override fun run() {
      val now = SystemClock.uptimeMillis()
      progress = gesture.progress(now)
      invalidate()
      if (gesture.completed(now)) {
        performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
        onCompleted()
        progress = 0f
      } else if (gesture.holding) {
        postOnAnimation(this)
      }
    }
  }

  init {
    minimumHeight = context.dp(Sizes.BUTTON_LG)
    isClickable = true
    isFocusable = true
    contentDescription = label
  }

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    setMeasuredDimension(getDefaultSize(0, widthMeasureSpec), context.dp(Sizes.BUTTON_LG))
  }

  override fun onTouchEvent(event: MotionEvent): Boolean {
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        drain?.cancel()
        gesture.press(SystemClock.uptimeMillis())
        postOnAnimation(frame)
      }
      MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> release()
    }
    return true
  }

  private fun release() {
    if (!gesture.holding) return
    gesture.release()
    removeCallbacks(frame)
    if (progress <= 0f) return
    if (context.reducedMotion()) {
      progress = 0f
      invalidate()
      return
    }
    drain = SpringAnimation(FloatValueHolder(progress * SCALE)).apply {
      spring = SpringForce(0f).setStiffness(Springs.smooth.stiffness).setDampingRatio(Springs.smooth.dampingRatio)
      addUpdateListener { _, value, _ ->
        progress = (value / SCALE).coerceAtLeast(0f)
        invalidate()
      }
      start()
    }
  }

  override fun onDetachedFromWindow() {
    removeCallbacks(frame)
    drain?.cancel()
    super.onDetachedFromWindow()
  }

  override fun onDraw(canvas: Canvas) {
    bounds.set(0f, 0f, width.toFloat(), height.toFloat())
    val radius = context.dp(Radius.MD).toFloat()
    paint.color = Palette.surface2
    canvas.drawRoundRect(bounds, radius, radius, paint)
    if (progress > 0f) {
      paint.color = Palette.warning
      val save = canvas.save()
      canvas.clipRect(0f, 0f, width * progress, height.toFloat())
      canvas.drawRoundRect(bounds, radius, radius, paint)
      canvas.restoreToCount(save)
    }
    paint.color = Palette.textPrimary
    paint.textSize = context.dp(HOLD_TEXT_DP).toFloat()
    paint.textAlign = Paint.Align.CENTER
    paint.isFakeBoldText = true
    val baseline = height / 2f - (paint.ascent() + paint.descent()) / 2f
    canvas.drawText(label, width / 2f, baseline, paint)
    paint.isFakeBoldText = false
  }

  private companion object {
    // The spring runs on a scaled value so its rest threshold is far below one frame of fill.
    const val SCALE = 1000f
    const val HOLD_TEXT_DP = 16
  }
}

internal fun Context.primaryButton(
  label: String,
  background: Int = Palette.actionPrimary,
  foreground: Int = Palette.onPrimary,
  onTap: () -> Unit,
): View =
  text(label, 16f, foreground, bold = true, gravity = Gravity.CENTER).apply {
    this.background = roundedBackground(background, Radius.MD)
    minHeight = dp(Sizes.BUTTON_LG)
    isClickable = true
    isFocusable = true
    setOnClickListener { onTap() }
  }
