package app.vigil.signer.core

import app.vigil.signer.logic.OutcomeKind

/** What the core decided and what the sheet draws. Built only from the core's own output. */
class Prepared(
  val sheet: SheetModel,
  val outcome: OutcomeKind,
  val digest: ByteArray,
  val confirmDigest: ByteArray,
)

enum class LineSeverity { Info, Caution, Red }

/** A finding, pinned above the scroll area. [code] is the registry wire name, if it has one. */
data class SheetLine(val severity: LineSeverity, val code: String?, val text: String)

/** An amount as the core formatted it. [text] falls back to the raw base units when unreadable. */
data class SheetAmount(val text: String, val readable: Boolean)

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
)

data class SheetTransfer(val recipient: String, val amount: SheetAmount)

data class SheetModel(
  val kind: RequestKind,
  /** The dapp's host, or null when the wallet built the request itself. */
  val requester: String?,
  val from: String,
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
)

enum class DetailField { Network, From, To, Recipient, TransferAmount, Nonce, NetworkFee, L1Fee, RawData }

/**
 * What the sheet states for a transaction, chosen in one place so the confirmation digest and
 * the screen cannot drift apart: everything the user confirms is drawn, and the party that
 * receives the funds is never behind a toggle.
 */
object SheetFacts {
  /** For a token transfer the recipient is inside the calldata; `to` is only the contract. */
  fun recipient(model: SheetModel): String? =
    model.transaction?.let { it.transfer?.recipient ?: it.to }

  /** The amount that leaves the wallet, from the transaction itself when no check backs it. */
  fun headline(model: SheetModel): SheetAmount? {
    val transaction = model.transaction ?: return null
    return transaction.transfer?.amount ?: transaction.value
  }

  fun infoLines(model: SheetModel): List<SheetLine> = model.lines.filter { it.severity == LineSeverity.Info }

  fun detailRows(model: SheetModel): List<Pair<DetailField, String>> {
    val transaction = model.transaction ?: return emptyList()
    return buildList {
      add(DetailField.Network to "${model.chainName} (${model.chainId})")
      add(DetailField.From to model.from)
      transaction.transfer?.let {
        add(DetailField.Recipient to it.recipient)
        add(DetailField.TransferAmount to it.amount.text)
      }
      add(DetailField.To to (transaction.to ?: ""))
      add(DetailField.Nonce to transaction.nonce.toString())
      add(DetailField.NetworkFee to transaction.feeCap.text)
      transaction.l1FeeEstimate?.let { add(DetailField.L1Fee to it.text) }
      if (transaction.dataHex.isNotEmpty()) add(DetailField.RawData to transaction.dataHex)
    }
  }
}
