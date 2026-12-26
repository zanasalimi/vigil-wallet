package app.vigil.signer.core

import app.vigil.signer.logic.DateText
import app.vigil.signer.logic.Units
import app.vigil.signer.ui.Copy
import app.vigil.signer.ui.reason

enum class DetailField { Network, From, To, Recipient, TransferAmount, Nonce, NetworkFee, L1Fee, RawData }

enum class Tone { Neutral, Caution, Red }

/** One block of the "What you're signing" card: a headline, a sentence, and the exact values. */
data class SheetSection(val title: String, val body: String?, val rows: List<SheetField>, val tone: Tone = Tone.Caution)

enum class IntentStatus { Matches, Mismatch, Unsure, Acknowledged, Changed, Unavailable }

/** How the user's answer compares with the request, as the core decided. */
data class IntentCheck(val said: String, val status: IntentStatus, val detail: String?)

/** The request card of an operator grant; every word but the fixed labels is the core's. */
/** [verifiedOperator] is set only when the core named the operator from its verified registry. */
data class GrantCard(
  val title: String,
  val collection: String,
  val scope: String,
  val lasts: String,
  val leavesNothing: Boolean,
  val verifiedOperator: String?,
  /** The row names the operator and shows its short address; the whole address sits under it. */
  val operatorShort: String,
  val chainName: String,
)

enum class AddressRole { Recipient, Spender, Operator }

/** A party that can receive or move the user's assets, drawn in full on the card. */
data class CardAddress(val role: AddressRole, val address: String)

