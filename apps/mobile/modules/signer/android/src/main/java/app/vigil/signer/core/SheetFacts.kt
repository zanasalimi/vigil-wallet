package app.vigil.signer.core

import app.vigil.signer.logic.DateText
import app.vigil.signer.logic.Units
import app.vigil.signer.ui.Copy

enum class DetailField { Network, From, To, Recipient, TransferAmount, Nonce, NetworkFee, L1Fee, RawData }

enum class Tone { Neutral, Caution, Red }

/** One block of the "What you're signing" card: a headline, a sentence, and the exact values. */
data class SheetSection(val title: String, val body: String?, val rows: List<SheetField>, val tone: Tone = Tone.Caution)

enum class IntentStatus { Matches, Mismatch, Unsure, Changed, Unavailable }

/** How the user's answer compares with the request, from the codes the core raised. */
data class IntentCheck(val said: String, val status: IntentStatus, val detail: String?)

/**
 * What the sheet states, chosen in one place so the confirmation digest and the screen cannot
 * drift apart: everything the user confirms is drawn, and the party that receives the funds is
 * never behind a toggle.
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

  /** The chain's own unit, read from the amount the core formatted, for wording the core leaves in wei. */
  fun nativeSymbol(model: SheetModel): String? =
    model.transaction?.value?.takeIf { it.readable }?.let { Units.symbolOf(it.text) }

  /** An info line as drawn: raw wei in a transaction's sentences becomes the chain's unit. */
  fun infoText(model: SheetModel, line: SheetLine): String =
    if (model.kind == RequestKind.Transaction) Units.humaniseWei(line.text, nativeSymbol(model)) else line.text

  /**
   * Every warning for the pinned area, Red before Caution and each reason once. The overlay
   * row, when one is showing, leads because nothing else on the sheet can be trusted until it
   * is gone.
   */
  fun warnings(model: SheetModel, blocked: Boolean, overlay: Boolean): List<SheetLine> {
    val severity = if (blocked) LineSeverity.Red else LineSeverity.Caution
    val rows = buildList {
      if (overlay) add(SheetLine(LineSeverity.Red, OVERLAY, Copy.reason(OVERLAY).orEmpty()))
      addAll(model.lines.filter { it.severity != LineSeverity.Info })
      model.reasons.forEach { add(SheetLine(severity, null, it)) }
    }
    return rows.distinctBy { it.code ?: it.text }.distinctBy { it.text }.sortedBy { if (it.severity == LineSeverity.Red) 0 else 1 }
  }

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
      add(DetailField.NetworkFee to infoText(model, SheetLine(LineSeverity.Info, null, transaction.feeCap.text)))
      transaction.l1FeeEstimate?.let { add(DetailField.L1Fee to it.text) }
      if (transaction.dataHex.isNotEmpty()) add(DetailField.RawData to transaction.dataHex)
    }
  }

  /** Domain and every leaf of the typed data, for the details disclosure. */
  fun typedDetailRows(model: SheetModel): List<SheetField> {
    val typed = model.typedData ?: return emptyList()
    val domain = typed.domain
    return buildList {
      add(SheetField(Copy.PRIMARY_TYPE, typed.primaryType))
      domain.name?.let { add(SheetField(Copy.DOMAIN_NAME, it)) }
      domain.version?.let { add(SheetField(Copy.DOMAIN_VERSION, it)) }
      domain.chainId?.let { add(SheetField(Copy.NETWORK, it)) }
      domain.verifyingContract?.let { add(SheetField(Copy.CONTRACT, listOfNotNull(it, domain.label?.let { l -> "($l)" }).joinToString(" "))) }
      addAll(typed.fields)
    }
  }

  /** The sections of the scrolling card for typed data, delegations and nested calls. */
  fun sections(model: SheetModel): List<SheetSection> =
    buildList {
      model.typedData?.let { addAll(typedSections(it)) }
      model.delegations.forEach { add(delegation(it)) }
      if (model.calls.isNotEmpty()) add(calls(model.calls))
    }

  fun intentCheck(model: SheetModel): IntentCheck? {
    val said = model.intent ?: return null
    val codes = model.codes.toSet() + model.lines.mapNotNull { it.code }
    val status = when {
      "intent_mismatch" in codes -> IntentStatus.Mismatch
      "intent_changed" in codes -> IntentStatus.Changed
      "intent_unsure" in codes -> IntentStatus.Unsure
      "verdict_unavailable" in codes -> IntentStatus.Unavailable
      else -> IntentStatus.Matches
    }
    val detail = model.lines.firstOrNull { it.code == "intent_mismatch" }?.text?.takeIf { it.isNotEmpty() }
      ?: Copy.reason("intent_mismatch").takeIf { status == IntentStatus.Mismatch }
    return IntentCheck(said, status, detail)
  }

  private fun typedSections(typed: TypedDataView): List<SheetSection> =
    buildList {
      if (typed.kind == TypedKind.ContractAccountMessage) {
        add(SheetSection(Copy.CONTRACT_SIGNATURE_TITLE, Copy.CONTRACT_SIGNATURE_BODY, emptyList()))
      }
      typed.grants.forEach { add(grant(typed.kind, it)) }
      typed.order?.let { addAll(order(it)) }
      if (typed.witness.isNotEmpty()) {
        add(SheetSection(Copy.WITNESS_TITLE, Copy.witnessBody(typed.witness.joinToString(", ") { it.path }), typed.witness))
      }
    }

  private fun grant(kind: TypedKind, grant: GrantView): SheetSection {
    val rows = buildList {
      add(SheetField(Copy.SPENDER, grant.spender))
      add(SheetField(Copy.TOKEN, grant.token))
      add(SheetField(Copy.AMOUNT, amountText(grant)))
      add(SheetField(if (grant.singleUse) Copy.SIGN_BEFORE else Copy.VALID_UNTIL, date(grant.expiresAt)))
    }
    if (!grant.amount.readable) {
      return SheetSection(Copy.UNKNOWN_TOKEN, Copy.unknownTokenBody(grant.token), rows)
    }
    val amount = amountText(grant)
    val symbol = Units.symbolOf(grant.amount.text) ?: Copy.TOKENS
    val spender = IntentText.short(grant.spender)
    return when (kind) {
      TypedKind.Eip2612Permit ->
        SheetSection(Copy.permitTitle(spender, symbol), Copy.permitBody(amount, date(grant.expiresAt)), rows)
      TypedKind.Permit2Single, TypedKind.Permit2Batch ->
        SheetSection(Copy.permit2Title(spender, amount), Copy.permit2Body(date(grant.expiresAt)), rows)
      else -> SheetSection(Copy.transferTitle(spender, amount), Copy.TRANSFER_BODY, rows)
    }
  }

  /** "Unlimited USDC" for a maximum grant; the core's own digits otherwise. */
  private fun amountText(grant: GrantView): String =
    if (grant.unlimited) {
      Units.symbolOf(grant.amount.text)?.let { "${Copy.UNLIMITED} $it" } ?: Copy.UNLIMITED
    } else {
      grant.amount.text
    }

  private fun date(seconds: ULong?): String = seconds?.let(DateText::format) ?: Copy.NO_EXPIRY

  private fun order(order: OrderView): List<SheetSection> =
    buildList {
      add(SheetSection(Copy.YOU_GIVE, null, order.gives.map(::item)))
      add(SheetSection(Copy.YOU_GET, null, order.gets.map(::item)))
      if (order.othersGet.isNotEmpty()) add(SheetSection(Copy.OTHERS_GET, null, order.othersGet.map(::item)))
      val ends = listOfNotNull(SheetField(Copy.OFFER_VALID, date(order.expiresAt)), order.zone?.let { SheetField(Copy.restrictedBy(it), "") })
      add(SheetSection(Copy.OFFER_VALID, null, ends, Tone.Neutral))
    }

  private fun item(item: OrderItemView): SheetField {
    val what = when {
      item.anyOfCollection -> Copy.anyFromCollection(item.asset)
      item.amount != null -> if (item.amount.readable) item.amount.text else "${Copy.UNKNOWN_TOKEN}: ${item.amount.text}"
      else -> item.asset
    }
    return SheetField(what, item.recipient.orEmpty())
  }

  private fun delegation(delegation: DelegationView): SheetSection {
    if (delegation.clears) return SheetSection(Copy.DELEGATION_CLEARS, null, emptyList(), Tone.Neutral)
    val network = if (delegation.chainId == "0") Copy.ANY_NETWORK else "${Copy.NETWORK} ${delegation.chainId}"
    return SheetSection(
      Copy.DELEGATION_TITLE,
      Copy.delegationBody(IntentText.short(delegation.delegate)),
      listOf(
        SheetField(Copy.DELEGATE, delegation.delegate),
        SheetField(Copy.NETWORK, network),
        SheetField(Copy.NONCE, delegation.nonce.toString()),
      ),
      Tone.Red,
    )
  }

  private fun calls(calls: List<CallView>): SheetSection =
    SheetSection(
      Copy.CALLS_TITLE,
      null,
      calls.map { call ->
        val indent = "  ".repeat(call.depth)
        val label = call.name ?: "0x${call.selector}"
        SheetField(
          "$indent$label${if (call.to.isNotEmpty()) " → ${call.to}" else ""}",
          call.args.joinToString("\n") { "${it.path} = ${it.value}" },
        )
      },
      Tone.Neutral,
    )

  const val OVERLAY = "overlay_detected"
}
