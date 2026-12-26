import SwiftUI

/// The icons the native views draw, with the same outlines the app's own icon set uses.
enum Glyph {
  case eye, eyeOff, chevronDown, check, checkCircle, close, alert, blocked, info, link, gas, key, clipboard, image, send

  /// SVG path data on a 24-unit grid.
  var outlines: [String] {
    switch self {
    case .eye:
      return [
        "M21.544 11.045C21.848 11.4713 22 11.6845 22 12C22 12.3155 21.848 12.5287 21.544 12.955C20.1779 14.8706 16.6892 19 12 19C7.31078 19 3.8221 14.8706 2.45604 12.955C2.15201 12.5287 2 12.3155 2 12C2 11.6845 2.15201 11.4713 2.45604 11.045C3.8221 9.12944 7.31078 5 12 5C16.6892 5 20.1779 9.12944 21.544 11.045Z",
        "M15 12C15 10.3431 13.6569 9 12 9C10.3431 9 9 10.3431 9 12C9 13.6569 10.3431 15 12 15C13.6569 15 15 13.6569 15 12Z",
      ]
    case .eyeOff:
      return [
        "M19.439 15.439C20.3636 14.5212 21.0775 13.6091 21.544 12.955C21.848 12.5287 22 12.3155 22 12C22 11.6845 21.848 11.4713 21.544 11.045C20.1779 9.12944 16.6892 5 12 5C11.0922 5 10.2294 5.15476 9.41827 5.41827M6.74742 6.74742C4.73118 8.1072 3.24215 9.94266 2.45604 11.045C2.15201 11.4713 2 11.6845 2 12C2 12.3155 2.15201 12.5287 2.45604 12.955C3.8221 14.8706 7.31078 19 12 19C13.9908 19 15.7651 18.2557 17.2526 17.2526",
        "M9.85786 10C9.32783 10.53 9 11.2623 9 12.0711C9 13.6887 10.3113 15 11.9289 15C12.7377 15 13.47 14.6722 14 14.1421",
        "M3 3L21 21",
      ]
    case .chevronDown:
      return [
        "M18 9.00005C18 9.00005 13.5811 15 12 15C10.4188 15 6 9 6 9",
      ]
    case .check:
      return ["M5 14L8.5 17.5L19 6.5"]
    case .checkCircle:
      return [
        "M22 12C22 6.47715 17.5228 2 12 2C6.47715 2 2 6.47715 2 12C2 17.5228 6.47715 22 12 22C17.5228 22 22 17.5228 22 12Z",
        "M8 12.5L10.5 15L16 9",
      ]
    case .close:
      return [
        "M18.9991 19L5 5.00098",
        "M19 5L5.00092 18.999",
      ]
    case .alert:
      return [
        "M13.9248 21H10.0752C5.44476 21 3.12955 21 2.27636 19.4939C1.42317 17.9879 2.60736 15.9914 4.97574 11.9985L6.90057 8.75333C9.17559 4.91778 10.3131 3 12 3C13.6869 3 14.8244 4.91777 17.0994 8.75332L19.0243 11.9985C21.3926 15.9914 22.5768 17.9879 21.7236 19.4939C20.8704 21 18.5552 21 13.9248 21Z",
        "M12 9V13",
        "M12.125 16.75H12M12.25 16.75C12.25 16.8881 12.1381 17 12 17C11.8619 17 11.75 16.8881 11.75 16.75C11.75 16.6119 11.8619 16.5 12 16.5C12.1381 16.5 12.25 16.6119 12.25 16.75Z",
      ]
    case .blocked:
      return [
        "M18.7088 3.49534C16.8165 2.55382 14.5009 2 12 2C9.4991 2 7.1835 2.55382 5.29116 3.49534C4.36318 3.95706 3.89919 4.18792 3.4496 4.91378C3 5.63965 3 6.34248 3 7.74814V11.2371C3 16.9205 7.54236 20.0804 10.173 21.4338C10.9067 21.8113 11.2735 22 12 22C12.7265 22 13.0933 21.8113 13.8269 21.4338C16.4576 20.0804 21 16.9205 21 11.2371L21 7.74814C21 6.34249 21 5.63966 20.5504 4.91378C20.1008 4.18791 19.6368 3.95706 18.7088 3.49534Z",
        "M9.52514 13.4744C10.1585 14.1078 11.0335 14.4995 12 14.4995C13.933 14.4995 15.5 12.9324 15.5 10.9995C15.5 10.033 15.1083 9.15801 14.4749 8.52464M9.52514 13.4744C8.89175 12.841 8.5 11.966 8.5 10.9995C8.5 9.06651 10.067 7.49951 12 7.49951C12.9665 7.49951 13.8415 7.89126 14.4749 8.52464M9.52514 13.4744L14.4749 8.52464",
      ]
    case .info:
      return [
        "M2 12A10 10 0 1 0 22 12A10 10 0 1 0 2 12Z",
        "M12 16V12",
        "M12.125 8.25H12M12.25 8.25C12.25 8.11193 12.1381 8 12 8C11.8619 8 11.75 8.11193 11.75 8.25C11.75 8.38807 11.8619 8.5 12 8.5C12.1381 8.5 12.25 8.38807 12.25 8.25Z",
      ]
    case .link:
      return [
        "M10 13.229C10.1416 13.4609 10.3097 13.6804 10.5042 13.8828C11.7117 15.1395 13.5522 15.336 14.9576 14.4722C15.218 14.3121 15.4634 14.1157 15.6872 13.8828L18.9266 10.5114C20.3578 9.02184 20.3578 6.60676 18.9266 5.11718C17.4953 3.6276 15.1748 3.62761 13.7435 5.11718L13.03 5.85978",
        "M10.9703 18.14L10.2565 18.8828C8.82526 20.3724 6.50471 20.3724 5.07345 18.8828C3.64218 17.3932 3.64218 14.9782 5.07345 13.4886L8.31287 10.1172C9.74413 8.62761 12.0647 8.6276 13.4959 10.1172C13.6904 10.3195 13.8584 10.539 14 10.7708",
      ]
    case .gas:
      return [
        "M10.4626 13L9.06858 14.8124C8.91919 15.0066 9.02626 15.2861 9.26987 15.3378L10.7301 15.6477C10.9899 15.7028 11.0889 16.0122 10.9073 16.2011L9.17773 18",
        "M4 10H16",
        "M4 21L4 9C4 6.17157 4 4.75736 4.87868 3.87868C5.75736 3 7.17157 3 10 3C12.8284 3 14.2426 3 15.1213 3.87868C16 4.75736 16 6.17157 16 9L16 21H4Z",
        "M2 21H18",
        "M16 14H17.6667C17.9767 14 18.1317 14 18.2588 14.0341C18.6039 14.1265 18.8735 14.3961 18.9659 14.7412C19 14.8683 19 15.0233 19 15.3333V16.5C19 17.3284 19.6716 18 20.5 18C21.3284 18 22 17.3284 22 16.5V10.2111C22 9.60998 22 9.30941 21.9142 9.02598C21.8284 8.74255 21.6616 8.49247 21.3282 7.9923L20.5547 6.83205C20.2082 6.31223 19.6247 6 19 6",
      ]
    case .clipboard:
      return [
        "M17.0235 3.03358L16.0689 2.77924C13.369 2.05986 12.019 1.70018 10.9555 2.31074C9.89196 2.9213 9.53023 4.26367 8.80678 6.94841L7.78366 10.7452C7.0602 13.4299 6.69848 14.7723 7.3125 15.8298C7.92652 16.8874 9.27651 17.247 11.9765 17.9664L12.9311 18.2208C15.631 18.9401 16.981 19.2998 18.0445 18.6893C19.108 18.0787 19.4698 16.7363 20.1932 14.0516L21.2163 10.2548C21.9398 7.57005 22.3015 6.22768 21.6875 5.17016C21.0735 4.11264 19.7235 3.75295 17.0235 3.03358Z",
        "M16.8538 7.43306C16.8538 8.24714 16.1901 8.90709 15.3714 8.90709C14.5527 8.90709 13.889 8.24714 13.889 7.43306C13.889 6.61898 14.5527 5.95904 15.3714 5.95904C16.1901 5.95904 16.8538 6.61898 16.8538 7.43306Z",
        "M12 20.9463L11.0477 21.2056C8.35403 21.9391 7.00722 22.3059 5.94619 21.6833C4.88517 21.0608 4.52429 19.6921 3.80253 16.9547L2.78182 13.0834C2.06006 10.346 1.69918 8.97731 2.31177 7.89904C2.84167 6.96631 4 7.00027 5.5 7.00015",
      ]
    case .image:
      return [
        "M2.5 12C2.5 7.52166 2.5 5.28249 3.89124 3.89124C5.28249 2.5 7.52166 2.5 12 2.5C16.4783 2.5 18.7175 2.5 20.1088 3.89124C21.5 5.28249 21.5 7.52166 21.5 12C21.5 16.4783 21.5 18.7175 20.1088 20.1088C18.7175 21.5 16.4783 21.5 12 21.5C7.52166 21.5 5.28249 21.5 3.89124 20.1088C2.5 18.7175 2.5 16.4783 2.5 12Z",
        "M5 21C9.37246 15.775 14.2741 8.88406 21.4975 13.5424",
      ]
    case .send:
      return [
        "M12 5.5V19",
        "M18 11C18 11 13.5811 5.00001 12 5C10.4188 4.99999 6 11 6 11",
      ]
    case .key:
      return [
        "M15.5 14.5C18.8137 14.5 21.5 11.8137 21.5 8.5C21.5 5.18629 18.8137 2.5 15.5 2.5C12.1863 2.5 9.5 5.18629 9.5 8.5C9.5 9.38041 9.68962 10.2165 10.0303 10.9697L2.5 18.5V21.5H5.5V19.5H7.5V17.5H9.5L13.0303 13.9697C13.7835 14.3104 14.6196 14.5 15.5 14.5Z",
        "M17.5 6.5L16.5 7.5",
      ]
    }
  }
}

