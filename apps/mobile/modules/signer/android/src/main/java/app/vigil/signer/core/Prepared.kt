package app.vigil.signer.core

import app.vigil.signer.logic.OutcomeKind

/** What the core decided and what the sheet draws. Built only from the core's own output. */
class Prepared(
  val sheet: SheetModel,
  val outcome: OutcomeKind,
  val digest: ByteArray,
  val confirmDigest: ByteArray,
) {
  /** The same decision with the guardian this phone stored shown on a vault creation. */
  fun withGuardian(guardian: VaultGuardian?): Prepared {
    val vault = sheet.vault
    if (guardian == null || vault == null || vault.kind != VaultKind.Create) return this
    return Prepared(sheet.copy(vault = vault.copy(guardian = guardian)), outcome, digest, confirmDigest)
  }
}

enum class LineSeverity { Info, Caution, Red }

/** A finding, pinned above the scroll area. [code] is the registry wire name, if it has one. */
data class SheetLine(val severity: LineSeverity, val code: String?, val text: String)

/**
 * An amount as the core formatted it. [text] falls back to the raw base units when unreadable.
 * [verified] is false when the symbol and decimals came from the app, not the core's own list.
 */
data class SheetAmount(val text: String, val readable: Boolean, val verified: Boolean = true)

data class SheetApproval(
  val spender: String,
  val token: String,
  val amount: SheetAmount?,
  val unlimited: Boolean,
  val granted: Boolean,
)

sealed interface SimulationView {
  data object None : SimulationView

  data class Success(val deltas: List<SheetAmount>, val approvals: List<SheetApproval>) : SimulationView

  data class Reverted(val reason: String?) : SimulationView

  data object Failed : SimulationView
}

data class TransactionView(
  val to: String?,
  val value: SheetAmount,
  val transfer: SheetTransfer?,
  val nonce: ULong,
  val gasLimit: ULong,
  val feeCap: SheetAmount,
  val l1FeeEstimate: SheetAmount?,
  val dataHex: String,
  /** The core's verified registry name for [to]; null for an unnamed contract. */
  val toName: String? = null,
)

/** One decoded leaf of typed data or one argument of a call, already sanitised by the core. */
data class SheetField(val path: String, val value: String)

enum class TypedKind {
  Eip2612Permit, Permit2Single, Permit2Batch, Permit2TransferFrom, Permit2BatchTransferFrom,
  SeaportOrder, ContractAccountMessage,
}

data class DomainView(
  val name: String?,
  val version: String?,
  val chainId: String?,
  val verifyingContract: String?,
  /** "Permit2" or "Seaport 1.6", set only for contracts compiled into the core. */
  val label: String?,
)

data class GrantView(
  val token: String,
  val spender: String,
  val amount: SheetAmount,
  val unlimited: Boolean,
  /** Unix seconds; the core saturates a permit that never expires to the largest value. */
  val expiresAt: ULong?,
  val singleUse: Boolean,
)

data class OrderItemView(
  /** What the item is when no amount is readable: a token address, an NFT or a collection. */
  val asset: String,
  val amount: SheetAmount?,
  val anyOfCollection: Boolean,
  val recipient: String?,
)

data class OrderView(
  val gives: List<OrderItemView>,
  val gets: List<OrderItemView>,
  val othersGet: List<OrderItemView>,
  val expiresAt: ULong,
  val zone: String?,
)

data class TypedDataView(
  val kind: TypedKind,
  val primaryType: String,
  val domain: DomainView,
  val grants: List<GrantView>,
  val order: OrderView?,
  val fields: List<SheetField>,
)

enum class VaultKind { Create, ReplaceGuardian, Transfer, Queue, Other }

/** What a vault request is for, as the core classified it, and the vault it touches. */
data class VaultView(val safe: String, val kind: VaultKind, val guardian: VaultGuardian? = null)

/** The guardian of a vault being created, as this phone's own pairing stored it rather than as the app described it. */
data class VaultGuardian(val label: String, val address: String)

/** A grant over every item the wallet holds in a collection, as the core read it from the call. */
data class OperatorGrantView(
  val operator: String,
  val operatorLabel: String,
  val operatorVerified: Boolean,
  val collection: String,
  val collectionLabel: String,
  val allItems: Boolean,
  val lasts: String,
  val leavesNothingNow: Boolean,
)

/** One EIP-7702 authorisation of a type-4 transaction. */
data class DelegationView(val delegate: String, val chainId: String, val nonce: ULong, val clears: Boolean)

data class CallView(val depth: Int, val to: String, val selector: String, val name: String?, val args: List<SheetField>)

data class SheetTransfer(val recipient: String, val amount: SheetAmount)

data class SheetModel(
  val kind: RequestKind,
  /** The dapp's host, or null when the wallet built the request itself. */
  val requester: String?,
  /** The address the request signs from. */
  val from: String,
  /** The user's name for that wallet; empty where no list was consulted. */
  val fromName: String = "",
  val chainId: ULong,
  val chainName: String,
  val lines: List<SheetLine>,
  /** Why the outcome is not Safe, one entry per reason code. Empty for Safe. */
  val reasons: List<String>,
  val simulation: SimulationView,
  val transaction: TransactionView?,
  val message: String?,
  /** Unix seconds after which the check needs refreshing, when the core reported one. */
  val verdictExpiresAt: ULong?,
  /** Every reason code behind the outcome, in the registry's wire names. */
  val codes: List<String> = emptyList(),
  val typedData: TypedDataView? = null,
  val delegations: List<DelegationView> = emptyList(),
  val calls: List<CallView> = emptyList(),
  /** What the user said they meant to do, as one phrase, when an answer was given. */
  val intent: String? = null,
  /** What the core found when it compared that answer with the request. */
  val intentResult: IntentComparison? = null,
  val vault: VaultView? = null,
  val operatorGrant: OperatorGrantView? = null,
)

/** The core's own verdict on the stated intent; no screen infers it from other reasons. */
enum class IntentComparison {
  Matched,
  Mismatch,
  Unsure,

  /** The pick was the core's own reading of the request. It is noted, never counted as a check. */
  Acknowledged,

  /** The pick named what the request is, but the core had nothing to compare it with. It is never worded as checked. */
  Described,
  NotCompared,
}
