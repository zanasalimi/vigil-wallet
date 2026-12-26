import Foundation

/// Where the "what were you trying to do?" step stands. The sheet is signable only once the core
/// has compared a pick and not blocked it: a pick alone clears nothing, and a blocked pick sends
/// the user back to choose again.
enum IntentState {
  case asking
  case comparing(chipId: String)
  /// The pick was ruled out. The same chips are offered again.
  case repick(chipId: String)
  case cleared(chipId: String)
}

final class IntentGate {
  private let chips: [IntentChip]
  private(set) var state: IntentState = .asking

  init(chips: [IntentChip]) { self.chips = chips }

  var signable: Bool {
    if case .cleared = state { return true }
    return false
  }

  /// The pick the signature must be made with; nil until the core has cleared one.
  var clearedChipId: String? {
    if case let .cleared(chipId) = state { return chipId }
    return nil
  }

  /// True when the core should compare this pick now. An id the core did not offer is ignored.
  func pick(_ chipId: String) -> Bool {
    guard chips.contains(where: { $0.id == chipId }) else { return false }
    switch state {
    case .asking, .repick:
      state = .comparing(chipId: chipId)
      return true
    case .comparing, .cleared:
      return false
    }
  }

  func compared(blocked: Bool) {
    guard case let .comparing(chipId) = state else { return }
    // A decoy is never cleared, whatever the core returned for it.
    let decoy = chips.first { $0.id == chipId }?.kind == .decoy
    state = blocked || decoy ? .repick(chipId: chipId) : .cleared(chipId: chipId)
  }

  /// The core could not compare: the user is asked again and nothing is cleared.
  func compareFailed() {
    if case .comparing = state { state = .asking }
  }
}