/// A reader for the path data the outlines use: the absolute commands M, L, H, V, C, A and Z.
enum OutlinePath {
  static func make(_ data: String) -> Path {
    var reader = Reader(chars: Array(data))
    var path = Path()
    var current = CGPoint.zero
    var start = CGPoint.zero
    var command: Character = "M"
    while true {
      reader.skipSeparators()
      if reader.finished { break }
      if let letter = reader.takeCommand() {
        command = letter
        if letter == "Z" {
          path.closeSubpath()
          current = start
          continue
        }
      }
      switch command {
      case "M":
        guard let n = reader.numbers(2) else { return path }
        current = CGPoint(x: n[0], y: n[1])
        start = current
        path.move(to: current)
        // More pairs after a move are lines, as in SVG.
        command = "L"
      case "L":
        guard let n = reader.numbers(2) else { return path }
        current = CGPoint(x: n[0], y: n[1])
        path.addLine(to: current)
      case "H":
        guard let n = reader.numbers(1) else { return path }
        current = CGPoint(x: n[0], y: current.y)
        path.addLine(to: current)
      case "V":
        guard let n = reader.numbers(1) else { return path }
        current = CGPoint(x: current.x, y: n[0])
        path.addLine(to: current)
      case "C":
        guard let n = reader.numbers(6) else { return path }
        current = CGPoint(x: n[4], y: n[5])
        path.addCurve(
          to: current, control1: CGPoint(x: n[0], y: n[1]), control2: CGPoint(x: n[2], y: n[3]))
      case "A":
        guard let n = reader.numbers(7) else { return path }
        let end = CGPoint(x: n[5], y: n[6])
        addArc(&path, from: current, to: end, radius: n[0], large: n[3] != 0, sweep: n[4] != 0)
        current = end
      default:
        return path
      }
    }
    return path
  }