/**
 * What the sheet states, chosen in one place so the confirmation digest and the screen cannot
 * drift apart: everything the user confirms is drawn, and the party that receives the funds is
 * never behind a toggle. A short form in a row title is only a label: the whole address is always
 * drawn beside it, because an address that matches at both ends is how poisoning works.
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

  /** The core's text for an amount, with a note when the token's name and decimals are not the core's own. */
  fun shown(amount: SheetAmount): String =
    if (amount.verified) amount.text else "${amount.text} (${Copy.UNVERIFIED_TOKEN})"

  /** "Unlimited USDC" for a maximum approval, keeping the note when the symbol is not the core's own. */
  fun unlimitedShown(amount: SheetAmount?): String {
    val symbol = amount?.let { shownSymbol(it) } ?: return Copy.UNLIMITED
    return "${Copy.UNLIMITED} $symbol"
  }

  private fun shownSymbol(amount: SheetAmount): String? =
    Units.symbolOf(amount.text)?.let { if (amount.verified) it else "$it (${Copy.UNVERIFIED_TOKEN})" }

  fun infoLines(model: SheetModel): List<SheetLine> = model.lines.filter { it.severity == LineSeverity.Info }

  /**
   * The core's plain-language lines worth drawing under the card. The fee line repeats the fee row
   * and the gas and nonce rows of the details, and for a send or transfer the other lines repeat
   * the amount and recipient rows. A contract call keeps the lines that say what it does.
   */
  fun summaryLines(model: SheetModel): List<SheetLine> {
    val transaction = model.transaction ?: return infoLines(model)
    if (transaction.transfer != null || transaction.dataHex.isEmpty()) return emptyList()
    return infoLines(model).filterNot { it.text.startsWith(FEE_LINE_PREFIX) }
  }

  /** The fee for a glance, rounded the kit's way; the exact cap is in the details. */
  fun feeBrief(model: SheetModel): String? {
    val fee = model.transaction?.feeCap ?: return null
    if (!fee.readable) return fee.text
    val brief = Units.brief(fee.text)
    return if (brief.below) Copy.lessThan(brief.text) else brief.text
  }

  /**
   * Every address that receives funds or gains the right to move them, for the card to draw in
   * full: the recipient, the spender of each granted approval and the operator of a grant.
   */
  fun cardAddresses(model: SheetModel): List<CardAddress> = buildList {
    recipient(model)?.let { add(CardAddress(AddressRole.Recipient, it)) }
    (model.simulation as? SimulationView.Success)?.approvals.orEmpty().filter { it.granted }.distinctBy { it.spender.lowercase() }
      .forEach { add(CardAddress(AddressRole.Spender, it.spender)) }
    model.operatorGrant?.let { add(CardAddress(AddressRole.Operator, it.operator)) }
  }

  /**
   * The line under "Contract" for a plain call: the core's registry name with "verified", or "Not verified".
   * Null when the request does not call a contract. The name is never worded here.
   */
  fun contractNote(model: SheetModel): String? {
    val tx = model.transaction ?: return null
    if (tx.transfer != null || tx.to == null || tx.dataHex.isEmpty()) return null
    return tx.toName?.let(Copy::verifiedName) ?: Copy.NOT_VERIFIED
  }

  /** The recipient in the short form for a row title; the whole address is drawn beside it. */
  fun recipientShort(model: SheetModel): String? = recipient(model)?.let(IntentText::short)

  /** The chain's own unit, read from the amount the core formatted, for amounts native code writes itself. */
  fun nativeSymbol(model: SheetModel): String? =
    model.transaction?.value?.takeIf { it.readable }?.let { Units.symbolOf(it.text) }

  /**
   * Every warning for the pinned area, Red before Caution and each reason once. The overlay
   * row, when one is showing, leads because nothing else on the sheet can be trusted until it
   * is gone.
   */
  fun warnings(model: SheetModel, blocked: Boolean, overlay: Boolean, deviceWarning: Boolean = false): List<SheetLine> {
    val severity = if (blocked) LineSeverity.Red else LineSeverity.Caution
    val rows = buildList {
      if (overlay) add(SheetLine(LineSeverity.Red, OVERLAY, Copy.reason(OVERLAY).orEmpty()))
      // One line, and the sign control is left as the core's outcome made it.
      if (deviceWarning) add(SheetLine(LineSeverity.Caution, DEVICE_INTEGRITY, Copy.DEVICE_WARNING))
      addAll(model.lines.filter { it.severity != LineSeverity.Info })
      model.reasons.forEach { add(SheetLine(severity, null, it)) }
    }
    return rows.distinctBy { it.code ?: it.text }.distinctBy { it.text }.sortedBy { if (it.severity == LineSeverity.Red) 0 else 1 }
  }

  /** The pinned From row: the wallet's name as a label beside the short address, which is the identity. */
  fun fromRow(model: SheetModel): String {
    val address = IntentText.short(model.from)
    return if (model.fromName.isEmpty()) address else "${model.fromName} · $address"
  }

  fun detailRows(model: SheetModel): List<Pair<DetailField, String>> {
    val transaction = model.transaction ?: return emptyList()
    return buildList {
      add(DetailField.Network to "${model.chainName} (${model.chainId})")
      add(DetailField.From to model.from)
      transaction.transfer?.let {
        add(DetailField.Recipient to it.recipient)
        add(DetailField.TransferAmount to shown(it.amount))
      }
      add(DetailField.To to (transaction.to ?: ""))
      add(DetailField.Nonce to transaction.nonce.toString())
      add(DetailField.NetworkFee to transaction.feeCap.text)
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
      model.vault?.let { add(vaultSection(it)) }
      model.typedData?.let { addAll(typedSections(it)) }
      model.delegations.forEach { add(delegation(it)) }
      if (model.calls.isNotEmpty()) add(calls(model.calls))
    }

  /** Null unless the core says the grant covers every item, so a narrower one is never drawn as this card. */
  fun grantCard(model: SheetModel): GrantCard? {
    val grant = model.operatorGrant?.takeIf { it.allItems } ?: return null
    return GrantCard(
      Copy.operatorCanMove(grant.operatorLabel), grant.collectionLabel, Copy.ALL_ITEMS, grant.lasts, grant.leavesNothingNow,
      grant.operatorLabel.takeIf { grant.operatorVerified },
      IntentText.short(grant.operator), model.chainName,
    )
  }

  /** The labels on the card can be shortened or a brand, so the full addresses are one tap away. */
  fun grantDetailRows(model: SheetModel): List<SheetField> =
    model.operatorGrant?.let { listOf(SheetField(Copy.OPERATOR, it.operator), SheetField(Copy.COLLECTION, it.collection)) }.orEmpty()

  fun intentCheck(model: SheetModel): IntentCheck? {
    val said = model.intent ?: return null
    val status = when {
      model.intentResult == IntentComparison.Mismatch -> IntentStatus.Mismatch
      // Above "changed": the app can raise that caution, so it must not be able to relabel
      // what the core could not decide.
      model.intentResult == IntentComparison.Unsure -> IntentStatus.Unsure
      model.intentResult == IntentComparison.Acknowledged || model.intentResult == IntentComparison.Described -> IntentStatus.Acknowledged
      "intent_changed" in model.codes -> IntentStatus.Changed
      model.intentResult == IntentComparison.Matched -> IntentStatus.Matches
      else -> IntentStatus.Unavailable
    }
    val detail = model.lines.firstOrNull { it.code == "intent_mismatch" }?.text?.takeIf { it.isNotEmpty() }
      ?: Copy.reason("intent_mismatch").takeIf { status == IntentStatus.Mismatch }
    return IntentCheck(said, status, detail)
  }

  private fun vaultSection(vault: VaultView): SheetSection {
    val title = when (vault.kind) {
      VaultKind.Create -> Copy.VAULT_CREATE_TITLE
      VaultKind.ReplaceGuardian -> Copy.VAULT_REPLACE_TITLE
      VaultKind.Transfer -> Copy.VAULT_TRANSFER_TITLE
      VaultKind.Queue -> Copy.VAULT_QUEUE_TITLE
      VaultKind.Other -> Copy.VAULT_OTHER_TITLE
    }
    // Skipping the waiting time is the one vault action that removes the protection, so it is drawn in red.
    val tone = if (vault.kind == VaultKind.Transfer) Tone.Red else Tone.Caution
    val rows = buildList {
      add(SheetField(Copy.VAULT, vault.safe))
      vault.guardian?.let {
        add(SheetField(Copy.GUARDIAN, it.label))
        add(SheetField(Copy.GUARDIAN_ACCOUNT, it.address))
      }
    }
    return SheetSection(title, null, rows, tone)
  }

  private fun typedSections(typed: TypedDataView): List<SheetSection> =
    buildList {
      if (typed.kind == TypedKind.ContractAccountMessage) {
        add(SheetSection(Copy.CONTRACT_SIGNATURE_TITLE, Copy.CONTRACT_SIGNATURE_BODY, emptyList()))
      }
      typed.grants.forEach { add(grant(typed.kind, it)) }
      typed.order?.let { addAll(order(it)) }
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
    val symbol = shownSymbol(grant.amount) ?: Copy.TOKENS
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
      unlimitedShown(grant.amount)
    } else {
      shown(grant.amount)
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
      item.amount != null -> if (item.amount.readable) shown(item.amount) else "${Copy.UNKNOWN_TOKEN}: ${item.amount.text}"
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

  // The line the core writes for the fee; the card already shows it, so it is not drawn twice.
  private const val FEE_LINE_PREFIX = "Network fee:"
  const val OVERLAY = "overlay_detected"
  const val DEVICE_INTEGRITY = "device_integrity"
}
