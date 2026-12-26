import Foundation

enum EraseRoute: Equatable { case askPassword, askDeviceCredential, refused, invalid }

/// Which proof an erase needs. The in-app dialog is only a question, never a gate, so every route
/// that is allowed to erase has a native check behind it, and anything else is refused.
enum EraseGate {
  static func route(_ auth: String, sessionOpen: Bool, hasScreenLock: Bool) -> EraseRoute {
    switch auth {
    case "password":
      return sessionOpen ? .askPassword : .refused
    case "device":
      // The device path is for a locked wallet whose password is forgotten. With a session open the
      // password is known, and without a screen lock there is nothing native to ask.
      return !sessionOpen && hasScreenLock ? .askDeviceCredential : .refused
    default:
      return .invalid
    }
  }
}