  /// Every arc in the outlines is circular, so the rotation and the second radius are not needed.
  /// It is drawn as cubic curves of at most a quarter turn each.
  private static func addArc(
    _ path: inout Path, from p0: CGPoint, to p1: CGPoint, radius: CGFloat, large: Bool, sweep: Bool
  ) {
    let dx = (p0.x - p1.x) / 2
    let dy = (p0.y - p1.y) / 2
    let half = hypot(dx, dy)
    guard half > 0 else { return }
    let r = max(abs(radius), half)
    let height = (r * r - half * half).squareRoot()
    let side: CGFloat = large != sweep ? 1 : -1
    let centre = CGPoint(
      x: (p0.x + p1.x) / 2 + side * height * dy / half, y: (p0.y + p1.y) / 2 - side * height * dx / half)
    let from = atan2(p0.y - centre.y, p0.x - centre.x)
    var sweepAngle = atan2(p1.y - centre.y, p1.x - centre.x) - from
    if sweep && sweepAngle < 0 { sweepAngle += 2 * .pi }
    if !sweep && sweepAngle > 0 { sweepAngle -= 2 * .pi }
    let pieces = max(1, Int((abs(sweepAngle) / (.pi / 2) - 0.000_1).rounded(.up)))
    let step = sweepAngle / CGFloat(pieces)
    let reach = 4 / 3 * tan(step / 4) * r
    for piece in 0..<pieces {
      let a = from + step * CGFloat(piece)
      let b = a + step
      let startPoint = CGPoint(x: centre.x + r * cos(a), y: centre.y + r * sin(a))
      let endPoint = CGPoint(x: centre.x + r * cos(b), y: centre.y + r * sin(b))
      path.addCurve(
        to: endPoint,
        control1: CGPoint(x: startPoint.x - reach * sin(a), y: startPoint.y + reach * cos(a)),
        control2: CGPoint(x: endPoint.x + reach * sin(b), y: endPoint.y - reach * cos(b)))
    }
  }

