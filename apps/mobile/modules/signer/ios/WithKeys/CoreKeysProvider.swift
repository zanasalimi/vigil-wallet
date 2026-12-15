import Foundation

enum CoreKeysProvider {
  static func make() -> KeyCore? { CoreKeysAdapter() }
  static func makeAttempts() -> AttemptCore { CoreAttemptsAdapter() }
}
