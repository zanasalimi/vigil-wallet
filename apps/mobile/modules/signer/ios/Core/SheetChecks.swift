import Foundation

enum CheckMark { case pass, warn, fail }

/// One line of the sheet's checks list: what was checked, how it came out and the short answer.
struct SheetCheck: Equatable {
  let title: String
  let mark: CheckMark
  let value: String
}

/// What the sheet's title, checks and status line say, read only from the core's own output. A
/// check can make the sheet look worse than its outcome, never better: the findings line counts
/// every warning the sheet pins, so a Caution or Blocked outcome never shows three passes.
enum SheetChecks {
  private static let vaultKinds: Set<RequestKind> = [.safeTx, .vaultCreate, .replaceGuardian]

  static func title(_ model: SheetModel) -> String {
    if model.vault != nil || vaultKinds.contains(model.kind) { return Copy.titleVault }
    if model.requester == nil { return Copy.titleReview }
    return model.kind == .transaction ? Copy.titleTransaction : Copy.titleSignature
  }

  /// `does` is the middle row of an asked question; it stands in for the older intent row, never beside it.
  static func checks(_ model: SheetModel, outcome: OutcomeKind, deviceWarning: Bool, does: SheetCheck? = nil) -> [SheetCheck] {
    var rows: [SheetCheck] = []
    if let simulated = simulation(model) { rows.append(simulated) }
    if let does {
      rows.append(does)
    } else if let said = SheetFacts.intentCheck(model), let row = intent(said) {
      rows.append(row)
    }
    rows.append(findings(model, outcome: outcome, deviceWarning: deviceWarning))
    return rows
  }

  /// A blocked sheet can only be closed; any other can be rejected. It follows the outcome as a pick changes it.
  static func closeLabel(_ outcome: OutcomeKind) -> String { outcome == .blocked ? Copy.close : Copy.reject }

  static func closeIdentifier(_ outcome: OutcomeKind) -> String { outcome == .blocked ? "sign-close" : "sign-reject" }

  static func status(_ outcome: OutcomeKind) -> String {
    switch outcome {
    case .safe: return Copy.statusSafe
    case .caution: return Copy.statusCaution
    case .guarded: return Copy.statusGuarded
    case .blocked: return Copy.statusBlocked
    }
  }

  private static func simulation(_ model: SheetModel) -> SheetCheck? {
    switch model.simulation {
    case .success: return SheetCheck(title: Copy.checkSimulated, mark: .pass, value: Copy.simSame)
    case .reverted: return SheetCheck(title: Copy.checkSimulated, mark: .fail, value: Copy.simReverted)
    // A transaction that was never checked is shown as unsure; a message has nothing to run.
    case .failed: return SheetCheck(title: Copy.checkSimulated, mark: .warn, value: Copy.simFailed)
    case .none:
      return model.transaction == nil ? nil : SheetCheck(title: Copy.checkSimulated, mark: .warn, value: Copy.simFailed)
    }
  }

  /// An acknowledged pick is a neutral note under the checks, so it has no row that could read as a pass.
  private static func intent(_ check: IntentCheck) -> SheetCheck? {
    switch check.status {
    case .acknowledged: return nil
    case .matches: return SheetCheck(title: Copy.intentMatches, mark: .pass, value: check.said)
    case .mismatch: return SheetCheck(title: Copy.intentMatches, mark: .fail, value: Copy.intentMismatch)
    case .unsure: return SheetCheck(title: Copy.intentMatches, mark: .warn, value: Copy.intentUnsure)
    case .changed: return SheetCheck(title: Copy.intentMatches, mark: .warn, value: Copy.intentChanged)
    case .unavailable: return SheetCheck(title: Copy.intentMatches, mark: .warn, value: Copy.intentUnavailable)
    }
  }

  private static func findings(_ model: SheetModel, outcome: OutcomeKind, deviceWarning: Bool) -> SheetCheck {
    let rows = SheetFacts.warnings(model, deviceWarning: deviceWarning)
    if outcome == .blocked || rows.contains(where: { $0.severity == .red }) {
      return SheetCheck(title: Copy.checkFindings, mark: .fail, value: Copy.blockedWord)
    }
    if !rows.isEmpty {
      return SheetCheck(title: Copy.checkFindings, mark: .warn, value: Copy.findingsSome(rows.count))
    }
    // An outcome that is not Safe always has a reason, but the line never claims nothing was found when it isn't.
    if outcome != .safe { return SheetCheck(title: Copy.checkFindings, mark: .warn, value: Copy.checkWarning) }
    return SheetCheck(title: Copy.checkFindings, mark: .pass, value: Copy.findingsNone)
  }
}