  private struct Reader {
    let chars: [Character]
    var index = 0

    var finished: Bool { index >= chars.count }

    mutating func skipSeparators() {
      while index < chars.count, chars[index] == " " || chars[index] == "," { index += 1 }
    }

    mutating func takeCommand() -> Character? {
      guard index < chars.count, chars[index].isLetter else { return nil }
      defer { index += 1 }
      return chars[index]
    }

    mutating func numbers(_ count: Int) -> [CGFloat]? {
      var out: [CGFloat] = []
      for _ in 0..<count {
        guard let value = number() else { return nil }
        out.append(value)
      }
      return out
    }

    private mutating func number() -> CGFloat? {
      skipSeparators()
      var text = ""
      var end = index
      if end < chars.count, chars[end] == "-" || chars[end] == "+" {
        text.append(chars[end])
        end += 1
      }
      var seenDot = false
      while end < chars.count {
        let char = chars[end]
        if ("0"..."9").contains(char) {
          text.append(char)
        } else if char == ".", !seenDot {
          seenDot = true
          text.append(char)
        } else {
          break
        }
        end += 1
      }
      guard let value = Double(text) else { return nil }
      index = end
      return CGFloat(value)
    }
  }
}

private let glyphGrid: CGFloat = 24
private let glyphStroke: CGFloat = 1.5

/// A glyph's outlines scaled from the 24-unit grid they were drawn on to the rectangle given.
struct GlyphShape: Shape {
  let glyph: Glyph

  func path(in rect: CGRect) -> Path {
    var all = Path()
    for outline in glyph.outlines { all.addPath(OutlinePath.make(outline)) }
    return all
      .applying(CGAffineTransform(scaleX: rect.width / glyphGrid, y: rect.height / glyphGrid))
      .offsetBy(dx: rect.minX, dy: rect.minY)
  }
}

/// Draws a glyph as a stroked outline. Decorative: the control around an icon carries its name.
struct GlyphView: View {
  let glyph: Glyph
  let color: Color
  let size: CGFloat

  var body: some View {
    GlyphShape(glyph: glyph)
      .stroke(
        color, style: StrokeStyle(lineWidth: glyphStroke * size / glyphGrid, lineCap: .round, lineJoin: .round)
      )
      .frame(width: size, height: size)
      .accessibilityHidden(true)
  }
}
