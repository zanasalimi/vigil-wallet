import Foundation

/// This build's generated bindings do not include the key functions yet. The module still
/// installs the trust anchor and serves development fixtures; every key call is refused.
enum CoreKeysProvider {
  static func make() -> KeyCore? { nil }
}
