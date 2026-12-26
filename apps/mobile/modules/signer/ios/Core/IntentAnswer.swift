import Foundation

enum NoteTone { case neutral, danger, warning }

/// The one line under the chips. Its tone is shown with an icon and its words, never colour alone.
struct AnswerNote: Equatable {
  let tone: NoteTone
  let text: String
}

/// How the "What it does" row stands: still open, passed with the core's row, or amber because the user was not sure.
enum AnswerCheck: Equatable { case open, passed, unsure }

/// What one pick means for the sheet, read from the chip the core made and the result it returned.
/// Nothing here is worded by the app: the lines take the core's sentence for the request.
enum IntentAnswer: Equatable {
  /// The derived answer. `clear` is true only when the core acknowledged it and asks for no caution;
  /// otherwise its own status stands. `compared` is false when the core only named what
  /// the request is, so the status must not say it was checked.
  case said(label: String, clear: Bool, compared: Bool = true)
  /// A decoy. Nothing can be signed; the user answers again or rejects.
  case wrong(does: String)
  case unsure(does: String)
  /// The core ruled the request out for a reason the pick did not cause; the sheet shows that reason.
  case refused

  static func of(_ options: IntentOptions, chip: IntentChip, result: ChoiceResult) -> IntentAnswer {
    switch chip.kind {
    // Whatever the core returned, a decoy is never an answer to the request.
    case .decoy:
      return .wrong(does: options.does)
    case .derived:
      if result.blocked { return .refused }
      return .said(label: chip.label, clear: isClear(result), compared: result.status != .described)
    case .notSure:
      return result.blocked ? .refused : .unsure(does: options.does)
    }
  }

  private static func isClear(_ result: ChoiceResult) -> Bool {
    guard let status = result.status else { return false }
    switch status {
    case .acknowledged, .described: return !result.holdRequired && result.prepared.outcome == .safe
    case .matched, .mismatch, .unsure, .notCompared: return false
    }
  }

  var note: AnswerNote? {
    switch self {
    case let .said(label, _, _): return AnswerNote(tone: .neutral, text: Copy.intentSaid(label))
    case let .wrong(does): return AnswerNote(tone: .danger, text: Copy.intentWrong(does))
    case let .unsure(does): return AnswerNote(tone: .warning, text: Copy.intentUnsureNote(does))
    case .refused: return nil
    }
  }

  var row: AnswerCheck {
    switch self {
    case .said: return .passed
    case .unsure: return .unsure
    case .wrong, .refused: return .open
    }
  }

  /// `fallback` is the line the core's outcome calls for, used whenever this answer has none of its own.
  func status(fallback: String) -> String {
    switch self {
    case let .said(_, clear, compared):
      if !clear { return fallback }
      return compared ? Copy.statusIntentChecked : Copy.statusIntentDescribed
    case .wrong: return Copy.statusIntentAgain
    case .unsure: return Copy.statusIntentUnsure
    case .refused: return fallback
    }
  }

  static func doesCheck(_ options: IntentOptions, state: AnswerCheck) -> SheetCheck {
    switch state {
    case .unsure: return SheetCheck(title: Copy.checkDoes, mark: .warn, value: Copy.checkDoesUnsure)
    case .open, .passed: return SheetCheck(title: Copy.checkDoes, mark: .pass, value: options.row)
    }
  }
}
