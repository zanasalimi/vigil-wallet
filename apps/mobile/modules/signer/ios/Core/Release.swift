import Foundation

/// A request that passed the core's checks: the fields it was made from, and the hash the core computed.
struct ReleasedRequest: Equatable {
  let chainId: UInt64
  let tx: SafeTxData
  let hash: Data
}

/// The core's half of handing a Safe transaction to the other phone. Every call takes the stored
/// pairing, so a frame is checked against the keys and the transcript native code kept, never
/// against anything the app sent.
protocol ReleaseCore {
  /// Main phone: the request frame for `tx`, carrying this phone's own signature.
  func signRelease(peer: PairedPeer, chainId: UInt64, tx: SafeTxData, ownerSignature: Data) throws -> [String]
  /// Guardian: the request in `parts`, if the main phone made it for one of `vaults` and it is fresh.
  func readRelease(peer: PairedPeer, _ parts: [String], vaults: [VaultPin]) throws -> ReleasedRequest
  /// Guardian: the answer frame for the signature this phone made over `tx`.
  func answerRelease(peer: PairedPeer, chainId: UInt64, tx: SafeTxData, signature: Data) throws -> [String]
  /// Main phone: the guardian's 65-byte signature over `tx` in `parts`.
  func readAnswer(peer: PairedPeer, chainId: UInt64, tx: SafeTxData, _ parts: [String]) throws -> Data
}

/// Where a two-owner transaction between the paired phones is allowed. The pairing and the vault
/// pins come from the sealed store, so the app cannot name a peer, a guardian or a vault of its
/// own, and a vault that has not passed the chain check is not one to release from.
final class ReleaseFlow {
  private let store: PairedStore
  private let core: ReleaseCore

  init(store: PairedStore, core: ReleaseCore) {
    self.store = store
    self.core = core
  }

  func request(chainId: UInt64, tx: SafeTxData, ownerSignature: Data) throws -> [String] {
    let peer = try peerIn(.main)
    _ = try pinFor(chainId: chainId, tx: tx, peer: peer)
    return try core.signRelease(peer: peer, chainId: chainId, tx: tx, ownerSignature: ownerSignature)
  }

  func read(_ parts: [String]) throws -> ReleasedRequest {
    let peer = try peerIn(.guardian)
    let request = try core.readRelease(peer: peer, parts, vaults: try checkedPins())
    // The core has already refused a request for another network; this keeps that true of any core.
    guard request.chainId == peer.chainId else { throw PairFailure(code: .planMismatch) }
    return request
  }

  func answer(chainId: UInt64, tx: SafeTxData, signature: Data) throws -> [String] {
    let peer = try peerIn(.guardian)
    let pin = try pinFor(chainId: chainId, tx: tx, peer: peer)
    guard pin.guardian.lowercased() == peer.own.lowercased() else { throw PairFailure(code: .planMismatch) }
    return try core.answerRelease(peer: peer, chainId: chainId, tx: tx, signature: signature)
  }

  func accept(chainId: UInt64, tx: SafeTxData, _ parts: [String]) throws -> Data {
    let peer = try peerIn(.main)
    _ = try pinFor(chainId: chainId, tx: tx, peer: peer)
    return try core.readAnswer(peer: peer, chainId: chainId, tx: tx, parts)
  }

  private func peerIn(_ role: PairedRole) throws -> PairedPeer {
    guard let peer = try store.read().peer, peer.role == role else { throw PairFailure(code: .notAvailable) }
    return peer
  }

  private func checkedPins() throws -> [VaultPin] {
    let record = try store.read()
    return record.vaults.filter { $0.key.lowercased() != record.provisional.lowercased() }
  }

  private func pinFor(chainId: UInt64, tx: SafeTxData, peer: PairedPeer) throws -> VaultPin {
    guard chainId == peer.chainId else { throw PairFailure(code: .planMismatch) }
    guard let pin = try checkedPins().first(where: { $0.chainId == chainId && $0.safe.lowercased() == tx.safe.lowercased() })
    else { throw PairFailure(code: .planMismatch) }
    return pin
  }
}
