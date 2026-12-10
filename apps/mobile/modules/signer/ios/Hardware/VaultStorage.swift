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
    /// The public flag cache and feed cursor, padded to one size.
    case flags = "install.flags"
    case bio = "bio.blob"
    /// The sealed backup file, shared by both personas.
    case backup = "backup.file"
    case marker = "install.marker"

    /// The store a persona keeps its documents in.
    static func store(of slot: SlotLetter) -> Name { slot == .b ? .storeB : .storeA }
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

  /// Room for 500 flags with their facts; one size for every install, so the file says nothing.
  static let flagsCapacity = 512 * 1024
  private static let lengthBytes = 4

  /// The flag cache as the app serialised it. Nil on an install that predates the cache; empty
  /// until the first fetch. Needs no persona, so the push handler can read it.
  func readFlags() throws -> Data? {
    guard let padded = try read(.flags) else { return nil }
    guard padded.count == Self.flagsCapacity else { throw EnclaveError.failed }
    let length = padded.prefix(Self.lengthBytes).reduce(0) { ($0 << 8) | Int($1) }
    guard length <= Self.flagsCapacity - Self.lengthBytes else { throw EnclaveError.failed }
    return padded.subdata(in: Self.lengthBytes..<(Self.lengthBytes + length))
  }

  /// Stored padded, so the file looks the same whatever the feed holds. Throws when it does not
  /// fit and leaves the old cache in place.
  func writeFlags(_ payload: Data) throws {
    try write(.flags, Self.padFlags(payload))
  }

  static func padFlags(_ payload: Data) throws -> Data {
    guard payload.count <= flagsCapacity - lengthBytes else { throw EnclaveError.failed }
    var padded = Data(capacity: flagsCapacity)
    withUnsafeBytes(of: UInt32(payload.count).bigEndian) { padded.append(contentsOf: $0) }
    padded.append(payload)
    padded.append(Data(count: flagsCapacity - padded.count))
    return padded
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
      .salt: blobs.installSalt, .filter: blobs.filter, .flags: try Self.padFlags(Data()),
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
