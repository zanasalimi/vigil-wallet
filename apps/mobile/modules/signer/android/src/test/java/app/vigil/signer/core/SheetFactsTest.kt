package app.vigil.signer.core

import app.vigil.signer.logic.OutcomeKind
import app.vigil.signer.ui.Copy
import app.vigil.signer.ui.guardedReason
import app.vigil.signer.ui.reason
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SheetFactsTest {
  private val recipient = "0x1111111111111111111111111111111111111111"
  private val token = "0x2222222222222222222222222222222222222222"

  private fun transaction(to: String?, transfer: SheetTransfer?) = TransactionView(
    to = to,
    value = SheetAmount("0 ETH", readable = true),
    transfer = transfer,
    nonce = 7UL,
    gasLimit = 60_000UL,
    feeCap = SheetAmount("0.0002 ETH", readable = true),
    l1FeeEstimate = SheetAmount("0.00001 ETH", readable = true),
    dataHex = "a9059cbb",
  )

  @Test
  fun `a plain contract call shows the core's registry name as verified, or not verified`() {
    val named = model(transaction(recipient, null).copy(toName = "Uniswap"))
    assertEquals("Uniswap · verified", SheetFacts.contractNote(named))
    assertEquals("Not verified", SheetFacts.contractNote(model(transaction(recipient, null))))
  }

  @Test
  fun `a transfer, a plain send and a creation have no contract note`() {
    val transfer = SheetTransfer(recipient, SheetAmount("1 USDC", readable = true))
    assertNull(SheetFacts.contractNote(model(transaction(token, transfer).copy(toName = "Uniswap"))))
    assertNull(SheetFacts.contractNote(model(transaction(recipient, null).copy(dataHex = ""))))
    assertNull(SheetFacts.contractNote(model(transaction(null, null))))
  }

  private fun model(
    transaction: TransactionView?,
    lines: List<SheetLine> = emptyList(),
    simulation: SimulationView = SimulationView.None,
  ) = SheetModel(
    kind = RequestKind.Transaction,
    requester = null,
    from = "0x3333333333333333333333333333333333333333",
    chainId = 1UL,
    chainName = "Ethereum",
    lines = lines,
    reasons = emptyList(),
    simulation = simulation,
    transaction = transaction,
    message = null,
    verdictExpiresAt = null,
  )

  private val tokenTransfer = transaction(token, SheetTransfer(recipient, SheetAmount("25 USDC", readable = true)))

  @Test
  fun `a token transfer shows its recipient and amount, not the contract and zero ether`() {
    val sheet = model(tokenTransfer)
    assertEquals(recipient, SheetFacts.recipient(sheet))
    assertEquals("25 USDC", SheetFacts.headline(sheet)?.text)
  }

  @Test
  fun `a native send shows the address it goes to and its value`() {
    val sheet = model(transaction(recipient, null).copy(value = SheetAmount("1 ETH", readable = true)))
    assertEquals(recipient, SheetFacts.recipient(sheet))
    assertEquals("1 ETH", SheetFacts.headline(sheet)?.text)
  }

  @Test
  fun `a message has no recipient and no headline`() {
    val sheet = model(null)
    assertNull(SheetFacts.recipient(sheet))
    assertNull(SheetFacts.headline(sheet))
  }

  @Test
  fun `info lines are kept for the scroll area and warnings are not duplicated into it`() {
    val info = SheetLine(LineSeverity.Info, null, "Transfers 25 USDC")
    val warning = SheetLine(LineSeverity.Red, "x", "Unlimited approval")
    assertEquals(listOf(info), SheetFacts.infoLines(model(tokenTransfer, listOf(info, warning))))
  }

  @Test
  fun `every field the confirmation covers reaches the rendered model`() {
    val info = SheetLine(LineSeverity.Info, null, "Transfers 25 USDC")
    val sheet = model(tokenTransfer, listOf(info))
    val rendered = SheetFacts.detailRows(sheet).map { it.second } +
      listOfNotNull(SheetFacts.recipient(sheet), SheetFacts.headline(sheet)?.text) +
      SheetFacts.infoLines(sheet).map { it.text }
    val covered = listOf(
      sheet.from, "Ethereum", sheet.chainId.toString(), token, recipient, "25 USDC",
      "7", "0.0002 ETH", "0.00001 ETH", "a9059cbb", info.text,
    )
    covered.forEach { field ->
      assertTrue("$field is not rendered", rendered.any { it.contains(field) })
    }
  }

  private val spender = "0x4444444444444444444444444444444444444444"

  private fun grant(amount: SheetAmount = SheetAmount("1,000 USDC", true), unlimited: Boolean = false, expires: ULong? = 1_796_738_580uL, singleUse: Boolean = false) =
    GrantView(token, spender, amount, unlimited, expires, singleUse)

  private fun typed(kind: TypedKind, grants: List<GrantView> = emptyList(), order: OrderView? = null) =
    TypedDataView(kind, "Permit", DomainView("USD Coin", "2", "1", token, null), grants, order, listOf(SheetField("owner", recipient)))

  private fun typedModel(typedData: TypedDataView, codes: List<String> = emptyList()) =
    model(null).copy(kind = RequestKind.TypedData, typedData = typedData, codes = codes)

  @Test
  fun `a permit states who may spend which token, how much and until when`() {
    val section = SheetFacts.sections(typedModel(typed(TypedKind.Eip2612Permit, listOf(grant())))).single()
    assertEquals("Let 0x4444…4444 spend your USDC", section.title)
    assertTrue(section.body.orEmpty().contains("Up to 1,000 USDC, until 8 Dec 2026, 14:03 UTC"))
    val values = section.rows.map { it.value }
    assertTrue(values.containsAll(listOf(spender, token, "1,000 USDC", "8 Dec 2026, 14:03 UTC")))
  }

  @Test
  fun `a maximum grant reads Unlimited and an endless one has no date`() {
    val section = SheetFacts.sections(
      typedModel(typed(TypedKind.Permit2Single, listOf(grant(unlimited = true, expires = ULong.MAX_VALUE)))),
    ).single()
    assertEquals("Let 0x4444…4444 use Unlimited USDC through Permit2", section.title)
    assertEquals("Access lasts until No expiry.", section.body)
    assertTrue(section.rows.any { it.value == "Unlimited USDC" })
  }

  @Test
  fun `the from row names the wallet beside a short address and never drops the address`() {
    val base = model(null)
    val from = base.from
    assertEquals(IntentText.short(from), SheetFacts.fromRow(base))
    assertEquals("Savings · ${IntentText.short(from)}", SheetFacts.fromRow(base.copy(fromName = "Savings")))
  }

  @Test
  fun `a single-use transfer says so, and an unreadable token is named unknown with its address`() {
    val once = SheetFacts.sections(typedModel(typed(TypedKind.Permit2TransferFrom, listOf(grant(singleUse = true))))).single()
    assertEquals("Let 0x4444…4444 take up to 1,000 USDC once", once.title)
    assertEquals("This signature is single use.", once.body)
    val unknown = SheetFacts.sections(
      typedModel(typed(TypedKind.Eip2612Permit, listOf(grant(amount = SheetAmount("5 ($token)", false))))),
    ).single()
    assertEquals("Unknown token", unknown.title)
    assertTrue(unknown.body.orEmpty().startsWith(token))
  }

  @Test
  fun `an amount in a token the core did not verify says so wherever it is shown`() {
    val unverified = SheetAmount("5 SCAM", readable = true, verified = false)
    assertEquals("5 SCAM (unverified token)", SheetFacts.shown(unverified))
    assertEquals("25 USDC", SheetFacts.shown(SheetAmount("25 USDC", readable = true)))
    val rows = SheetFacts.detailRows(model(transaction(token, SheetTransfer(recipient, unverified))))
    assertTrue(rows.any { it.first == DetailField.TransferAmount && it.second == "5 SCAM (unverified token)" })
    val section = SheetFacts.sections(typedModel(typed(TypedKind.Permit2Single, listOf(grant(amount = unverified))))).single()
    assertTrue(section.title.contains("(unverified token)"))
  }

  @Test
  fun `an unlimited grant and a permit title keep the marker on a symbol the core did not verify`() {
    val unverified = SheetAmount("5 SCAM", readable = true, verified = false)
    assertEquals("Unlimited SCAM (unverified token)", SheetFacts.unlimitedShown(unverified))
    assertEquals("Unlimited USDC", SheetFacts.unlimitedShown(SheetAmount("1 USDC", readable = true)))
    assertEquals("Unlimited", SheetFacts.unlimitedShown(null))
    val permit = SheetFacts.sections(typedModel(typed(TypedKind.Eip2612Permit, listOf(grant(amount = unverified))))).single()
    assertEquals("Let 0x4444…4444 spend your SCAM (unverified token)", permit.title)
    val unlimited = SheetFacts.sections(
      typedModel(typed(TypedKind.Permit2Single, listOf(grant(amount = unverified, unlimited = true)))),
    ).single()
    assertTrue(unlimited.rows.any { it.value == "Unlimited SCAM (unverified token)" })
  }

  @Test
  fun `a batch gets one section per token`() {
    val sections = SheetFacts.sections(typedModel(typed(TypedKind.Permit2Batch, listOf(grant(), grant(SheetAmount("2 DAI", true))))))
    assertEquals(2, sections.size)
    assertTrue(sections[1].title.contains("2 DAI"))
  }

  @Test
  fun `a seaport order lists what you give, get and what others get`() {
    val order = OrderView(
      gives = listOf(OrderItemView("NFT #5 of $token", null, false, null)),
      gets = listOf(OrderItemView("native", SheetAmount("2 ETH", true), false, recipient)),
      othersGet = listOf(OrderItemView(token, null, true, spender)),
      expiresAt = 1_796_738_580uL,
      zone = spender,
    )
    val sections = SheetFacts.sections(typedModel(typed(TypedKind.SeaportOrder, order = order)))
    assertEquals(listOf("You give", "You get", "Others get", "Offer valid until"), sections.map { it.title })
    assertEquals("NFT #5 of $token", sections[0].rows.single().path)
    assertEquals("2 ETH", sections[1].rows.single().path)
    assertEquals("Any item from $token", sections[2].rows.single().path)
    assertTrue(sections[3].rows.any { it.path == "Restricted by $spender" })
    assertTrue(sections[3].rows.any { it.value == "8 Dec 2026, 14:03 UTC" })
  }

  @Test
  fun `an order with nothing to get shows an empty get section rather than hiding it`() {
    val order = OrderView(listOf(OrderItemView("NFT #1", null, false, null)), emptyList(), emptyList(), 0uL, null)
    val titles = SheetFacts.sections(typedModel(typed(TypedKind.SeaportOrder, order = order))).map { it.title }
    assertTrue("You get" in titles)
  }

  @Test
  fun `a contract signature is called out`() {
    val sections = SheetFacts.sections(typedModel(typed(TypedKind.ContractAccountMessage)))
    assertEquals("Contract signature", sections.single().title)
  }

  @Test
  fun `a delegation is red and names the delegate, the network and the nonce`() {
    val section = SheetFacts.sections(
      model(null).copy(delegations = listOf(DelegationView(spender, "0", 3uL, clears = false))),
    ).single()
    assertEquals(Tone.Red, section.tone)
    assertTrue(section.rows.any { it.value == spender })
    assertTrue(section.rows.any { it.value == "Any network" })
    assertTrue(section.rows.any { it.value == "3" })
  }

  @Test
  fun `removing a delegation is stated plainly and is not an alarm`() {
    val section = SheetFacts.sections(model(null).copy(delegations = listOf(DelegationView(spender, "1", 0uL, true)))).single()
    assertEquals("Removes the delegation", section.title)
    assertEquals(Tone.Neutral, section.tone)
  }

  @Test
  fun `nested calls are listed in order with their arguments`() {
    val calls = listOf(
      CallView(0, token, "82ad56cb", "aggregate3", emptyList()),
      CallView(1, spender, "095ea7b3", "approve", listOf(SheetField("spender", recipient), SheetField("amount", "5"))),
      CallView(1, spender, "deadbeef", null, emptyList()),
    )
    val rows = SheetFacts.sections(model(null).copy(calls = calls)).single().rows
    assertEquals(listOf("aggregate3 → $token", "  approve → $spender", "  0xdeadbeef → $spender"), rows.map { it.path })
    assertEquals("spender = $recipient\namount = 5", rows[1].value)
  }

  @Test
  fun `the details of typed data carry the domain and every leaf`() {
    val rows = SheetFacts.typedDetailRows(typedModel(typed(TypedKind.Eip2612Permit))).map { it.value }
    assertTrue(rows.containsAll(listOf("Permit", "USD Coin", "2", "1", token, recipient)))
  }

  @Test
  fun `every field a typed-data confirmation covers reaches the screen`() {
    val sheet = typedModel(typed(TypedKind.Permit2Single, listOf(grant())))
    val shown = SheetFacts.sections(sheet).flatMap { listOf(it.title, it.body.orEmpty()) + it.rows.flatMap { r -> listOf(r.path, r.value) } } +
      SheetFacts.typedDetailRows(sheet).flatMap { listOf(it.path, it.value) }
    listOf(spender, token, "1,000 USDC", "8 Dec 2026, 14:03 UTC", recipient).forEach { field ->
      assertTrue("$field is not rendered", shown.any { it.contains(field) })
    }
  }

  @Test
  fun `red warnings come first and a reason shows once`() {
    val caution = SheetLine(LineSeverity.Caution, "far_expiry", "Lasts a year")
    val red = SheetLine(LineSeverity.Red, "spender_is_eoa", "Spender is a person")
    val sheet = model(null, listOf(caution, red)).copy(reasons = listOf("Lasts a year", "Another reason"))
    assertEquals(listOf("Spender is a person", "Lasts a year", "Another reason"), SheetFacts.warnings(sheet, blocked = false, overlay = false).map { it.text })
  }

  @Test
  fun `an overlay leads the warnings and is red`() {
    val sheet = model(null, listOf(SheetLine(LineSeverity.Caution, "far_expiry", "Lasts a year")))
    val rows = SheetFacts.warnings(sheet, blocked = false, overlay = true)
    assertEquals(LineSeverity.Red, rows.first().severity)
    assertEquals("overlay_detected", rows.first().code)
    assertTrue(rows.first().text.startsWith("Another app is drawing over Vigil"))
  }

  @Test
  fun `a modified phone adds one caution line after the red ones and does not touch the others`() {
    val red = SheetLine(LineSeverity.Red, "spender_is_eoa", "Spender is a person")
    val sheet = model(null, listOf(SheetLine(LineSeverity.Caution, "far_expiry", "Lasts a year"), red))
    val rows = SheetFacts.warnings(sheet, blocked = false, overlay = false, deviceWarning = true)
    assertEquals(listOf("Spender is a person", Copy.DEVICE_WARNING, "Lasts a year"), rows.map { it.text })
    assertEquals(LineSeverity.Caution, rows[1].severity)
    assertEquals(SheetFacts.warnings(sheet, blocked = false, overlay = false).size + 1, rows.size)
  }

  @Test
  fun `the intent result is the one the core decided`() {
    fun status(result: IntentComparison?, vararg codes: String) =
      SheetFacts.intentCheck(model(null).copy(intent = "send 1 ETH", intentResult = result, codes = codes.toList()))?.status
    assertEquals(IntentStatus.Matches, status(IntentComparison.Matched))
    assertEquals(IntentStatus.Mismatch, status(IntentComparison.Mismatch, "intent_mismatch", "intent_changed"))
    assertEquals(IntentStatus.Changed, status(IntentComparison.Matched, "intent_changed"))
    assertEquals(IntentStatus.Unsure, status(IntentComparison.Unsure, "intent_unsure"))
    // A caution the app raised cannot turn "unsure" into "changed".
    assertEquals(IntentStatus.Unsure, status(IntentComparison.Unsure, "intent_changed"))
    assertNull(SheetFacts.intentCheck(model(null)))
  }

  @Test
  fun `an answer the core could not compare never reads as a match`() {
    fun status(result: IntentComparison?) =
      SheetFacts.intentCheck(model(null).copy(intent = "send 1 ETH", intentResult = result))?.status
    assertEquals(IntentStatus.Unavailable, status(IntentComparison.NotCompared))
    assertEquals(IntentStatus.Unavailable, status(null))
  }

  @Test
  fun `a mismatch carries the core's own description of the difference`() {
    val line = SheetLine(LineSeverity.Red, "intent_mismatch", "This also sends 0.5 ETH")
    val check = SheetFacts.intentCheck(model(null, listOf(line)).copy(intent = "send 1 ETH", intentResult = IntentComparison.Mismatch, codes = listOf("intent_mismatch")))
    assertEquals("This also sends 0.5 ETH", check?.detail)
  }

  private val vault = "0x4444444444444444444444444444444444444444"

  @Test
  fun `a vault action leads the sections with what it does and the vault it is for`() {
    val create = SheetFacts.sections(model(null).copy(vault = VaultView(vault, VaultKind.Create))).first()
    assertEquals(Copy.VAULT_CREATE_TITLE, create.title)
    assertEquals(listOf(SheetField(Copy.VAULT, vault)), create.rows)
    val replace = SheetFacts.sections(model(null).copy(vault = VaultView(vault, VaultKind.ReplaceGuardian))).first()
    assertEquals(Copy.VAULT_REPLACE_TITLE, replace.title)
  }

  @Test
  fun `a vault creation names the guardian by the label the pairing stored`() {
    val guardian = VaultGuardian("Pixel 8", "0x27b1fdb04752bbc536007a920d24acb045561c26")
    val section = SheetFacts.sections(model(null).copy(vault = VaultView(vault, VaultKind.Create, guardian))).first()
    assertEquals(
      listOf(SheetField(Copy.VAULT, vault), SheetField(Copy.GUARDIAN, "Pixel 8"), SheetField(Copy.GUARDIAN_ACCOUNT, guardian.address)),
      section.rows,
    )
  }

  @Test
  fun `the stored guardian is added to a creation sheet and to nothing else`() {
    val guardian = VaultGuardian("Pixel 8", "0x27b1fdb04752bbc536007a920d24acb045561c26")
    val bytes = ByteArray(32)
    fun prepared(kind: VaultKind?) = Prepared(model(null).copy(vault = kind?.let { VaultView(vault, it) }), OutcomeKind.Guarded, bytes, bytes)
    assertEquals(guardian, prepared(VaultKind.Create).withGuardian(guardian).sheet.vault?.guardian)
    assertNull(prepared(VaultKind.Create).withGuardian(null).sheet.vault?.guardian)
    assertNull(prepared(VaultKind.Transfer).withGuardian(guardian).sheet.vault?.guardian)
    assertNull(prepared(null).withGuardian(guardian).sheet.vault)
  }

  @Test
  fun `a vault transfer is marked as skipping the delay`() {
    val section = SheetFacts.sections(model(null).copy(vault = VaultView(vault, VaultKind.Transfer))).first()
    assertEquals(Copy.VAULT_TRANSFER_TITLE, section.title)
    assertEquals(Tone.Red, section.tone)
  }

  @Test
  fun `a queued vault withdrawal is named and keeps the waiting time in view`() {
    val section = SheetFacts.sections(model(null).copy(vault = VaultView(vault, VaultKind.Queue))).first()
    assertEquals(Copy.VAULT_QUEUE_TITLE, section.title)
    assertEquals(Tone.Caution, section.tone)
    assertEquals(listOf(SheetField(Copy.VAULT, vault)), section.rows)
  }

  @Test
  fun `a request with no vault adds no vault section`() {
    assertTrue(SheetFacts.sections(model(null)).isEmpty())
  }

  @Test
  fun `the admin reasons of a guarded sheet describe a change the user started`() {
    assertEquals(Copy.reason("safe_admin_call").orEmpty().contains("blocks"), true)
    assertEquals(false, Copy.guardedReason("safe_admin_call").contains("blocks"))
    assertEquals(false, Copy.guardedReason("delay_config_change").contains("blocks"))
    assertEquals(Copy.reason("delay_bypass"), Copy.guardedReason("delay_bypass"))
  }

  private val operator = "0x1E0049783F008A0085193E00003D00cd54003c71"
  private val collection = "0xBd3531dA5CF5857e7CfAA92426877b022e612cf8"

  private fun operatorGrant(allItems: Boolean = true, leavesNothingNow: Boolean = true) = OperatorGrantView(
    operator = operator,
    operatorLabel = "OpenSea",
    operatorVerified = true,
    collection = collection,
    collectionLabel = "Pudgy Penguins",
    allItems = allItems,
    lasts = "Until you revoke it",
    leavesNothingNow = leavesNothingNow,
  )

  @Test
  fun `an operator grant is drawn from the core's own labels and the fixed copy`() {
    val card = SheetFacts.grantCard(model(tokenTransfer).copy(operatorGrant = operatorGrant()))
    assertEquals(Copy.operatorCanMove("OpenSea"), card?.title)
    assertEquals("Pudgy Penguins", card?.collection)
    assertEquals(Copy.ALL_ITEMS, card?.scope)
    assertEquals("OpenSea", card?.verifiedOperator)
    assertEquals(IntentText.short(operator), card?.operatorShort)
    assertEquals("Ethereum", card?.chainName)
    assertEquals("Until you revoke it", card?.lasts)
    assertEquals(true, card?.leavesNothing)
  }

  @Test
  fun `a request without a grant has no grant card`() {
    assertNull(SheetFacts.grantCard(model(tokenTransfer)))
  }

  @Test
  fun `a grant that is not for every item is not drawn as one, so the plain card stays`() {
    assertNull(SheetFacts.grantCard(model(tokenTransfer).copy(operatorGrant = operatorGrant(allItems = false))))
  }

  @Test
  fun `nothing is claimed about what leaves when the core did not say so`() {
    val card = SheetFacts.grantCard(model(tokenTransfer).copy(operatorGrant = operatorGrant(leavesNothingNow = false)))
    assertEquals(false, card?.leavesNothing)
  }

  @Test
  fun `the details give the full operator and collection addresses`() {
    val rows = SheetFacts.grantDetailRows(model(tokenTransfer).copy(operatorGrant = operatorGrant()))
    assertEquals(listOf(SheetField(Copy.OPERATOR, operator), SheetField(Copy.COLLECTION, collection)), rows)
    assertTrue(SheetFacts.grantDetailRows(model(tokenTransfer)).isEmpty())
  }

  private val feeLine = SheetLine(LineSeverity.Info, null, "Network fee: at most 0.00000000000084 ETH (gas limit 21000 at up to 0.00000004 gwei per gas); transaction number 3")
  private val sendLine = SheetLine(LineSeverity.Info, null, "Sends 0.001 ETH to $recipient")
  private val callLine = SheetLine(LineSeverity.Info, null, "Calls swap on the router")

  @Test
  fun `a fee too small for four decimals reads as less than, never as zero`() {
    val tiny = model(transaction(recipient, null).copy(feeCap = SheetAmount("0.00000000000084 ETH", readable = true)))
    assertEquals("Less than 0.0001 ETH", SheetFacts.feeBrief(tiny))
    assertEquals("0.0002 ETH", SheetFacts.feeBrief(model(tokenTransfer)))
  }

  @Test
  fun `an unreadable fee is left as the core wrote it`() {
    val odd = model(transaction(recipient, null).copy(feeCap = SheetAmount("84 base units", readable = false)))
    assertEquals("84 base units", SheetFacts.feeBrief(odd))
  }

  @Test
  fun `the fee line that repeats the rows is left out, the exact numbers stay in the details`() {
    val sheet = model(transaction(recipient, null).copy(dataHex = ""), lines = listOf(feeLine, sendLine))
    assertTrue(SheetFacts.summaryLines(sheet).isEmpty())
    assertTrue(SheetFacts.detailRows(sheet).any { it.first == DetailField.NetworkFee })
  }

  @Test
  fun `a contract call keeps the lines that say what it does and drops only the fee line`() {
    val sheet = model(transaction(token, null), lines = listOf(callLine, feeLine))
    assertEquals(listOf(callLine), SheetFacts.summaryLines(sheet))
  }

  @Test
  fun `a message with no transaction keeps all its info lines`() {
    val sheet = model(null, lines = listOf(callLine))
    assertEquals(listOf(callLine), SheetFacts.summaryLines(sheet))
  }

  @Test
  fun `the recipient is shown short with the full address in the details`() {
    val sheet = model(transaction(recipient, null))
    assertEquals(IntentText.short(recipient), SheetFacts.recipientShort(sheet))
    assertTrue(SheetFacts.detailRows(sheet).any { it.second == recipient })
  }

  private fun grantedApproval(spender: String, granted: Boolean = true) =
    SheetApproval(spender = spender, token = token, amount = null, unlimited = true, granted = granted)

  private fun rendered(address: String) = AddressGroups.rows(address).flatten().joinToString("") { it.text }

  @Test
  fun `the whole recipient address is always drawn, for a send and for a token transfer`() {
    val send = model(transaction(recipient, null).copy(dataHex = ""))
    val transfer = model(tokenTransfer)
    listOf(send, transfer).forEach { sheet ->
      val drawn = SheetFacts.cardAddresses(sheet).single { it.role == AddressRole.Recipient }
      assertEquals(recipient, drawn.address)
      assertEquals(recipient, rendered(drawn.address))
    }
  }

  @Test
  fun `the whole spender address of every granted approval is drawn`() {
    val other = "0x5555555555555555555555555555555555555555"
    val sheet = model(
      transaction(token, null),
      simulation = SimulationView.Success(emptyList(), listOf(grantedApproval(recipient), grantedApproval(other, granted = false), grantedApproval(other))),
    )
    assertEquals(listOf(recipient, other), SheetFacts.cardAddresses(sheet).filter { it.role == AddressRole.Spender }.map { it.address })
  }

  @Test
  fun `the whole operator address of a grant is drawn`() {
    val sheet = model(null).copy(operatorGrant = operatorGrant())
    assertEquals(listOf(operator), SheetFacts.cardAddresses(sheet).filter { it.role == AddressRole.Operator }.map { it.address })
    assertEquals(operator, rendered(operator))
  }

  @Test
  fun `a request with no address to show draws none`() {
    assertTrue(SheetFacts.cardAddresses(model(null)).isEmpty())
  }
}
