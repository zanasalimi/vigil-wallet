import Foundation

/// Where the open persona's book is kept. `read` throws `PairFailure` when there is no usable book.
protocol BookStore: AnyObject {
  func read() throws -> Data
  func write(_ book: Data) throws
}

/// The stored wallet list, as far as a pairing needs it.
protocol WalletLookup: AnyObject {
  /// The stored list, or throws `PairFailure` with `.notAvailable` when it cannot be read.
  func list() throws -> Data
  /// The id of the derived wallet at account `index`, or nil.
  func walletOfAccount(_ index: UInt32) -> UInt32?
}

/// Drives pairings and vault pins for the open persona. Every rule is the core's: this class reads the stored book,
/// hands it to one core transition and stores exactly the bytes that come back. A refused transition stores
/// nothing, so a failure can never leave a book with fewer pins than before.
final class BookFlow {
  private let core: BookCore
  private let session: PairingSession
  private let store: BookStore
  private var current: CorePairing?

  init(core: BookCore, session: PairingSession, store: BookStore) {
    self.core = core
    self.session = session
    self.store = store
  }

  func view() throws -> BookView { try transition { try core.view(try store.read()) } }

  /// Accounts that hold an owner's vault. A pairing with no vault yet is an unfinished setup the next pairing
  /// replaces, so it does not keep its account from a new one.
  func ownerAccounts() throws -> Set<UInt32> {
    let shown = try view()
    var accounts = Set<UInt32>()
    for pairing in shown.pairings where pairing.role == .owner && shown.vaults.contains(where: { $0.pairing == pairing.id }) {
      if case let .account(index) = pairing.key { accounts.insert(index) }
    }
    return accounts
  }

  func beginMain(wallets: Data, wallet: UInt32, label: String, ownerName: String, settings: PairingSettings) throws {
    cancel()
    current = try session.beginMain(wallets: wallets, wallet: wallet, label: label, ownerName: ownerName, settings: settings)
  }

  /// `usedOnChain` answers, for each guardian key, whether its address has a nonce or a balance.
  func beginGuardian(label: String, usedOnChain: [Bool]) throws {
    cancel()
    current = try session.beginGuardian(label: label, book: try store.read(), usedOnChain: usedOnChain)
  }

  /// Owner: pairs the guardian that is to take over `vault`. The account and the settings are those of the pairing
  /// that holds it, which the app cannot change, so the new guardian is paired for the same vault terms.
  func beginReplacement(_ vault: VaultKey, label: String, wallets: WalletLookup) throws {
    let book = try view()
    guard let held = book.vault(vault), held.role == .owner, held.state == .checked,
      let pairing = book.pairing(held.pairing), case let .account(account) = pairing.key
    else { throw PairFailure(code: .notAvailable) }
    guard let wallet = wallets.walletOfAccount(account) else { throw PairFailure(code: .notAvailable) }
    try beginMain(wallets: try wallets.list(), wallet: wallet, label: label, ownerName: pairing.ownerName, settings: pairing.settings)
  }

  func frames() throws -> [String] { try step { try $0.frames() } }

  func accept(_ parts: [String]) throws { try step { try $0.accept(parts) } }

  /// The user's answer about the six digits. The digits go to `show` and nowhere else, so the app can neither read
  /// them nor say they match. Returns the new pairing's id, or nil when the user said the codes differ.
  func compare(_ show: (String) async -> Bool) async throws -> Data? {
    let digits = try step { try $0.code() }
    let matches = await show(digits)
    let confirmed = try step { try $0.confirm(matches, book: try store.read()) }
    cancel()
    guard let confirmed else { return nil }
    try store.write(confirmed.book)
    // A pairing's id in the book is the transcript both phones hold.
    return confirmed.record.transcript
  }

  /// Owner: the frame that tells the guardian which vault to join. Everything in it except the salt comes from the
  /// pairing in the book and is signed over it; the salt is kept with the pairing, and a creation is pinned only
  /// with it.
  func plan(pairing: Data, salt: Data) throws -> [String] {
    let book = try store.read()
    guard let held = try transition({ try core.view(book) }).pairing(pairing) else {
      throw PairFailure(code: .notPaired)
    }
    guard case let .account(account) = held.key else { throw PairFailure(code: .notAvailable) }
    let next = try transition { try core.planned(book, pairing: pairing, salt: salt) }
    let frames = try session.signPlan(account: account, record: try record(book, pairing), salt: salt)
    try store.write(next)
    return frames
  }

