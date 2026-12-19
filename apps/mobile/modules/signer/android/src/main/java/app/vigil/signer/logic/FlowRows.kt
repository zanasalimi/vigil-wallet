package app.vigil.signer.logic

/** Which children share a row when they wrap at [available], the way flex-wrap places them. */
object FlowRows {
  fun rows(widths: List<Int>, available: Int, gap: Int): List<List<Int>> {
    val rows = mutableListOf<MutableList<Int>>()
    var used = 0
    widths.forEachIndexed { index, width ->
      val current = rows.lastOrNull()
      if (current == null || used + gap + width > available) {
        rows += mutableListOf(index)
        used = width
      } else {
        current += index
        used += gap + width
      }
    }
    return rows
  }
}
