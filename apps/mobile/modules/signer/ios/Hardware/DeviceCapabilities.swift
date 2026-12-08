import Foundation
import LocalAuthentication

/// What this phone offers, read without touching any signer state, so JavaScript can ask
/// synchronously from any thread.
enum DeviceCapabilities {
  static let biometricFlag = "bio.on"

  static func hasScreenLock() -> Bool {
    var error: NSError?
    return LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: &error)
  }

  static func biometricsEnrolled() -> Bool { Keychain.read(biometricFlag) != nil }

  static func snapshot() -> [String: Any] {
    var error: NSError?
    let biometrics = LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error)
    return [
      "screenLock": hasScreenLock(),
      "biometrics": biometrics ? (biometricsEnrolled() ? "enrolled" : "available") : "none",
      "hardware": EnclaveCrypto.isHardwareBacked ? "enclave" : "software",
    ]
  }
}

/// Whether a session is open, readable from any thread.
final class UnlockFlag: @unchecked Sendable {
  private let lock = NSLock()
  private var value = false

  func set(_ new: Bool) {
    lock.lock()
    value = new
    lock.unlock()
  }

  func get() -> Bool {
    lock.lock()
    defer { lock.unlock() }
    return value
  }
}
