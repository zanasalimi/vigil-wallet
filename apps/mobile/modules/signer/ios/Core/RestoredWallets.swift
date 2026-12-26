import Foundation

/// Puts the wallet list of a backup into the sealed store a restore is about to write, so the names are stored in the
/// same write as the keys and never wait in memory for a later one. Anything that goes wrong throws: a restore that
/// cannot keep the list does not happen at all.
enum RestoredWallets {
  /// `sealedStore` with `restored` as its list. `createList` is the core's reconcile of the restored list against the
  /// book; `emptyBook` stands in when the store holds no book yet, as it does straight after a restore.
  static func seal(
    sealedStore: Data, restored: Data, emptyBook: Data,
    open: (Data) throws -> Data,
    createList: (_ book: Data, _ restored: Data) throws -> Data,
    seal: (Data) throws -> Data
  ) throws -> Data {
    var document = try open(sealedStore)
    defer { wipe(&document) }
    let book: Data
    switch BookSection.read(document) {
    case let .book(stored): book = stored
    case .nothing: book = emptyBook
    // A section that is not a book cannot be written over without dropping what it holds.
    default: throw BookFailure(code: .unreadable)
    }
    var next = try BookSection.write(
      document, book: book, inserts: BookSection.inserts(document), wallets: try createList(book, restored))
    defer { wipe(&next) }
    return try seal(next)
  }
}
