import Foundation

/// Facts about this install that no persona owns. For now the one fact is the set of device-check
/// signals the person has already been told about, so the warning shows once per set and not once
/// per password. It is a bit set, not a secret, so it is a plain file, kept apart from the vault's
/// directory because erasing the wallet must not make the warning show again.
final class InstallFacts {
  private static let name = "install.facts"
  private static let size = 4

  private let directory: URL

  init(directory: URL) { self.directory = directory }

  static func standardDirectory() throws -> URL {
    let base = try FileManager.default.url(
      for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
    var url = base.appendingPathComponent("vigil-install", isDirectory: true)
    try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try url.setResourceValues(values)
    return url
  }

  private var file: URL { directory.appendingPathComponent(Self.name) }

  /// Nil when nothing was saved, and also when the record cannot be read, which shows the warning again.
  func warningSeen() -> Int? {
    guard let data = try? Data(contentsOf: file), data.count == Self.size else { return nil }
    return Int(data.reduce(UInt32(0)) { ($0 << 8) | UInt32($1) })
  }

  func saveWarningSeen(_ signalSet: Int) throws {
    let value = UInt32(truncatingIfNeeded: signalSet)
    let bytes = (0..<Self.size).map { UInt8(truncatingIfNeeded: value >> UInt32(8 * (Self.size - 1 - $0))) }
    try Data(bytes).write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
  }
}
