package app.vigil.signer.core

/** A request that passed the core's checks: the fields it was made from, and the hash the core computed. */
class ReleasedRequest(val chainId: ULong, val tx: VaultRequest.Safe, val hash: ByteArray)

/**
 * A Safe transaction both owners of a vault sign, handed between the two phones. The pairing and the pin come from
 * the book, so the app cannot name a peer, a guardian or a vault of its own, and a vault that has not passed the
 * chain check is not one to release from. On the guardian, the core checks the request against the pairing that
 * holds its vault and issues the only ticket the answer can be made from.
 */
class ReleaseFlow(private val core: BookCore, private val session: CoreSession, private val store: BookStore) {
  /** Owner: the frame that asks the guardian to co-sign [tx], carrying this phone's own signature. */
  fun request(chainId: ULong, tx: VaultRequest.Safe, ownerSignature: ByteArray): List<String> {
    val (book, pairing, account) = owned(chainId, tx)
    return session.signRelease(account, record(book, pairing), chainId, tx, ownerSignature)
  }

  /** Owner: the guardian's signature over [tx], if the frame is for exactly that transaction. */
  fun accept(chainId: ULong, tx: VaultRequest.Safe, parts: List<String>): ByteArray {
    val (book, pairing, _) = owned(chainId, tx)
    val signature = session.readAnswer(record(book, pairing), chainId, tx, parts)
    // The old guardian's signature for a staged replacement is what lets the chain show it. Nothing staged is fine.
    try {
      store.write(core.cosigned(book, VaultKey(chainId, tx.safe)))
    } catch (nothingStaged: BookFailure) {
      if (nothingStaged.code != BookFailureCode.NotPaired) throw nothingStaged.asPairFailure()
    }
    return signature
  }

  /** Guardian: the request in [parts], if it is fresh and from the owner of the pairing that holds its vault. */
  fun read(parts: List<String>): ReleaseTicket = session.readRelease(store.read(), parts)

  /** Guardian: the frame that carries its signature back, while the ticket's pairing still guards the vault. */
  fun answer(ticket: ReleaseTicket, signature: ByteArray): List<String> = session.answerRelease(store.read(), ticket, signature)

  private fun owned(chainId: ULong, tx: VaultRequest.Safe): Triple<ByteArray, ByteArray, UInt> {
    val book = store.read()
    val view = core.view(book)
    val held = view.vault(VaultKey(chainId, tx.safe))
    if (held == null || held.role != VaultRole.Owner || held.state != PinStatus.Checked) throw PairFailure(PairFailureCode.PlanMismatch)
    val pairing = view.pairing(held.pairing) ?: throw PairFailure(PairFailureCode.NotPaired)
    val account = (pairing.key as? PairKeyRef.Account)?.index ?: throw PairFailure(PairFailureCode.NotAvailable)
    return Triple(book, pairing.id, account)
  }

  private fun record(book: ByteArray, pairing: ByteArray): PairingRecord =
    try {
      core.record(book, pairing)
    } catch (failure: BookFailure) {
      throw failure.asPairFailure()
    }
}
