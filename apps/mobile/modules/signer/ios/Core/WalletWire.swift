import Foundation

/// What crosses to JavaScript about wallets: ids, names, addresses and kinds, and nothing else. No list bytes, no key
/// bytes and no slot numbers are in any of these maps, so a bug elsewhere cannot hand them over by accident.
enum WalletWire {
  static func wallet(_ row: WalletRow) -> [String: Any] {
    let kind: String
    switch row.entry.kind {
    case .derived: kind = "derived"
    case .imported: kind = "imported"
    case .watch: kind = "watch"
    }
    var map: [String: Any] = [
      "id": Int(row.entry.id), "kind": kind, "name": row.entry.name, "address": row.entry.address,
      "canSign": row.entry.canSign, "ownsVault": row.ownsVault,
    ]
    // The derivation index of a wallet from the recovery phrase, which recovering a vault names its owner by.
    if case let .derived(index) = row.entry.kind { map["accountIndex"] = Int(index) }
    return map
  }

  static func result(_ result: WalletsResult) -> [String: Any] {
    switch result {
    case let .ok(overview):
      return [
        "status": "ok", "wallets": overview.wallets.map(wallet), "limit": overview.limit,
        "keysExhausted": overview.keysExhausted, "discoveryPending": overview.discoveryPending,
        "backupStale": overview.backupStale, "unlisted": overview.unlisted,
      ]
    case let .unreadable(first): return ["status": "unreadable", "first": wallet(first)]
    case .locked: return ["status": "locked"]
    }
  }

  static func dropped(_ dropped: [DroppedWallet]) -> [String: Any] {
    ["dropped": dropped.map { ["id": Int($0.id), "name": $0.name] as [String: Any] }]
  }

  /// The status a refused wallet call reports. Anything the app has no sentence for is `failed`.
  static func status(_ code: WalletFailureCode) -> String {
    switch code {
    case .full: return "full"
    case .keysExhausted: return "keys_exhausted"
    case .nameEmpty: return "name_empty"
    case .nameTooLong: return "name_too_long"
    case .nameAddressLike: return "name_address_like"
    case .nameTaken: return "name_taken"
    case .addressTaken: return "address_taken"
    case .ownAddress: return "own_address"
    case .unreadable: return "unreadable"
    case .unknownWallet: return "unknown"
    case .discoveryDone: return "not_pending"
    case .locked: return "locked"
    default: return "failed"
    }
  }
}
