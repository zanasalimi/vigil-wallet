package app.vigil.signer.core

/** A request that passed the core's checks: the fields it was made from, and the hash the core computed. */
class ReleasedRequest(val chainId: ULong, val tx: VaultRequest.Safe, val hash: ByteArray)

/**
 * The core's half of handing a Safe transaction to the other phone. Every call takes the stored
 * pairing, so a frame is checked against the keys and the transcript native code kept, never
 * against anything the app sent.
 */
interface ReleaseCore {
  /** Main phone: the request frame for [tx], carrying this phone's own signature. Throws [PairFailure]. */
  fun signRelease(peer: PairedPeer, chainId: ULong, tx: VaultRequest.Safe, ownerSignature: ByteArray): List<String>

  /** Guardian: the request in [parts], if the main phone made it for one of [vaults] and it is fresh. Throws [PairFailure]. */
  fun readRelease(peer: PairedPeer, parts: List<String>, vaults: List<VaultPin>): ReleasedRequest

  /** Guardian: the answer frame for the signature this phone made over [tx]. Throws [PairFailure]. */
  fun answerRelease(peer: PairedPeer, chainId: ULong, tx: VaultRequest.Safe, signature: ByteArray): List<String>

  /** Main phone: the guardian's 65-byte signature over [tx] in [parts]. Throws [PairFailure]. */
  fun readAnswer(peer: PairedPeer, chainId: ULong, tx: VaultRequest.Safe, parts: List<String>): ByteArray
}

/**
 * Where a two-owner transaction between the paired phones is allowed. The pairing and the vault
 * pins come from the sealed store, so the app cannot name a peer, a guardian or a vault of its
 * own, and a vault that has not passed the chain check is not one to release from.
 */
class ReleaseFlow(private val store: PairedStore, private val core: ReleaseCore) {
  fun request(chainId: ULong, tx: VaultRequest.Safe, ownerSignature: ByteArray): List<String> {
    val peer = peerIn(PairedRole.Main)
    pinFor(chainId, tx, peer)
    return core.signRelease(peer, chainId, tx, ownerSignature)
  }

  fun read(parts: List<String>): ReleasedRequest {
    val peer = peerIn(PairedRole.Guardian)
    // Only the vaults of the owner this phone is paired with: another pairing must not reach them.
    val request = core.readRelease(peer, parts, checkedPins().filter { it.owner.equals(peer.peer, ignoreCase = true) })
    // The core has already refused a request for another network; this keeps that true of any core.
    if (request.chainId != peer.chainId) throw PairFailure(PairFailureCode.PlanMismatch)
    return request
  }

  fun answer(chainId: ULong, tx: VaultRequest.Safe, signature: ByteArray): List<String> {
    val peer = peerIn(PairedRole.Guardian)
    val pin = pinFor(chainId, tx, peer)
    if (!pin.guardian.equals(peer.own, ignoreCase = true)) throw PairFailure(PairFailureCode.PlanMismatch)
    return core.answerRelease(peer, chainId, tx, signature)
  }

  fun accept(chainId: ULong, tx: VaultRequest.Safe, parts: List<String>): ByteArray {
    val peer = peerIn(PairedRole.Main)
    val pin = pinFor(chainId, tx, peer)
    val signature = core.readAnswer(peer, chainId, tx, parts)
    // The guardian's signature for a vault whose replacement is staged is what lets the chain show it.
    val record = store.read()
    val next = record.withCosigned(pin.key)
    if (next != record) store.write(next)
    return signature
  }

  private fun peerIn(role: PairedRole): PairedPeer {
    val peer = store.read().peer ?: throw PairFailure(PairFailureCode.NotAvailable)
    if (peer.role != role) throw PairFailure(PairFailureCode.NotAvailable)
    return peer
  }

  private fun checkedPins(): List<VaultPin> {
    val record = store.read()
    return record.vaults.filter { !record.isProvisional(it.key) }
  }

  private fun pinFor(chainId: ULong, tx: VaultRequest.Safe, peer: PairedPeer): VaultPin {
    if (chainId != peer.chainId) throw PairFailure(PairFailureCode.PlanMismatch)
    val pin = checkedPins().firstOrNull { it.chainId == chainId && it.safe.equals(tx.safe, ignoreCase = true) }
      ?: throw PairFailure(PairFailureCode.PlanMismatch)
    // The owner the vault was paired for is the phone this pairing is with; any other pairing is not its owner's.
    val owner = if (peer.role == PairedRole.Main) peer.own else peer.peer
    if (!pin.owner.equals(owner, ignoreCase = true)) throw PairFailure(PairFailureCode.PlanMismatch)
    return pin
  }
}
