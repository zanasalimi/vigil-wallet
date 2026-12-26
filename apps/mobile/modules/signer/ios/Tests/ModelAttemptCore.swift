import Foundation

@testable import VigilSigner

/// The core's attempt rules written out again for the unit tests, where the Rust library is not
/// linked. It follows the core's encoding byte for byte, so the module's tests drive the same
/// state bytes the real functions produce.
final class ModelAttemptCore: AttemptCore {
  private struct State {
    var failures: UInt64 = 0
    var lastBoot: UInt64 = 0
    var lastUptime: UInt64 = 0
    var passwordWall: UInt64 = 0
    var passwordBoot: UInt64 = 0
    var passwordUptime: UInt64 = 0
    var seen = false
    var biometricFailures = 0
  }

  private static let free: UInt64 = 10
  private static let interval: UInt64 = 72 * 3_600
  private static let waits: [UInt64] = [30, 60, 300, 900, 3_600]
  private static let maxFailures = UInt64(UInt32.max)

  private var damaged: State {
    var state = State()
    state.failures = Self.maxFailures
    state.lastUptime = UInt64.max
    return state
  }

  private func wait(_ failures: UInt64) -> UInt64 {
    guard failures >= Self.free else { return 0 }
    return Self.waits[Int(min(failures - Self.free, UInt64(Self.waits.count - 1)))]
  }

  private func decode(_ bytes: Data) -> State {
    guard bytes.count == AttemptStateView.length, bytes.first == 1 else { return damaged }
    let raw = [UInt8](bytes)
    func number(_ from: Int, _ count: Int) -> UInt64 { raw[from..<(from + count)].reduce(0) { ($0 << 8) | UInt64($1) } }
    var state = State()
    state.failures = number(1, 4)
    state.lastBoot = number(5, 8)
    state.lastUptime = number(13, 8)
    state.passwordWall = number(21, 8)
    state.passwordBoot = number(29, 8)
    state.passwordUptime = number(37, 8)
    state.seen = raw[45] == 1
    state.biometricFailures = Int(raw[46])
    return state
  }

  private func encode(_ state: State) -> Data {
    var out: [UInt8] = [1]
    func put(_ value: UInt64, _ count: Int) { out += (0..<count).map { UInt8(truncatingIfNeeded: value >> UInt64(8 * (count - 1 - $0))) } }
    put(state.failures, 4)
    put(state.lastBoot, 8)
    put(state.lastUptime, 8)
    put(state.passwordWall, 8)
    put(state.passwordBoot, 8)
    put(state.passwordUptime, 8)
    out.append(state.seen ? 1 : 0)
    out.append(UInt8(state.biometricFailures))
    return Data(out)
  }

  func stateNew() -> Data { encode(State()) }

  func begin(_ state: Data, clock: AttemptClock) -> AttemptCheck {
    var current = decode(state)
    let wait = wait(current.failures)
    func counted(_ value: State) -> State {
      var next = value
      next.failures = min(value.failures + 1, Self.maxFailures)
      next.lastBoot = clock.bootId
      next.lastUptime = clock.uptimeSecs
      return next
    }
    guard current.lastBoot == clock.bootId, clock.uptimeSecs >= current.lastUptime else {
      current.lastBoot = clock.bootId
      current.lastUptime = clock.uptimeSecs
      return AttemptCheck(state: encode(wait == 0 ? counted(current) : current), waitSecs: wait)
    }
    let elapsed = clock.uptimeSecs - current.lastUptime
    if wait > elapsed { return AttemptCheck(state: encode(current), waitSecs: wait - elapsed) }
    return AttemptCheck(state: encode(counted(current)), waitSecs: 0)
  }

  func waitSecs(_ state: Data, clock: AttemptClock) -> UInt64 {
    let current = decode(state)
    let wait = wait(current.failures)
    guard current.lastBoot == clock.bootId, clock.uptimeSecs >= current.lastUptime else { return wait }
    let elapsed = clock.uptimeSecs - current.lastUptime
    return wait > elapsed ? wait - elapsed : 0
  }

  func passwordUnlocked(_ state: Data, clock: AttemptClock) -> Data {
    var current = decode(state)
    current.failures = 0
    current.passwordWall = clock.wallSecs
    current.passwordBoot = clock.bootId
    current.passwordUptime = clock.uptimeSecs
    current.seen = true
    current.biometricFailures = 0
    return encode(current)
  }

  func biometricResult(_ state: Data, matched: Bool) -> Data {
    var current = decode(state)
    current.biometricFailures = matched ? 0 : min(current.biometricFailures + 1, 255)
    return encode(current)
  }

  func failures(_ state: Data) -> UInt32 { UInt32(clamping: decode(state).failures) }

  func passwordRequired(_ state: Data, clock: AttemptClock) -> Bool {
    let current = decode(state)
    let wallOk = clock.wallSecs >= current.passwordWall && clock.wallSecs - current.passwordWall < Self.interval
    let bootOk =
      current.passwordBoot == clock.bootId && clock.uptimeSecs >= current.passwordUptime
      && clock.uptimeSecs - current.passwordUptime < Self.interval
    return !(current.seen && wallOk && bootOk && current.biometricFailures < 5)
  }
}

/// The record the counter wrote before the core kept it: JSON in the Keychain.
func legacyRecord(attempts: Int, biometricFailures: Int? = nil) -> Data {
  var fields: [String: Any] = ["attempts": attempts, "startedAtMillis": 123, "bootId": "5"]
  if let biometricFailures {
    fields["passwordWallMillis"] = 1_700_000_000_000
    fields["passwordElapsedMillis"] = 9_000
    fields["passwordBootId"] = "5"
    fields["biometricFailures"] = biometricFailures
  }
  // A dictionary of numbers and strings always encodes.
  return (try? JSONSerialization.data(withJSONObject: fields)) ?? Data()
}
