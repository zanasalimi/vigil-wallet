import Foundation
import Security

/// Generic-password items for small shared state such as the attempt counter. Items never leave
/// this device and are readable once the phone has been unlocked after boot, because the push
/// handler runs while the app is locked.
enum Keychain {
  private static let service = "app.vigil.signer"

  private static func query(_ account: String) -> [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
    ]
  }

  static func read(_ account: String) -> Data? {
    var request = query(account)
    request[kSecReturnData as String] = true
    request[kSecMatchLimit as String] = kSecMatchLimitOne
    var item: CFTypeRef?
    guard SecItemCopyMatching(request as CFDictionary, &item) == errSecSuccess else { return nil }
    return item as? Data
  }

  @discardableResult
  static func write(_ account: String, _ data: Data) -> Bool {
    let update = [kSecValueData as String: data]
    let status = SecItemUpdate(query(account) as CFDictionary, update as CFDictionary)
    if status == errSecSuccess { return true }
    var add = query(account)
    add[kSecValueData as String] = data
    add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    return SecItemAdd(add as CFDictionary, nil) == errSecSuccess
  }

  static func delete(_ account: String) {
    SecItemDelete(query(account) as CFDictionary)
  }

  static func deleteAll() {
    SecItemDelete([
      kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
    ] as CFDictionary)
  }
}
