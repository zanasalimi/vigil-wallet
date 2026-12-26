import Foundation

/// Reads a private key as people write it: 64 hex digits, with or without a 0x prefix and stray spaces around it.
enum ImportKeyText {
  private static let keyBytes = 32

  /// The 32 key bytes, or nil when `typed` is not exactly one key. The caller wipes both buffers.
  static func parse(_ typed: Data) -> Data? {
    var bytes = [UInt8](typed)
    defer { for index in bytes.indices { bytes[index] = 0 } }
    while let first = bytes.first, isSpace(first) { bytes.removeFirst() }
    while let last = bytes.last, isSpace(last) { bytes.removeLast() }
    if bytes.count >= 2, bytes[0] == 0x30, bytes[1] == 0x78 || bytes[1] == 0x58 { bytes.removeFirst(2) }
    guard bytes.count == keyBytes * 2 else { return nil }
    var key = [UInt8](repeating: 0, count: keyBytes)
    for index in 0..<keyBytes {
      guard let high = digit(bytes[2 * index]), let low = digit(bytes[2 * index + 1]) else {
        for position in key.indices { key[position] = 0 }
        return nil
      }
      key[index] = high << 4 | low
    }
    return Data(key)
  }

  /// Whether `typed` already holds a character no key can have, so the window can say so while it is typed. A key that
  /// is merely short or long is incomplete, not malformed.
  static func hasNonHex(_ typed: Data) -> Bool {
    var bytes = [UInt8](typed)
    defer { for index in bytes.indices { bytes[index] = 0 } }
    while let first = bytes.first, isSpace(first) { bytes.removeFirst() }
    while let last = bytes.last, isSpace(last) { bytes.removeLast() }
    if bytes.count >= 2, bytes[0] == 0x30, bytes[1] == 0x78 || bytes[1] == 0x58 { bytes.removeFirst(2) }
    return bytes.contains { digit($0) == nil }
  }

  private static func isSpace(_ byte: UInt8) -> Bool { byte == 0x20 || byte == 0x0a || byte == 0x0d || byte == 0x09 }

  private static func digit(_ byte: UInt8) -> UInt8? {
    switch byte {
    case 0x30...0x39: return byte - 0x30
    case 0x61...0x66: return byte - 0x61 + 10
    case 0x41...0x46: return byte - 0x41 + 10
    default: return nil
    }
  }
}
