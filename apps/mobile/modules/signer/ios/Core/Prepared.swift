import Foundation

/// What the core decided and what the sheet draws. Built only from the core's own output.
struct Prepared {
  let sheet: SheetModel
  let outcome: OutcomeKind
  let digest: Data
  let confirmDigest: Data
}

enum LineSeverity { case info, caution, red }

/// A finding, pinned above the scroll area. `code` is the registry wire name, if it has one.
struct SheetLine: Equatable {
  let severity: LineSeverity
  let code: String?
  let text: String
}

/// An amount as the core formatted it. `text` falls back to the raw base units when unreadable.
struct SheetAmount: Equatable {
  let text: String
  let readable: Bool
}

struct SheetApproval: Equatable {
  let spender: String
  let token: String
  let amount: SheetAmount?
  let unlimited: Bool
  let granted: Bool
}

enum SimulationView: Equatable {
  case none
  case success(deltas: [SheetAmount], approvals: [SheetApproval])
  case reverted(reason: String?)
  case failed
}

struct SheetTransfer: Equatable {
  let recipient: String
  let amount: SheetAmount
}

/// What the sheet states for a transaction, chosen in one place so the confirmation digest and
/// the screen cannot drift apart: everything the user confirms is drawn, and the party that
/// receives the funds is never behind a toggle.
enum SheetFacts {
  /// For a token transfer the recipient is inside the calldata; `to` is only the contract.
  static func recipient(_ model: SheetModel) -> String? {
    guard let tx = model.transaction else { return nil }
    return tx.transfer?.recipient ?? tx.to
  }

  /// The amount that leaves the wallet, from the transaction itself when no check backs it.
  static func headline(_ model: SheetModel) -> SheetAmount? {
    guard let tx = model.transaction else { return nil }
    return tx.transfer?.amount ?? tx.value
  }

  static func infoLines(_ model: SheetModel) -> [SheetLine] {
    model.lines.filter { $0.severity == .info }
  }

  /// Name and value of every row in the details list, in display order.
  static func detailRows(_ model: SheetModel) -> [(name: String, value: String)] {
    guard let tx = model.transaction else { return [] }
    var rows = [
      (name: "Network", value: "\(model.chainName) (\(String(model.chainId)))"),
      (name: "From", value: model.from),
    ]
    if let transfer = tx.transfer {
      rows.append((name: "Recipient", value: transfer.recipient))
      rows.append((name: "Amount", value: transfer.amount.text))
      rows.append((name: "Contract", value: tx.to ?? "New contract"))
    } else {
      rows.append((name: "To", value: tx.to ?? "New contract"))
      rows.append((name: "Amount", value: tx.value.text))
    }
    rows.append((name: "Nonce", value: String(tx.nonce)))
    rows.append((name: "Network fee, up to", value: tx.feeCap.text))
    if let l1 = tx.l1FeeEstimate { rows.append((name: "Layer 1 fee, estimate", value: l1.text)) }
    if !tx.dataHex.isEmpty { rows.append((name: "Data", value: tx.dataHex)) }
    return rows
  }
}

struct TransactionView: Equatable {
  let to: String?
  let value: SheetAmount
  let transfer: SheetTransfer?
  let nonce: UInt64
  let gasLimit: UInt64
  let feeCap: SheetAmount
  let l1FeeEstimate: SheetAmount?
  let dataHex: String
}

struct SheetModel: Equatable {
  let kind: RequestKind
  /// The dapp's host, or nil when the wallet built the request itself.
  let requester: String?
  let from: String
  let chainId: UInt64
  let chainName: String
  let lines: [SheetLine]
  /// Why the outcome is not Safe, one entry per reason code. Empty for Safe.
  let reasons: [String]
  let simulation: SimulationView
  let transaction: TransactionView?
  let message: String?
  /// Unix seconds after which the check needs refreshing, when the core reported one.
  let verdictExpiresAt: UInt64?
}
