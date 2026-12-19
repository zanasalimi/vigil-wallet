import Foundation

/// Which children share a row when they wrap at `available`, the way flex-wrap places them.
enum FlowRows {
  static func rows(widths: [CGFloat], available: CGFloat, gap: CGFloat) -> [[Int]] {
    var rows: [[Int]] = []
    var used: CGFloat = 0
    for (index, width) in widths.enumerated() {
      if rows.isEmpty || used + gap + width > available {
        rows.append([index])
        used = width
      } else {
        rows[rows.count - 1].append(index)
        used += gap + width
      }
    }
    return rows
  }
}