  /// Guardian: the plan frame names the vault; the core pins it only if it fits the pairing and the plan.
  func join(pairing: Data, parts: [String]) throws -> VaultPin {
    let book = try store.read()
    let pin = try session.readPlan(record: try record(book, pairing), parts).pin(role: .guardian)
    try storeJoined(book, try transition { try session.bookProvisional(book: book, pairing: pairing, pin: pin) })
    return pin
  }

  /// Guardian: a vault its owner handed over after replacing its old guardian with this phone.
  func joinMoved(pairing: Data, parts: [String], reads: [Data]) throws -> VaultPin {
    let book = try store.read()
    let next = try transition { try session.bookJoined(book: book, pairing: pairing, moved: parts, reads: reads) }
    try storeJoined(book, next)
    guard let pin = try transition({ try core.view(next) }).vaults.last(where: { $0.pairing == pairing })?.pin else {
      throw PairFailure(code: .internal)
    }
    return pin
  }

  /// The core makes room in a full guardian book by dropping the pairing's oldest unchecked vault. This phone cannot
  /// tell whether that vault is already on the chain, and dropping one that is would take away the only way to stop
  /// its withdrawals, so the join is refused instead. The user can forget a vault and scan again.
  private func storeJoined(_ before: Data, _ after: Data) throws {
    if try !dropped(before, after, role: .guardian).isEmpty { throw PairFailure(code: .guardingFull) }
    try store.write(after)
  }

  /// The unchecked vaults on `role`'s side that `before` holds and `after` does not.
  private func dropped(_ before: Data, _ after: Data, role: VaultRole) throws -> [VaultKey] {
    let kept = try transition { try core.view(after) }.activePins().map(\.key)
    return try transition { try core.view(before) }.vaults
      .filter { $0.role == role && $0.state == .provisional }
      .map(\.key)
      .filter { old in
        !kept.contains { $0.chainId == old.chainId && $0.safe.lowercased() == old.safe.lowercased() }
      }
  }

  /// Owner: the vault this phone is about to sign the creation of is pinned provisionally, under the pairing with
  /// its guardian, until `verified` says the chain holds it as planned. The core checks it against the plan's salt.
  /// The book keeps one unchecked vault of its own, so this pin drops an earlier one; it may only drop those in
  /// `agreed`, which `agreeToReplace` returned.
  func pinOwn(_ planned: PlannedVault, agreed: [VaultKey] = []) throws {
    let book = try store.read()
    let next = try ownPin(book, planned)
    let consented = try dropped(book, next, role: .owner).allSatisfy { lost in
      agreed.contains { $0.chainId == lost.chainId && $0.safe == lost.safe }
    }
    if !consented { throw PairFailure(code: .notAvailable) }
    try store.write(next)
  }

  /// Owner: asks, in `confirm`, before pinning `planned` would drop an unchecked vault. As in `abandon`, that vault
  /// may already be on the chain. Returns what the user agreed to lose, empty when nothing is, or nil when they keep
  /// it. Nothing is stored.
  func agreeToReplace(_ planned: PlannedVault, confirm: (String) async -> Bool) async throws -> [VaultKey]? {
    let book = try store.read()
    let losing = try dropped(book, try ownPin(book, planned), role: .owner)
    for vault in losing {
      if !(await confirm(vault.safe)) { return nil }
    }
    return losing
  }

  private func ownPin(_ book: Data, _ planned: PlannedVault) throws -> Data {
    let held = try transition { try core.view(book) }.pairings.first {
      $0.role == .owner && $0.peer.lowercased() == planned.guardian.lowercased()
        && $0.own.lowercased() == planned.owner.lowercased()
    }
    guard let pairing = held else { throw PairFailure(code: .notPaired) }
    return try transition { try session.bookProvisional(book: book, pairing: pairing.id, pin: planned.pin(role: .owner)) }
  }

