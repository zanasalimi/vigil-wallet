import Darwin
import Foundation

/// The attempt counter, kept in the Keychain so deleting app files does not reset it.
final class KeychainAttemptStore: AttemptStore {
  // Records written before the password stamp existed lack the optional fields and read as
  // unstamped, which asks for the password once.
  private struct Stored: Codable {
    let attempts: Int
    let startedAtMillis: Int64
    let bootId: String
    var passwordWallMillis: Int64?
    var passwordElapsedMillis: Int64?
    var passwordBootId: String?
    var biometricFailures: Int?
  }

  private static let account = "attempts"

  func read() -> AttemptRecord? {
    guard let data = Keychain.read(Self.account),
      let stored = try? JSONDecoder().decode(Stored.self, from: data)
    else { return nil }
    var stamp: PasswordStamp?
    if let wall = stored.passwordWallMillis, let elapsed = stored.passwordElapsedMillis,
      let boot = stored.passwordBootId
    {
      stamp = PasswordStamp(wallMillis: wall, elapsedMillis: elapsed, bootId: boot)
    }
    return AttemptRecord(
      attempts: stored.attempts, startedAtMillis: stored.startedAtMillis, bootId: stored.bootId,
      passwordAt: stamp, biometricFailures: stored.biometricFailures ?? 0)
  }

  func write(_ record: AttemptRecord) throws {
    let stored = Stored(
      attempts: record.attempts, startedAtMillis: record.startedAtMillis, bootId: record.bootId,
      passwordWallMillis: record.passwordAt?.wallMillis, passwordElapsedMillis: record.passwordAt?.elapsedMillis,
      passwordBootId: record.passwordAt?.bootId, biometricFailures: record.biometricFailures)
    guard let data = try? JSONEncoder().encode(stored), Keychain.write(Self.account, data) else {
      throw AttemptStoreError()
    }
  }
}

/// Continuous time since boot that keeps counting while the phone sleeps. The boot id is the
/// kernel boot time: if the wall clock is changed it shifts too, which only restarts a delay
/// in full, never shortens one.
final class DeviceBootClock: BootClock {
  func elapsedMillis() -> Int64 {
    Int64(clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW) / 1_000_000)
  }

  func bootId() -> String {
    var mib = [CTL_KERN, KERN_BOOTTIME]
    var value = timeval()
    var size = MemoryLayout<timeval>.stride
    guard sysctl(&mib, 2, &value, &size, nil, 0) == 0 else { return "unknown" }
    return "\(value.tv_sec)"
  }
}
