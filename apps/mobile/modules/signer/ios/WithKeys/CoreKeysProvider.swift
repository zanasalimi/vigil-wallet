import Foundation

enum CoreKeysProvider {
  static func make() -> KeyCore? { CoreKeysAdapter() }
}