  /// The guardian of the vault a creation names, as the book holds it, for the sheet.
  func creationGuardian(_ create: VaultCreateData, chainId: UInt64) throws -> VaultGuardian {
    let held = try view().pairings.first {
      $0.role == .owner && $0.peer.lowercased() == create.guardian.lowercased()
        && $0.own.lowercased() == create.owner.lowercased() && $0.settings.chainId == chainId
        && $0.settings.cooldownSecs == create.cooldownSecs
    }
    guard let pairing = held else { throw PairFailure(code: .notPaired) }
    return VaultGuardian(label: pairing.peerLabel, address: pairing.peer)
  }

  /// The core accepts the reads as the pinned vault: its provisional pin becomes permanent.
  func verified(_ vault: VaultKey, reads: [Data]) throws {
    let book = try store.read()
    try store.write(try transition { try core.verified(book, vault: vault, reads: reads) })
  }

  /// Owner: the frame that puts a vault whose guardian was just replaced in front of the new guardian, built from the
  /// pin and its pairing.
  func moveFrame(_ vault: VaultKey) throws -> [String] {
    let book = try store.read()
    let held = try transition { try core.view(book) }
    guard let pinned = held.vault(vault), pinned.role == .owner, pinned.state == .checked else {
      throw PairFailure(code: .planMismatch)
    }
    guard let pairing = held.pairing(pinned.pairing) else { throw PairFailure(code: .notPaired) }
    guard pinned.pin.guardian.lowercased() == pairing.peer.lowercased() else { throw PairFailure(code: .planMismatch) }
    guard case let .account(account) = pairing.key else { throw PairFailure(code: .notAvailable) }
    return try session.signMove(account: account, record: try record(book, pairing.id), pin: pinned.pin)
  }

  /// Guardian: the code that shows a vault this phone guards, for the owner to scan again after a restore.
  func vaultCode(_ vault: VaultKey) throws -> [String] {
    let book = try store.read()
    let held = try transition { try core.view(book) }
    guard let pinned = held.vault(vault), pinned.role == .guardian, pinned.state == .checked else {
      throw PairFailure(code: .notAvailable)
    }
    return try session.vaultCode(book: book, vault: vault)
  }

  /// Owner: the guardian replacement of the vault `replace` names, with the vault and the new guardian read from the
  /// stored book. The app names only the pairing that holds the new guardian, so it cannot pick a different one or
  /// change the vault's terms, and the core builds the transaction from this same book.
  func ownReplacement(_ replace: ReplaceOwnData, chainId: UInt64) throws -> ReplaceGuardianData {
    let book = try store.read()
    let view = try transition { try core.view(book) }
    guard let held = view.vault(VaultKey(chainId: chainId, safe: replace.safe)), held.role == .owner, held.state == .checked
    else { throw PairFailure(code: .notPaired) }
    guard let holder = view.pairing(held.pairing) else { throw PairFailure(code: .notAvailable) }
    guard let successor = view.pairing(replace.successor), successor.role == .owner else {
      throw PairFailure(code: .notAvailable)
    }
    let pin = held.pin
    let config = VaultConfigData(
      safe: pin.safe, delay: pin.delay, canceller: pin.canceller, owner: pin.owner, guardian: pin.guardian,
      cooldownSecs: holder.settings.cooldownSecs, expirationSecs: holder.settings.expirationSecs)
    return ReplaceGuardianData(
      config: config, owners: replace.owners, modules: replace.modules, newGuardian: successor.peer,
      safeNonce: replace.safeNonce, own: OwnReplacement(book: book, successor: try record(book, successor.id)))
  }

  /// This phone is about to sign a guardian replacement: the pin the vault will have is staged, not applied.
  func stageReplacement(_ after: VaultPin, safeNonce: String) throws {
    let book = try store.read()
    let held = try transition { try core.view(book) }
    guard let pinned = held.vault(after.key) else { throw PairFailure(code: .notPaired) }
    let next: Data
    switch pinned.role {
    case .owner:
      let successor = held.pairings.first {
        $0.role == .owner && $0.peer.lowercased() == after.guardian.lowercased()
          && $0.own.lowercased() == after.owner.lowercased()
      }
      guard let successor else { throw PairFailure(code: .notPaired) }
      let successorRecord = try record(book, successor.id)
      next = try transition {
        try core.staged(book, vault: after.key, replacement: after, successor: successorRecord, safeNonce: safeNonce)
      }
    case .guardian:
      next = try transition { try core.handingOver(book, vault: after.key, replacement: after, safeNonce: safeNonce) }
    }
    try store.write(next)
  }

