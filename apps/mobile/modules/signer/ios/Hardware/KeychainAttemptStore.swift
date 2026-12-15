import Darwin
import Foundation

/// The attempt state, kept in the Keychain so deleting app files does not reset it. It is the
/// bytes the core wrote, or the older JSON record that the counter converts on first read.
final class KeychainAttemptStore: AttemptStore {
  private static let account = "attempts"

  func read() -> Data? { Keychain.read(Self.account) }

  func write(_ state: Data) throws {
    guard Keychain.write(Self.account, state) else { throw AttemptStoreError() }
  }
}

/// The clocks the core reads. The boot id is the kernel boot time: if the wall clock is changed it
/// shifts too, which only restarts a wait in full, never shortens one. The uptime comes from the
/// continuous clock, which keeps counting while the phone sleeps.
final class DeviceBootClock: BootClock {
  func now() -> AttemptClock {
    AttemptClock(
      wallSecs: UInt64(max(Date().timeIntervalSince1970, 0)), bootId: bootId(),
      uptimeSecs: UInt64(elapsedMillis() / 1_000))
  }

  func elapsedMillis() -> Int64 {
    Int64(clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW) / 1_000_000)
  }

  private func bootId() -> UInt64 {
    var mib = [CTL_KERN, KERN_BOOTTIME]
    var value = timeval()
    var size = MemoryLayout<timeval>.stride
    guard sysctl(&mib, 2, &value, &size, nil, 0) == 0 else { return 0 }
    return UInt64(max(value.tv_sec, 0))
  }
}
