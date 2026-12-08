import Foundation

/// Where the install keeps its alert state. `VaultStorage` is the real one; tests use memory.
protocol InstallAlertStorage: AnyObject {
  func readFlags() throws -> Data?
  func writeFlags(_ payload: Data) throws
  func readSalt() throws -> Data
  func readFilter() throws -> Data
  func writeFilter(_ filter: Data) throws
}

/// The install's alert state: the public flag cache and the union filter. Both are the same
/// whichever persona is open, so each call reads and writes the same files in the same way for
/// either one, and the cache and the push handler work with no PIN entered.
final class InstallAlerts {
  private let storage: InstallAlertStorage
  private let core: WakeCore

  init(storage: InstallAlertStorage, core: WakeCore) {
    self.storage = storage
    self.core = core
  }

  /// The cache as the app serialised it; nil on an install that has none yet.
  func loadFlags() throws -> String? {
    try storage.readFlags().map { String(decoding: $0, as: UTF8.self) }
  }

  func saveFlags(_ text: String) throws { try storage.writeFlags(Data(text.utf8)) }

  /// Whether anything in a fetched feed deserves the fixed notification. The core verifies each
  /// page again against the pinned key; a page that does not verify counts as nothing, never as
  /// safe or as an alert.
  func wakeMatches(_ pages: [FeedPage]) throws -> Bool {
    let salt = try storage.readSalt()
    let filter = try storage.readFilter()
    return pages.contains { page in
      (try? core.wakeMatches(page, installSalt: salt, filter: filter)) ?? false
    }
  }

  /// Swaps the open persona's inserts in the union filter for `own` and stores the result.
  /// Returns the persona's inserts, which it keeps in its own sealed store for the next call.
  func updateFilter(session: FilterSession, previousInserts: Data, own: [FilterEntry]) throws -> Data {
    let updated = try session.updateFilter(
      installSalt: try storage.readSalt(), filter: try storage.readFilter(),
      previousInserts: previousInserts, own: own)
    try storage.writeFilter(updated.filter)
    return updated.inserts
  }

  private static let requestHashBytes = 32

  /// Pages as JavaScript hands them over: the envelope in base64, the request hash in hex. One
  /// that does not decode, or whose hash has the wrong length, is left out, which reads as a
  /// page that did not verify.
  static func pages(from raw: [[String: Any]]) -> [FeedPage] {
    raw.compactMap { entry in
      guard let envelope = (entry["envelope"] as? String).flatMap({ Data(base64Encoded: $0) }),
        let hash = (entry["requestHash"] as? String).flatMap(Self.hex),
        hash.count == requestHashBytes
      else { return nil }
      return FeedPage(envelope: envelope, requestHash: hash)
    }
  }

  private static func hex(_ text: String) -> Data? {
    guard text.count.isMultiple(of: 2) else { return nil }
    var bytes = Data(capacity: text.count / 2)
    var index = text.startIndex
    while index < text.endIndex {
      let next = text.index(index, offsetBy: 2)
      guard let byte = UInt8(text[index..<next], radix: 16) else { return nil }
      bytes.append(byte)
      index = next
    }
    return bytes
  }
}

extension VaultStorage: InstallAlertStorage {
  func readSalt() throws -> Data {
    guard let salt = try read(.salt) else { throw SignerError.notProvisioned }
    return salt
  }

  func readFilter() throws -> Data {
    guard let filter = try read(.filter) else { throw SignerError.notProvisioned }
    return filter
  }

  func writeFilter(_ filter: Data) throws { try update([.filter: filter]) }
}
