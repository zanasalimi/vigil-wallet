package app.vigil.signer.core

/**
 * What crosses to JavaScript about wallets: ids, names, addresses and kinds, and nothing else. No list bytes, no key
 * bytes and no slot numbers are in any of these maps, so a bug elsewhere cannot hand them over by accident.
 */
object WalletWire {
  fun wallet(row: WalletRow): Map<String, Any?> =
    mapOf(
      // The id is an unsigned 32-bit serial, which a signed Int cannot hold.
      "id" to row.entry.id.toLong(),
      "kind" to when (row.entry.kind) {
        is WalletKindData.Derived -> "derived"
        is WalletKindData.Imported -> "imported"
        WalletKindData.Watch -> "watch"
      },
      "name" to row.entry.name,
      "address" to row.entry.address,
      "canSign" to row.entry.canSign,
      "ownsVault" to row.ownsVault,
      // The derivation index of a wallet from the recovery phrase, which recovering a vault names its owner by.
      "accountIndex" to (row.entry.kind as? WalletKindData.Derived)?.index?.toInt(),
    )

  fun result(result: WalletsResult): Map<String, Any?> =
    when (result) {
      is WalletsResult.Ok -> mapOf(
        "status" to "ok",
        "wallets" to result.overview.wallets.map(::wallet),
        "limit" to result.overview.limit,
        "keysExhausted" to result.overview.keysExhausted,
        "discoveryPending" to result.overview.discoveryPending,
        "backupStale" to result.overview.backupStale,
        "unlisted" to result.overview.unlisted,
      )
      is WalletsResult.Unreadable -> mapOf("status" to "unreadable", "first" to wallet(result.first))
      WalletsResult.Locked -> mapOf("status" to "locked")
    }

  fun dropped(dropped: List<DroppedWallet>): Map<String, Any?> =
    mapOf("dropped" to dropped.map { mapOf("id" to it.id.toLong(), "name" to it.name) })

  /** A removal's wire status. An id that is no wallet id is an unknown wallet, never an uncaught error. */
  inline fun removalStatus(block: () -> String): String =
    try {
      block()
    } catch (failure: WalletFailure) {
      status(failure.code)
    } catch (invalid: InvalidSignInput) {
      "unknown"
    }

  /** The status a refused wallet call reports. Anything the app has no sentence for is `failed`. */
  fun status(code: WalletFailureCode): String =
    when (code) {
      WalletFailureCode.Full -> "full"
      WalletFailureCode.KeysExhausted -> "keys_exhausted"
      WalletFailureCode.NameEmpty -> "name_empty"
      WalletFailureCode.NameTooLong -> "name_too_long"
      WalletFailureCode.NameAddressLike -> "name_address_like"
      WalletFailureCode.NameTaken -> "name_taken"
      WalletFailureCode.AddressTaken -> "address_taken"
      WalletFailureCode.OwnAddress -> "own_address"
      WalletFailureCode.Unreadable -> "unreadable"
      WalletFailureCode.UnknownWallet -> "unknown"
      WalletFailureCode.DiscoveryDone -> "not_pending"
      WalletFailureCode.Locked -> "locked"
      else -> "failed"
    }
}
