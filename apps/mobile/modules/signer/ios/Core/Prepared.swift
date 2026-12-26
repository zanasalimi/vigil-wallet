import Foundation

/// What the core decided and what the sheet draws. Built only from the core's own output.
struct Prepared {
  let sheet: SheetModel
  let outcome: OutcomeKind
  let digest: Data
  let confirmDigest: Data

  /// The same decision with the guardian this phone stored shown on a vault creation.
  func withGuardian(_ guardian: VaultGuardian?) -> Prepared {
    guard let guardian, var vault = sheet.vault, vault.kind == .create else { return self }
    vault.guardian = guardian
    var model = sheet
    model.vault = vault
    return Prepared(sheet: model, outcome: outcome, digest: digest, confirmDigest: confirmDigest)
  }
}

enum LineSeverity { case info, caution, red }

/// A finding, pinned above the scroll area. `code` is the registry wire name, if it has one.
struct SheetLine: Equatable {
  let severity: LineSeverity
  let code: String?
  let text: String
}

/// An amount as the core formatted it. `text` falls back to the raw base units when unreadable.
/// `verified` is false when the symbol and decimals came from the app, not the core's own list.
struct SheetAmount: Equatable {
  let text: String
  let readable: Bool
  var verified = true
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
  /// The core's verified registry name for `to`; nil for an unnamed contract.
  var toName: String? = nil
}

enum VaultKind { case create, replaceGuardian, transfer, queue, other }

/// What a vault request is for, as the core classified it, and the vault it touches.
struct VaultView: Equatable {
  let safe: String
  let kind: VaultKind
  var guardian: VaultGuardian?

  init(safe: String, kind: VaultKind, guardian: VaultGuardian? = nil) {
    self.safe = safe
    self.kind = kind
    self.guardian = guardian
  }
}

/// A grant over every item the wallet holds in a collection, as the core read it from the call.
struct OperatorGrantView: Equatable {
  let operatorAddress: String
  let operatorLabel: String
  let operatorVerified: Bool
  let collection: String
  let collectionLabel: String
  let allItems: Bool
  let lasts: String
  let leavesNothingNow: Bool
}

/// The guardian of a vault being created, as this phone's own pairing stored it rather than as the app described it.
struct VaultGuardian: Equatable {
  let label: String
  let address: String
}

struct SheetModel: Equatable {
  let kind: RequestKind
  /// The dapp's host, or nil when the wallet built the request itself.
  let requester: String?
  /// The address the request signs from.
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
  /// Every reason code behind the outcome, in the registry's wire names.
  var codes: [String] = []
  /// The user's name for the wallet it signs from; empty where no list was consulted.
  var fromName = ""
  var typedData: TypedDataView?
  var delegations: [DelegationView] = []
  var calls: [CallView] = []
  /// What the user said they meant to do, as one phrase, when an answer was given.
  var intent: String?
  /// What the core found when it compared that answer with the request.
  var intentResult: IntentComparison?
  var vault: VaultView?
  var operatorGrant: OperatorGrantView?
}

/// The core's own verdict on the stated intent; no screen infers it from other reasons.
enum IntentComparison {
  case matched, mismatch, unsure
  /// The pick was the core's own reading of the request. It is noted, never counted as a check.
  case acknowledged
  /// The pick named what the request is, but the core had nothing to compare it with. It is never worded as checked.
  case described
  case notCompared
}

/// One decoded leaf of typed data or one argument of a call, already sanitised by the core.
struct SheetField: Equatable {
  let path: String
  let value: String
}

enum TypedKind {
  case eip2612Permit, permit2Single, permit2Batch, permit2TransferFrom, permit2BatchTransferFrom
  case seaportOrder, contractAccountMessage
}

struct DomainView: Equatable {
  let name: String?
  let version: String?
  let chainId: String?
  let verifyingContract: String?
  /// "Permit2" or "Seaport 1.6", set only for contracts compiled into the core.
  let label: String?
}

struct GrantView: Equatable {
  let token: String
  let spender: String
  let amount: SheetAmount
  let unlimited: Bool
  /// Unix seconds; the core saturates a permit that never expires to the largest value.
  let expiresAt: UInt64?
  let singleUse: Bool
}

struct OrderItemView: Equatable {
  /// What the item is when no amount is readable: a token address, an NFT or a collection.
  let asset: String
  let amount: SheetAmount?
  let anyOfCollection: Bool
  let recipient: String?
}

struct OrderView: Equatable {
  let gives: [OrderItemView]
  let gets: [OrderItemView]
  let othersGet: [OrderItemView]
  let expiresAt: UInt64
  let zone: String?
}

struct TypedDataView: Equatable {
  let kind: TypedKind
  let primaryType: String
  let domain: DomainView
  let grants: [GrantView]
  let order: OrderView?
  let fields: [SheetField]
}

/// One EIP-7702 authorisation of a type-4 transaction.
struct DelegationView: Equatable {
  let delegate: String
  let chainId: String
  let nonce: UInt64
  let clears: Bool
}

struct CallView: Equatable {
  let depth: Int
  let to: String
  let selector: String
  let name: String?
  let args: [SheetField]
}
