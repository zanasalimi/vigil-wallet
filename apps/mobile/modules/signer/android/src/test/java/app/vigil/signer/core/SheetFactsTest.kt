package app.vigil.signer.core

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
}
