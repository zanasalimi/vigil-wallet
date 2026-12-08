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
