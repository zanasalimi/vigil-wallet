import LocalAuthentication

/// Which biometric sensor the phone has, only so the app can name the button; the system prompt
/// decides the rest.
enum BiometricSensor: String, CaseIterable {
  case face, fingerprint, none

  /// Optic ID is a face-like scan for the label's purposes.
  static func of(_ type: LABiometryType) -> BiometricSensor {
    switch type {
    case .faceID, .opticID: return .face
    case .touchID: return .fingerprint
    default: return .none
    }
  }
}
