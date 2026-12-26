import Foundation

/// A request that passed the core's checks: the fields it was made from, and the hash the core computed.
struct ReleasedRequest: Equatable {
  let chainId: UInt64
  let tx: SafeTxData
  let hash: Data
}

/// A release request that passed every check. Only the core makes one; closing it frees it.
protocol ReleaseTicket: AnyObject {
  var request: ReleasedRequest { get }
  var vault: VaultKey { get }
  /// Unix seconds.
  var expiresAt: UInt64 { get }
  func close()
}

/// A Safe transaction both owners of a vault sign, handed between the two phones. The pairing and the pin come from
/// the book, so the app cannot name a peer, a guardian or a vault of its own, and a vault that has not passed the
/// chain check is not one to release from. On the guardian, the core checks the request against the pairing that
/// holds its vault and issues the only ticket the answer can be made from.
final class ReleaseFlow {
  private let core: BookCore
  private let session: CoreSession
  private let store: BookStore

  init(core: BookCore, session: CoreSession, store: BookStore) {
    self.core = core
    self.session = session
    self.store = store
  }

  /// Owner: the frame that asks the guardian to co-sign `tx`, carrying this phone's own signature.
  func request(chainId: UInt64, tx: SafeTxData, ownerSignature: Data) throws -> [String] {
    let held = try owned(chainId, tx)
    return try session.signRelease(
      account: held.account, record: try record(held.book, held.pairing), chainId: chainId, tx: tx,
      ownerSignature: ownerSignature)
  }

  /// Owner: the guardian's signature over `tx`, if the frame is for exactly that transaction.
  func accept(chainId: UInt64, tx: SafeTxData, _ parts: [String]) throws -> Data {
    let held = try owned(chainId, tx)
    let signature = try session.readAnswer(
      record: try record(held.book, held.pairing), chainId: chainId, tx: tx, parts)
    // The old guardian's signature for a staged replacement is what lets the chain show it. Nothing staged is fine.
    do {
      try store.write(try core.cosigned(held.book, vault: VaultKey(chainId: chainId, safe: tx.safe)))
    } catch let nothingStaged as BookFailure {
      if nothingStaged.code != .notPaired { throw nothingStaged.asPairFailure() }
    }
    return signature
  }

  /// Guardian: the request in `parts`, if it is fresh and from the owner of the pairing that holds its vault.
  func read(_ parts: [String]) throws -> ReleaseTicket { try session.readRelease(book: try store.read(), parts) }

  /// Guardian: the frame that carries its signature back, while the ticket's pairing still guards the vault.
  func answer(_ ticket: ReleaseTicket, signature: Data) throws -> [String] {
    try session.answerRelease(book: try store.read(), ticket: ticket, signature: signature)
  }

  private struct Held {
    let book: Data
    let pairing: Data
    let account: UInt32
  }

  private func owned(_ chainId: UInt64, _ tx: SafeTxData) throws -> Held {
    let book = try store.read()
    let view: BookView
    do {
      view = try core.view(book)
    } catch let failure as BookFailure {
      throw failure.asPairFailure()
    }
    guard let held = view.vault(VaultKey(chainId: chainId, safe: tx.safe)), held.role == .owner, held.state == .checked
    else { throw PairFailure(code: .planMismatch) }
    guard let pairing = view.pairing(held.pairing) else { throw PairFailure(code: .notPaired) }
    guard case let .account(account) = pairing.key else { throw PairFailure(code: .notAvailable) }
    return Held(book: book, pairing: pairing.id, account: account)
  }

  private func record(_ book: Data, _ pairing: Data) throws -> PairingRecord {
    do {
      return try core.record(book, pairing: pairing)
    } catch let failure as BookFailure {
      throw failure.asPairFailure()
    }
  }
}
