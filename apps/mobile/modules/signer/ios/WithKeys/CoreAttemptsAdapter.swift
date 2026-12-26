import CoreFfi
import Foundation

/// The core's attempt functions. Generated names carry the `CoreFfi.` prefix because this module
/// declares plain types of the same names.
final class CoreAttemptsAdapter: AttemptCore {
  private func ffi(_ clock: AttemptClock) -> CoreFfi.Clock {
    CoreFfi.Clock(wallSecs: clock.wallSecs, bootId: clock.bootId, uptimeSecs: clock.uptimeSecs)
  }

  func stateNew() -> Data { CoreFfi.attemptStateNew() }

  func begin(_ state: Data, clock: AttemptClock) -> AttemptCheck {
    let check = CoreFfi.attemptBegin(state: state, clock: ffi(clock))
    return AttemptCheck(state: check.state, waitSecs: check.waitSecs)
  }

  func waitSecs(_ state: Data, clock: AttemptClock) -> UInt64 {
    CoreFfi.attemptWaitSecs(state: state, clock: ffi(clock))
  }

  func passwordUnlocked(_ state: Data, clock: AttemptClock) -> Data {
    CoreFfi.attemptPasswordUnlocked(state: state, clock: ffi(clock))
  }

  func biometricResult(_ state: Data, matched: Bool) -> Data {
    CoreFfi.attemptBiometricResult(state: state, matched: matched)
  }

  func passwordRequired(_ state: Data, clock: AttemptClock) -> Bool {
    CoreFfi.passwordRequired(state: state, clock: ffi(clock))
  }

  func failures(_ state: Data) -> UInt32 { CoreFfi.attemptFailures(state: state) }
}
