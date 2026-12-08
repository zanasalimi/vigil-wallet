import Foundation
import Security

/// Everything stored on disk, wrapped under the Enclave `wrap` key. Writing either member of a
/// pair rewraps both, so a snapshot taken before and after always shows both files changing.
final class VaultStorage {
  enum Name: String, CaseIterable {
    case slotA = "slot-a.blob"
    case slotB = "slot-b.blob"
    case storeA = "persona-a.store"
    case storeB = "persona-b.store"
    case salt = "install.salt"
    case filter = "install.filter"
    case bio = "bio.blob"
    /// The sealed backup file, shared by both personas.
    case backup = "backup.file"
    case marker = "install.marker"
  }

  private let crypto: EnclaveCrypto
  private let directory: URL

  init(crypto: EnclaveCrypto, directory: URL) {
    self.crypto = crypto
    self.directory = directory
  }

  static func standardDirectory() throws -> URL {
    let base = try FileManager.default.url(
      for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
    var url = base.appendingPathComponent("vigil-signer", isDirectory: true)
    try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try url.setResourceValues(values)
    return url
  }

  private func url(_ name: Name) -> URL { directory.appendingPathComponent(name.rawValue) }

  func read(_ name: Name) throws -> Data? {
    guard let blob = try? Data(contentsOf: url(name)) else { return nil }
    return try crypto.open(blob, with: .wrap)
  }

  func write(_ name: Name, _ data: Data) throws {
    try crypto.seal(data, with: .wrap).write(to: url(name), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
  }

  /// Writes the changed members and rewraps their partners, as one logical update.
  func update(_ changes: [Name: Data]) throws {
    var all = changes
    for pair in [[Name.slotA, .slotB], [.storeA, .storeB]] where pair.contains(where: { changes[$0] != nil }) {
      for name in pair where all[name] == nil {
        guard let existing = try read(name) else { throw EnclaveError.failed }
        all[name] = existing
      }
    }
    for (name, data) in all { try write(name, data) }
  }

  /// `backupFile` is set when the wallet was restored from a file, which stays the one to update.
  func saveProvisioned(_ blobs: Provisioned, backupFile: Data? = nil) throws {
    var all: [Name: Data] = [
      .slotA: blobs.slotA, .slotB: blobs.slotB, .storeA: blobs.storeA, .storeB: blobs.storeB,
      .salt: blobs.installSalt, .filter: blobs.filter,
    ]
    if let backupFile { all[.backup] = backupFile }
    try update(all)
    // The marker goes last: without it the next start treats the run as aborted.
    try write(.marker, Data([1]))
  }

  var isProvisioned: Bool { FileManager.default.fileExists(atPath: url(.marker).path) }

  /// Removes every file and Enclave key this module owns.
  func eraseEverything() {
    for name in Name.allCases { try? FileManager.default.removeItem(at: url(name)) }
    for slot in [SlotLetter.a, .b] {
      crypto.delete(.kek(slot))
      crypto.delete(.presence(slot))
    }
    crypto.delete(.wrap)
    crypto.delete(.bio)
    Keychain.deleteAll()
  }
}
