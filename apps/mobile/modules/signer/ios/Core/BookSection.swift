import Foundation

/// The app handed over a store document that is not a JSON object.
struct UnreadableDocument: Error, Equatable {}

/// The part of a persona's sealed document that only native code writes: the core's pairing book,
/// this persona's share of the install's alert filter and whether the guardian words passed their
/// check. The signing context is filled from here, never from anything JavaScript sends.
///
/// The book is stored in a frame of one fixed size. The sealed store already hides the document's
/// length on disk, but the document is also parsed, copied and re-encoded on every write, and that
/// work grows with its length. With the book always the same size, both personas of an install do
/// the same work and hold documents of the same length whatever they own or guard, so neither the
/// second password's wallet nor the number of vaults shows through either.
enum BookSection {
  /// The core refuses to decode a book larger than this, so every book it can write fits.
  static let maxBookBytes = 64 * 1024

  private static let lengthBytes = 4
  static let frameBytes = lengthBytes + maxBookBytes

  /// The words-check date is written at a fixed width, so marking it does not change the length.
  private static let checkedDigits = 20

  private static let sectionKey = "native"
  private static let bookKey = "book"
  private static let insertsKey = "filterInserts"
  private static let wordsKey = "guardianWordsChecked"
  private static let walletsKey = "wallets"

  /// The wallet list has one size whatever it holds, which is what the core's encoding gives.
  static let walletListBytes = 1040

  /// What the native section of a document holds.
  enum Stored {
    case nothing
    case book(Data)
    /// The pairing record native code kept before the book, as its JSON section.
    case record(Data)
    /// A section that exists but cannot be read. Writing over it would drop every pairing.
    case unreadable
  }

  /// What the native section holds as the wallet list.
  enum StoredWallets: Equatable {
    case absent
    case list(Data)
    /// Present but not a list of the fixed size. It is never overwritten: that could drop imported wallets.
    case unreadable
  }

  /// The book behind a four-byte length, padded with zeros to `frameBytes`.
  static func frame(_ book: Data) throws -> Data {
    guard book.count <= maxBookBytes else { throw BookFailure(code: .unreadable) }
    var out = [UInt8](repeating: 0, count: frameBytes)
    let length = UInt32(book.count)
    out[0] = UInt8(length >> 24)
    out[1] = UInt8((length >> 16) & 0xff)
    out[2] = UInt8((length >> 8) & 0xff)
    out[3] = UInt8(length & 0xff)
    out.replaceSubrange(lengthBytes..<(lengthBytes + book.count), with: book)
    return Data(out)
  }

  static func unframe(_ frame: Data) -> Data? {
    guard frame.count == frameBytes else { return nil }
    let bytes = [UInt8](frame)
    let length = Int(bytes[0]) << 24 | Int(bytes[1]) << 16 | Int(bytes[2]) << 8 | Int(bytes[3])
    guard length <= maxBookBytes else { return nil }
    return Data(bytes[lengthBytes..<(lengthBytes + length)])
  }

  static func read(_ document: Data?) -> Stored {
    guard let root = parse(document), root[sectionKey] != nil else { return .nothing }
    guard let section = root[sectionKey] as? [String: Any] else { return .unreadable }
    guard section[bookKey] != nil else {
      guard let json = try? serialise(section) else { return .unreadable }
      return .record(json)
    }
    guard let text = section[bookKey] as? String, text.utf8.count % 4 == 0, let frame = Data(base64Encoded: text),
      let book = unframe(frame)
    else { return .unreadable }
    return .book(book)
  }

  static func wallets(_ document: Data?) -> StoredWallets {
    guard let section = parse(document)?[sectionKey] as? [String: Any], section[walletsKey] != nil else { return .absent }
    guard let text = section[walletsKey] as? String, text.utf8.count % 4 == 0, let bytes = Data(base64Encoded: text) else {
      return .unreadable
    }
    return bytes.count == walletListBytes ? .list(bytes) : .unreadable
  }

  /// `document` with its native section replaced by `book`, the `inserts`, the words check it had and the wallet
  /// list. A nil `wallets` keeps the list the document holds, so a write about something else never touches it.
  static func write(_ document: Data?, book: Data, inserts: String, wallets: Data? = nil) throws -> Data {
    // The store starts as an empty map; the app's own reader takes the version tag as its sign of a document it wrote.
    var root = parse(document) ?? ["v": 1]
    let previous = root[sectionKey] as? [String: Any]
    let checked = previous?[wordsKey] as? String
    if let wallets, wallets.count != walletListBytes { throw BookFailure(code: .unreadable) }
    let list = wallets?.base64EncodedString() ?? previous?[walletsKey] as? String
    var section: [String: Any] = [
      bookKey: try frame(book).base64EncodedString(),
      insertsKey: inserts,
      wordsKey: checked ?? String(repeating: "0", count: checkedDigits),
    ]
    if let list { section[walletsKey] = list }
    root[sectionKey] = section
    return try serialise(root)
  }

  /// The base64 inserts to take out of the filter, from the sealed section only: the app's own fields never choose them.
  static func inserts(_ document: Data?) -> String {
    guard let section = parse(document)?[sectionKey] as? [String: Any] else { return "" }
    return section[insertsKey] as? String ?? ""
  }

  static func guardianWordsChecked(_ document: Data?) -> Bool {
    guard let section = parse(document)?[sectionKey] as? [String: Any],
      let text = section[wordsKey] as? String, let value = Int64(text)
    else { return false }
    return value > 0
  }

  /// Records that the guardian words passed their check at `unixSeconds`. Only a stored book carries it.
  static func markGuardianWordsChecked(_ document: Data, unixSeconds: Int64) throws -> Data {
    guard var root = parse(document), var section = root[sectionKey] as? [String: Any] else {
      throw UnreadableDocument()
    }
    let digits = String(unixSeconds)
    section[wordsKey] = String(repeating: "0", count: max(0, checkedDigits - digits.count)) + digits
    root[sectionKey] = section
    return try serialise(root)
  }

  /// The document the app wants to store, with its own claim to the native section replaced by what is stored.
  /// Anything that is not a JSON object is refused: written as it is, it would leave the stored document
  /// without a native section and the next read would see a phone that is paired with nobody.
  static func carryOver(stored: Data?, incoming: Data) throws -> Data {
    guard var root = parse(incoming) else { throw UnreadableDocument() }
    let kept = parse(stored)?[sectionKey]
    root.removeValue(forKey: sectionKey)
    if let kept { root[sectionKey] = kept }
    return try serialise(root)
  }

  private static func parse(_ document: Data?) -> [String: Any]? {
    guard let document, !document.isEmpty else { return nil }
    return (try? JSONSerialization.jsonObject(with: document)) as? [String: Any]
  }

  // Slashes stay as they are: an escaped one is two bytes, which would make a document's length depend on its content.
  private static func serialise(_ root: [String: Any]) throws -> Data {
    do {
      return try JSONSerialization.data(withJSONObject: root, options: [.sortedKeys, .withoutEscapingSlashes])
    } catch {
      throw UnreadableDocument()
    }
  }
}
