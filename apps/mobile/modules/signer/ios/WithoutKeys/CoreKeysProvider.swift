import Foundation

/// This build's generated bindings do not include the key functions yet. The module still
/// installs the trust anchor and serves development fixtures; every key call is refused.
enum CoreKeysProvider {
  static func make() -> KeyCore? { nil }
  static func makeAttempts() -> AttemptCore { ClosedAttempts() }
}

/// Without the core nothing can unlock, so every attempt is refused for the longest wait and the
/// password is always required, which is the same answer the core gives for a damaged state.
final class ClosedAttempts: AttemptCore {
  private static let longestWaitSecs: UInt64 = 3_600

  func stateNew() -> Data { Data() }
  func begin(_ state: Data, clock: AttemptClock) -> AttemptCheck {
    AttemptCheck(state: state, waitSecs: Self.longestWaitSecs)
  }
  func waitSecs(_ state: Data, clock: AttemptClock) -> UInt64 { Self.longestWaitSecs }
  func passwordUnlocked(_ state: Data, clock: AttemptClock) -> Data { state }
  func biometricResult(_ state: Data, matched: Bool) -> Data { state }
  func passwordRequired(_ state: Data, clock: AttemptClock) -> Bool { true }
}
