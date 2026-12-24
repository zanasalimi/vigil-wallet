import Foundation

/// Where the open persona's wallet list lives. Each write is one sealed write of the whole document.
protocol WalletStorage: AnyObject {
  func read() throws -> BookSection.StoredWallets
  /// The pairing book, or an empty one where there is none; throws `WalletFailure` with `.unreadable` for a book that
  /// cannot be read.
  func book() throws -> Data
  /// Stores `list`, with `book` when the book changed too and `slotBlob` when an imported key changed, all in one
  /// write so a crash cannot leave a list that names a key which is not there.
  func write(list: Data, book: Data?, slotBlob: Data?) throws
}

/// A wallet as the app sees it.
struct WalletRow: Equatable {
  let entry: WalletEntryData
  let ownsVault: Bool
}

struct WalletsOverview: Equatable {
  let wallets: [WalletRow]
  let limit: Int
  let keysExhausted: Bool
  let discoveryPending: Bool
  let backupStale: Bool
  /// Import slots that hold a key and have no entry, as of the last reconcile.
  let unlisted: Int
}

enum WalletsResult: Equatable {
  case ok(WalletsOverview)
  /// The stored list cannot be read; only the first derived wallet signs, from a list kept in memory.
  case unreadable(first: WalletRow)
  case locked
}

/// A wallet that left the list because its account became the guardian key.
struct DroppedWallet: Equatable {
  let id: UInt32
  let name: String
}

/// The wallet list of the open persona, held in memory while the session is open. Every rule is the core's: this
/// class reads the stored list, hands it to one core transition and stores exactly the bytes that come back. A list
/// that cannot be read is never overwritten; signing then goes through a list made in memory, which holds only the
/// first derived wallet and is never stored.
final class WalletBook {
  private struct Loaded {
    let list: Data
    let view: WalletListViewData
    let addresses: [String]
    let unlisted: Int
  }

  private let core: WalletCore
  private let session: WalletSession
  private let storage: WalletStorage
  private let owners: () -> Set<UInt32>
  private let onChanged: ([DroppedWallet]) -> Void
  private let lock = NSRecursiveLock()
  private var loaded: Loaded?
  private var fallback: (list: Data, first: WalletEntryData)?
  private var isOpen = false

  init(
    core: WalletCore, session: WalletSession, storage: WalletStorage, owners: @escaping () -> Set<UInt32>,
    onChanged: @escaping ([DroppedWallet]) -> Void
  ) {
    self.core = core
    self.session = session
    self.storage = storage
    self.owners = owners
    self.onChanged = onChanged
  }

  private func locked<T>(_ body: () throws -> T) rethrows -> T {
    lock.lock()
    defer { lock.unlock() }
    return try body()
  }

  /// Reads the stored list and reconciles it with the keys. Writes only when the reconciliation changed it. An absent
  /// list is made here as well, for a persona whose first-open write did not land.
  func open() throws {
    try locked {
      isOpen = true
      loaded = nil
      fallback = nil
      do {
        switch try storage.read() {
        case .unreadable: try useFallback()
        case .absent: try adopt(try session.walletListCreate(book: try storage.book(), restored: nil), previous: nil)
        case let .list(bytes): try reconcile(bytes)
        }
      } catch let failure as WalletFailure where failure.code == .unreadable {
        try useFallback()
      }
    }
  }

  func close() {
    locked {
      isOpen = false
      loaded = nil
      fallback = nil
    }
  }


  private func reconcile(_ stored: Data) throws {
    do {
      _ = try core.view(stored)
      let book = try storage.book()
      try adopt(try session.walletListReconcile(list: stored, book: book), previous: stored)
    } catch let failure as WalletFailure where failure.code == .unreadable {
      try useFallback()
    }
  }

  private func adopt(_ reconciled: WalletReconciledData, previous: Data?) throws {
    let changed = previous == nil || reconciled.list != previous
    if changed { try storage.write(list: reconciled.list, book: nil, slotBlob: nil) }
    try install(reconciled.list, unlisted: reconciled.unlisted)
    if changed { notify(reconciled.changes) }
  }