  /// The chain shows one of the staged replacements; the core decides which and applies it.
  func replaced(_ vault: VaultKey, reads: [Data]) throws {
    let book = try store.read()
    try store.write(try transition { try core.replaced(book, vault: vault, reads: reads) })
  }

  /// A vault found again from the seed. The core compares it against every key of this persona and pins it when a
  /// pairing vouches for the other key; otherwise the user vouches in `confirm`, a window the app cannot answer.
  /// Returns false when the user did not. A guardian vault found on account 0 reseals the slot for `keepSlot`.
  func recovered(
    _ vault: RecoveredVaultData, reads: [Data], other: String, keepSlot: (Data) throws -> Void,
    // Stores the new book. The owner's recovery supplies one that lists the owner wallet in the same write.
    commit: ((Data) throws -> Void)? = nil,
    confirm: (String) async -> Bool
  ) async throws -> Bool {
    let book = try store.read()
    let first = try transition { try session.recovered(book: book, vault: vault, reads: reads, vouched: false) }
    let result: RecoveredBook
    if first.pinned {
      result = first
    } else {
      if !(await confirm(other)) { return false }
      result = try transition { try session.recovered(book: book, vault: vault, reads: reads, vouched: true) }
    }
    guard result.pinned else { return false }
    // The slot is resealed before the pin is stored: a pin without the reservation would let the wallet spend from
    // its own guardian key, while a reservation without the pin is harmless.
    if result.reserveAccountZero, let slot = try session.reserveAccountZero(guardian: vault.config.guardian) {
      try keepSlot(slot)
    }
    if let commit { try commit(result.book) } else { try store.write(result.book) }
    return true
  }

  /// This phone stops recognising a vault; the chain is not touched. The user confirms in `confirm`, told whether
  /// this phone still guards it; while it does, `authorize` asks for the password as well, because forgetting then
  /// removes the only means this phone has to stop a withdrawal. Returns false when either answer was no.
  func forgotten(
    _ vault: VaultKey, confirm: (_ stillGuarding: Bool) async -> Bool, authorize: () async -> Bool
  ) async throws -> Bool {
    guard let held = try view().vault(vault) else { throw PairFailure(code: .notPaired) }
    let guarding = held.role == .guardian
    if !(await confirm(guarding)) { return false }
    if guarding, !(await authorize()) { return false }
    let book = try store.read()
    try store.write(try transition { try core.forget(book, vault: vault) })
    return true
  }

  /// The setup failed or was given up: every pairing step that has not reached a vault goes. An unchecked vault may
  /// already be on the chain, which this phone cannot tell, so it goes only if the user agrees in `confirm`, a window
  /// the app cannot answer. A refusal stores nothing.
  func abandon(confirm: (String) async -> Bool) async throws {
    let book = try store.read()
    let next = try transition { try core.abandon(book) }
    let losing = try dropped(book, next, role: .owner)
    for vault in losing {
      if !(await confirm(vault.safe)) { throw PairFailure(code: .notAvailable) }
    }
    // The user agreed to this book; one that changed in the meantime is not overwritten.
    if !losing.isEmpty, try store.read() != book { throw PairFailure(code: .notAvailable) }
    try store.write(next)
  }

  /// Owner: the old guardian's signature for the staged replacement arrived.
  func cosigned(_ vault: VaultKey) throws {
    let book = try store.read()
    try store.write(try transition { try core.cosigned(book, vault: vault) })
  }

  func cancel() {
    current?.close()
    current = nil
  }

  private func step<T>(_ call: (CorePairing) throws -> T) throws -> T {
    guard let pairing = current else { throw PairFailure(code: .notAvailable) }
    do {
      return try call(pairing)
    } catch let failure as PairFailure {
      cancel()
      throw failure
    } catch let failure as BookFailure {
      cancel()
      throw failure.asPairFailure()
    }
  }

  private func transition<T>(_ change: () throws -> T) throws -> T {
    do {
      return try change()
    } catch let failure as BookFailure {
      throw failure.asPairFailure()
    }
  }

  private func record(_ book: Data, _ pairing: Data) throws -> PairingRecord {
    try transition { try core.record(book, pairing: pairing) }
  }
}
