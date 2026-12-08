package app.vigil.signer.ui

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.view.View

enum class GuardianMood(val halfWidth: Float, val halfHeight: Float, val gap: Float) {
  Idle(1.12f, 2.0f, 4.3f),
  Warn(1.15f, 1.8f, 4.4f),
  Ok(1.3f, 1.75f, 4.5f),
}

/**
 * The guardian's two pill eyes, drawn from the design system's proportions where one unit is a seventh of
 * the view's height. The colour and size change with the mood, and the mood is always paired
 * with text elsewhere on the screen, so it is never the only signal.
 */
internal class GuardianView(context: Context) : View(context) {
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
  private val box = RectF()

  var mood: GuardianMood = GuardianMood.Idle
    set(value) {
      field = value
      invalidate()
    }

  init {
    // Decorative: the screen's text says everything the eyes show.
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
  }

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    setMeasuredDimension(context.dp(WIDTH), context.dp(HEIGHT))
  }

  override fun onDraw(canvas: Canvas) {
    val unit = height / UNITS
    paint.color = when (mood) {
      GuardianMood.Idle -> Palette.textPrimary
      GuardianMood.Warn -> Palette.warning
      GuardianMood.Ok -> Palette.safe
    }
    val halfWidth = mood.halfWidth * unit
    val halfHeight = mood.halfHeight * unit
    for (side in listOf(-1, 1)) {
      val centre = width / 2f + side * mood.gap * unit / 2f
      box.set(centre - halfWidth, height / 2f - halfHeight, centre + halfWidth, height / 2f + halfHeight)
      canvas.drawRoundRect(box, halfWidth, halfWidth, paint)
    }
  }

  private companion object {
    const val WIDTH = 168
    const val HEIGHT = 92
    const val UNITS = 7f
  }
}