  private func install(_ list: Data, unlisted: Int) throws {
    loaded = Loaded(list: list, view: try core.view(list), addresses: try session.walletAddresses(list: list), unlisted: unlisted)
    fallback = nil
  }

  private func useFallback() throws {
    loaded = nil
    // The core builds a list of the first wallet and nothing else, so no other wallet id can sign while the stored
    // list cannot be trusted.
    let list = try session.walletListFallback()
    let entries = try core.view(list).entries
    let firstIndex = try session.firstWalletIndex()
    guard let first = entries.first(where: { entry in
      if case let .derived(index) = entry.kind { return index == firstIndex }
      return false
    }) else { throw WalletFailure(code: .internal) }
    fallback = (list, first)
  }

  private func notify(_ changes: [ReconciledData]) {
    onChanged(
      changes.compactMap { change in
        guard case let .becameGuardian(id, name) = change else { return nil }
        return DroppedWallet(id: id, name: name)
      })
  }

  private func row(_ entry: WalletEntryData, owned: Set<UInt32>) -> WalletRow {
    if case let .derived(index) = entry.kind { return WalletRow(entry: entry, ownsVault: owned.contains(index)) }
    return WalletRow(entry: entry, ownsVault: false)
  }

  func result() -> WalletsResult {
    locked {
      guard isOpen else { return .locked }
      let owned = owners()
      guard let now = loaded else {
        return fallback.map { .unreadable(first: row($0.first, owned: owned)) } ?? .locked
      }
      return .ok(
        WalletsOverview(
          wallets: now.view.entries.map { row($0, owned: owned) }, limit: core.maxWallets(),
          keysExhausted: now.view.keysExhausted, discoveryPending: now.view.discoveryPending,
          backupStale: now.view.backupStale, unlisted: now.unlisted))
    }
  }

  /// The list a signature is resolved against: the stored one, or the in-memory one while the stored list is unreadable.
  func signingList() throws -> Data {
    try locked {
      guard isOpen else { throw WalletFailure(code: .locked) }
      guard let list = loaded?.list ?? fallback?.list else { throw WalletFailure(code: .locked) }
      return list
    }
  }

  /// What a backup file is made from. Never the in-memory list: a file made from it would drop every other wallet.
  func backupList() throws -> Data { try storedList() }

  /// The stored list for a call that must not run on the in-memory one: everything that changes the list.
  func storedList() throws -> Data {
    try locked {
      guard isOpen else { throw WalletFailure(code: .locked) }
      guard let list = loaded?.list else { throw WalletFailure(code: .unreadable) }
      return list
    }
  }

  func full() -> Bool { locked { loaded?.view.full ?? false } }

  /// The wallet id of the derived wallet at account `index`, or nil.
  func walletOfAccount(_ index: UInt32) -> UInt32? {
    locked { loaded?.view.entries.first(where: { $0.kind == .derived(index: index) })?.id }
  }

  /// Always eight addresses: the listed wallets' and inert ones for the empty positions.
  func addressesForRefresh() throws -> [String] {
    try locked {
      guard isOpen else { throw WalletFailure(code: .locked) }
      return loaded?.addresses ?? (0..<8).map { core.padAddress(position: $0) }
    }
  }

  func checkName(_ name: String, renaming: UInt32?) throws -> String {
    try locked { try core.nameCheck(try storedList(), name: name, renaming: renaming) }
  }

  func add(_ name: String) throws -> WalletRow {
    try locked {
      let change = try session.walletAddDerived(list: try storedList(), name: name)
      return try stored(change.list, change.entry)
    }
  }

  func addWatch(address: String, name: String) throws -> WalletRow {
    try locked {
      let change = try session.walletAddWatch(list: try storedList(), address: address, name: name)
      return try stored(change.list, change.entry)
    }
  }

