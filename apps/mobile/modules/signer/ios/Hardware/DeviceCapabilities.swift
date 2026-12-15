import Foundation
import LocalAuthentication

/// What this phone offers, read without touching any signer state, so JavaScript can ask
/// synchronously from any thread.
enum DeviceCapabilities {
  static let biometricFlag = "bio.on"
  /// Set when the enrolled biometrics changed, until the password opens the wallet.
  static let changedFlag = "bio.changed"
  /// Set while biometrics are off because they changed, until they are turned on again.
  static let offByChangeFlag = "bio.off"

  static func hasScreenLock() -> Bool {
    var error: NSError?
    return LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: &error)
  }

  static func biometricsEnrolled() -> Bool { Keychain.read(biometricFlag) != nil }

  static func biometricsChanged() -> Bool { Keychain.read(changedFlag) != nil }

  static func biometricsOffByChange() -> Bool { Keychain.read(offByChangeFlag) != nil }

  /// The sensor type is only filled in once the policy has been evaluated for availability.
  static func biometricKind() -> BiometricSensor {
    let context = LAContext()
    var error: NSError?
    _ = context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error)
    return .of(context.biometryType)
  }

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
