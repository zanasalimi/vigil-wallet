package app.vigil.signer.ui

import android.content.Context
import android.view.View
import android.view.ViewGroup
import app.vigil.signer.logic.FlowRows
import kotlin.math.max

/**
 * Children in rows that wrap at the width, as the kit's flex-wrap chips do. [horizontalGap] and
 * [verticalGap] are in pixels and may be negative, so a chip drawn inside a larger touch
 * target can still look the kit's distance from the next row.
 */
internal class FlowLayout(context: Context, private val horizontalGap: Int, private val verticalGap: Int) : ViewGroup(context) {
  override fun onMeasure(widthSpec: Int, heightSpec: Int) {
    val available = MeasureSpec.getSize(widthSpec) - paddingLeft - paddingRight
    val kids = (0 until childCount).map(::getChildAt).filter { it.visibility != View.GONE }
    kids.forEach { measureChild(it, MeasureSpec.makeMeasureSpec(available, MeasureSpec.AT_MOST), MeasureSpec.UNSPECIFIED) }
    val rows = FlowRows.rows(kids.map { it.measuredWidth }, available, horizontalGap)
    var total = 0
    var widest = 0
    rows.forEachIndexed { number, row ->
      if (number > 0) total += verticalGap
      total += row.maxOf { kids[it].measuredHeight }
      widest = max(widest, row.sumOf { kids[it].measuredWidth } + horizontalGap * (row.size - 1))
    }
    setMeasuredDimension(
      resolveSize(widest + paddingLeft + paddingRight, widthSpec),
      resolveSize(total + paddingTop + paddingBottom, heightSpec),
    )
  }

  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
    val available = right - left - paddingLeft - paddingRight
    val kids = (0 until childCount).map(::getChildAt).filter { it.visibility != View.GONE }
    var y = paddingTop
    FlowRows.rows(kids.map { it.measuredWidth }, available, horizontalGap).forEach { row ->
      var x = paddingLeft
      row.forEach { index ->
        val child = kids[index]
        child.layout(x, y, x + child.measuredWidth, y + child.measuredHeight)
        x += child.measuredWidth + horizontalGap
      }
      y += row.maxOf { kids[it].measuredHeight } + verticalGap
    }
  }
}
