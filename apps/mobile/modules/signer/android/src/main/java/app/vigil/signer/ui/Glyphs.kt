package app.vigil.signer.ui

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.view.View
import androidx.core.graphics.PathParser

/** The icons the native views draw, with the same outlines the app's own icon set uses. */
internal enum class Glyph(vararg val outlines: String) {
  Lock(
    "M12 14.5V17.5M13 14.5C13 15.0523 12.5523 15.5 12 15.5C11.4477 15.5 11 15.0523 11 14.5C11 13.9477 11.4477 13.5 12 13.5C12.5523 13.5 13 13.9477 13 14.5Z",
    "M16.5 9V6.5C16.5 4.01472 14.4853 2 12 2C9.51471 2 7.49999 4.01472 7.49999 6.5V9",
    "M4.2678 18.8447C4.49268 20.515 5.87612 21.8235 7.55965 21.9009C8.97627 21.966 10.4153 22 12 22C13.5847 22 15.0237 21.966 16.4403 21.9009C18.1239 21.8235 19.5073 20.515 19.7322 18.8447C19.8789 17.7547 20 16.6376 20 15.5C20 14.3624 19.8789 13.2453 19.7322 12.1553C19.5073 10.485 18.1239 9.17649 16.4403 9.09909C15.0237 9.03397 13.5847 9 12 9C10.4153 9 8.97627 9.03397 7.55965 9.09909C5.87612 9.17649 4.49268 10.485 4.2678 12.1553C4.12104 13.2453 3.99999 14.3624 3.99999 15.5C3.99999 16.6376 4.12104 17.7547 4.2678 18.8447Z",
  ),
  Eye(
    "M21.544 11.045C21.848 11.4713 22 11.6845 22 12C22 12.3155 21.848 12.5287 21.544 12.955C20.1779 14.8706 16.6892 19 12 19C7.31078 19 3.8221 14.8706 2.45604 12.955C2.15201 12.5287 2 12.3155 2 12C2 11.6845 2.15201 11.4713 2.45604 11.045C3.8221 9.12944 7.31078 5 12 5C16.6892 5 20.1779 9.12944 21.544 11.045Z",
    "M15 12C15 10.3431 13.6569 9 12 9C10.3431 9 9 10.3431 9 12C9 13.6569 10.3431 15 12 15C13.6569 15 15 13.6569 15 12Z",
  ),
  EyeOff(
    "M19.439 15.439C20.3636 14.5212 21.0775 13.6091 21.544 12.955C21.848 12.5287 22 12.3155 22 12C22 11.6845 21.848 11.4713 21.544 11.045C20.1779 9.12944 16.6892 5 12 5C11.0922 5 10.2294 5.15476 9.41827 5.41827M6.74742 6.74742C4.73118 8.1072 3.24215 9.94266 2.45604 11.045C2.15201 11.4713 2 11.6845 2 12C2 12.3155 2.15201 12.5287 2.45604 12.955C3.8221 14.8706 7.31078 19 12 19C13.9908 19 15.7651 18.2557 17.2526 17.2526",
    "M9.85786 10C9.32783 10.53 9 11.2623 9 12.0711C9 13.6887 10.3113 15 11.9289 15C12.7377 15 13.47 14.6722 14 14.1421",
    "M3 3L21 21",
  ),
  ChevronRight("M9.00005 6C9.00005 6 15 10.4189 15 12C15 13.5812 9 18 9 18"),
}

/** Draws a [Glyph] as a stroked outline on the 24-unit grid the outlines were drawn on. */
internal class GlyphView(context: Context, glyph: Glyph, color: Int, private val sizeDp: Int) : View(context) {
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    strokeWidth = STROKE_WIDTH
    strokeCap = Paint.Cap.ROUND
    strokeJoin = Paint.Join.ROUND
    this.color = color
  }
  private var paths: List<Path> = glyph.toPaths()

  var glyph: Glyph = glyph
    set(value) {
      field = value
      paths = value.toPaths()
      invalidate()
    }

  var tint: Int
    get() = paint.color
    set(value) {
      paint.color = value
      invalidate()
    }

  init {
    // The control around an icon carries the accessible name.
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
  }

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    val side = context.dp(sizeDp)
    setMeasuredDimension(side, side)
  }

  override fun onDraw(canvas: Canvas) {
    val scale = width / GRID
    canvas.scale(scale, scale)
    paths.forEach { canvas.drawPath(it, paint) }
  }

  private fun Glyph.toPaths(): List<Path> = outlines.map { PathParser.createPathFromPathData(it) }

  private companion object {
    const val GRID = 24f
    const val STROKE_WIDTH = 1.5f
  }
}