  func rename(_ id: UInt32, name: String) throws {
    try locked {
      let list = try core.rename(try storedList(), id: id, name: name)
      try storage.write(list: list, book: nil, slotBlob: nil)
      try install(list, unlisted: loaded?.unlisted ?? 0)
      notify([])
    }
  }

  /// The address `privateKey` belongs to, for the user to confirm. Nothing is stored.
  func previewImport(_ privateKey: Data) throws -> String {
    try locked { try session.walletImportPreview(list: try storedList(), privateKey: privateKey) }
  }

  /// Imports the key and stores the list and the slot blob in one write.
  func `import`(_ privateKey: Data, name: String) throws -> WalletRow {
    try locked {
      let imported = try session.walletImport(list: try storedList(), privateKey: privateKey, name: name)
      try storage.write(list: imported.list, book: nil, slotBlob: imported.slotBlob)
      try install(imported.list, unlisted: loaded?.unlisted ?? 0)
      notify([])
      return row(imported.entry, owned: owners())
    }
  }

  /// Removes `id`. The core reconciles in the same call, so the work is the same whatever was removed, and the result
  /// goes into the one write with the slot blob of a deleted key.
  func remove(_ id: UInt32, password: Data?, hardware: HardwareDevice) throws {
    try locked {
      let removed = try session.walletRemove(
        list: try storedList(), book: try storage.book(), id: id, password: password, hardware: hardware)
      try storage.write(list: removed.reconciled.list, book: nil, slotBlob: removed.slotBlob)
      try install(removed.reconciled.list, unlisted: removed.reconciled.unlisted)
      notify(removed.reconciled.changes)
    }
  }

  /// Sixteen addresses while discovery is pending, else nil.
  func discoveryAddresses() throws -> [String]? {
    try locked {
      guard let now = loaded else { throw WalletFailure(code: isOpen ? .unreadable : .locked) }
      return now.view.discoveryPending ? try session.walletDiscoveryAddresses(list: now.list) : nil
    }
  }

  /// `activity` answers for `addresses`. A lock and unlock while they were read may have opened the other persona,
  /// whose addresses differ, so the answers are refused unless the addresses are still this list's.
  func discover(addresses: [String], activity: [Bool]) throws -> [WalletRow] {
    try locked {
      let list = try storedList()
      guard try session.walletDiscoveryAddresses(list: list) == addresses else { throw WalletFailure(code: .locked) }
      let found = try session.walletDiscover(list: list, book: try storage.book(), activity: activity)
      try storage.write(list: found.list, book: nil, slotBlob: nil)
      try install(found.list, unlisted: loaded?.unlisted ?? 0)
      notify([])
      let owned = owners()
      return found.added.map { row($0, owned: owned) }
    }
  }

  /// Stores `book` from a recovered vault with the list it needs, in one write: the owner wallet at `ownerIndex` joins
  /// the list, or the reconciliation drops account 0 after `slotBlob` reserved it for guarding.
  func recovered(book: Data, ownerIndex: UInt32?, slotBlob: Data?) throws {
    try locked {
      var list = try storedList()
      if let ownerIndex { list = try session.walletListAddOwner(list: list, index: ownerIndex).list }
      let reconciled = try session.walletListReconcile(list: list, book: book)
      try storage.write(list: reconciled.list, book: book, slotBlob: slotBlob)
      try install(reconciled.list, unlisted: reconciled.unlisted)
      notify(reconciled.changes)
    }
  }

  /// Marks the list as backed up after a backup was written.
  func markBackedUp() throws {
    try locked {
      let list = try core.markBackedUp(try storedList())
      try storage.write(list: list, book: nil, slotBlob: nil)
      try install(list, unlisted: loaded?.unlisted ?? 0)
      notify([])
    }
  }

  private func stored(_ list: Data, _ entry: WalletEntryData) throws -> WalletRow {
    try storage.write(list: list, book: nil, slotBlob: nil)
    try install(list, unlisted: loaded?.unlisted ?? 0)
    notify([])
    return row(entry, owned: owners())
  }
}
