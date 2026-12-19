import Foundation

/// The severity the core assigned, which alone decides how much friction signing gets.
enum OutcomeKind {
  case safe, caution
  /// An admin change the core built itself: the PIN confirms it and the hold lasts longer.
  case guarded
  case blocked

  var holdMillis: Int64 { self == .guarded ? HoldGesture.guardedHoldMillis : HoldGesture.holdMillis }
}

enum Gesture { case hold, twoStepSign, twoStepConfirm }

enum SheetStep: Equatable {
  /// The user has not answered what they meant to do yet, so nothing can be signed.
  case intent
  /// No control at all, only Close.
  case blocked
  /// A predicted revert: the sign control stays hidden until the user chooses "Sign anyway".
  case revertGate
  /// The user must tick that it will probably fail and still cost a fee.
  case acknowledge(ticked: Bool)
  case control(Gesture)
  /// The system prompt, or the PIN pad on a device with no screen lock, is open.
  case presence
  case signing
}

/// The friction rules for one confirmation sheet, kept out of the views so every outcome and
/// path is tested. Every outcome that can be signed is held, so a stray tap never signs.
/// Screen-reader users get two taps instead of a hold, which cannot be performed with a
/// touch-exploration gesture.
final class SheetController {
  static let presenceHelpAfter = 3
  /// How long the armed second step stays live before it lapses.
  static let armWindowMillis: Int64 = 5000

  private let outcome: OutcomeKind
  private let reverted: Bool
  private var twoStepInsteadOfHold: Bool

  private(set) var step: SheetStep = .blocked
  private(set) var cancelsInARow = 0

  private let intentPending: Bool

  init(
    outcome: OutcomeKind, reverted: Bool, twoStepInsteadOfHold: Bool, checksPending: Bool = false,
    intentPending: Bool = false
  ) {
    self.outcome = outcome
    self.intentPending = intentPending
    self.reverted = reverted
    self.twoStepInsteadOfHold = twoStepInsteadOfHold
    self.checksPending = checksPending
    step = initialStep()
  }

  /// Presence alone never confirms a guarded request; the core rejects it, so the sheet asks for the PIN.
  var requiresPin: Bool { outcome == .guarded }

  /// After three cancelled prompts the sheet explains what signing needs.
  var showsPresenceHelp: Bool { cancelsInARow >= SheetController.presenceHelpAfter }

  private func initialStep() -> SheetStep {
    if outcome == .blocked { return .blocked }
    if intentPending { return .intent }
    if reverted { return .revertGate }
    return .control(controlGesture())
  }

  private func controlGesture() -> Gesture { twoStepInsteadOfHold ? .twoStepSign : .hold }

  private var overflows = false
  private var reachedEnd = false

  /// A Caution sheet whose scrolling area is longer than the screen keeps its control inactive
  /// until the user has scrolled to the end. VoiceOver reads every element in order, so it needs
  /// no scrolling to meet the rule.
  var reviewPending: Bool {
    (outcome == .caution || outcome == .guarded) && overflows && !reachedEnd && !twoStepInsteadOfHold
  }

  func contentOverflows(_ value: Bool) { overflows = value }

  func scrolledToEnd() { reachedEnd = true }

  /// The checks are still being drawn one by one, and the control waits until the last one has landed.
  private(set) var checksPending: Bool

  func checksShown() { checksPending = false }

  private var locked: Bool { reviewPending || checksPending }

  /// VoiceOver, Switch Control or Voice Control started or stopped while the sheet is open. The
  /// hold is swapped for the two-step control, or back, so the setting is never stale.
  func assistiveTechChanged(_ active: Bool) {
    if twoStepInsteadOfHold == active { return }
    twoStepInsteadOfHold = active
    switch step {
    case .control(.hold): if active { step = .control(.twoStepSign) }
    case .control(.twoStepSign), .control(.twoStepConfirm): if !active { step = .control(.hold) }
    default: break
    }
  }

  /// The "Sign" action offered on the hold control. It takes the same two steps as everyone who
  /// cannot hold: this arms the control, and a second activation within `armWindowMillis` signs.
  func armFromAction() {
    if locked { return }
    switch step {
    case .control(.hold), .control(.twoStepSign): step = .control(.twoStepConfirm)
    default: break
    }
  }

  /// The armed control timed out, so a stray second tap can no longer sign.
  func disarm() {
    if step == .control(.twoStepConfirm) { step = .control(.twoStepSign) }
  }

  func signAnyway() {
    if locked { return }
    if step == .revertGate { step = .acknowledge(ticked: false) }
  }

  func acknowledge(_ ticked: Bool) {
    if locked { return }
    if case .acknowledge = step {
      step = ticked ? .control(controlGesture()) : .acknowledge(ticked: false)
    }
  }

  /// A tap on the control, or the first screen-reader step. Returns true when presence is due.
  func tap() -> Bool {
    if locked { return false }
    guard case let .control(gesture) = step else { return false }
    switch gesture {
    case .twoStepConfirm: return requestPresence()
    case .twoStepSign:
      step = .control(.twoStepConfirm)
      return false
    case .hold: return false
    }
  }

  /// The hold ring filled. Returns true when presence is due.
  func holdCompleted() -> Bool {
    if locked { return false }
    if case .control(.hold) = step { return requestPresence() }
    return false
  }

  private func requestPresence() -> Bool {
    step = .presence
    return true
  }

  func presenceCancelled() {
    if step != .presence { return }
    cancelsInARow += 1
    step = reverted ? .revertGate : .control(controlGesture())
  }

  func presenceConfirmed() {
    if step == .presence {
      cancelsInARow = 0
      step = .signing
    }
  }
}
