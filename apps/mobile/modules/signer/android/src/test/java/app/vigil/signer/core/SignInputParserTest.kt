package app.vigil.signer.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class SignInputParserTest {
  private val hash = "ab".repeat(32)

  private fun request(
    kind: String = "transaction",
    signer: Any = mapOf("kind" to "derived", "index" to 0),
    chainId: Any = "11155111",
    payload: Any = "02c0",
  ) = mapOf("kind" to kind, "signer" to signer, "chainId" to chainId, "payload" to payload)

  private fun context(
    requester: Any = mapOf("kind" to "wallet"),
    cautions: Any = emptyList<String>(),
    assets: Any = emptyList<Any>(),
    head: Any? = null,
    intent: Any? = null,
  ) = mapOf(
    "requester" to requester, "clientCautions" to cautions, "assets" to assets, "head" to head, "l1FeeEstimate" to null,
    "intent" to intent,
  )

  private fun verdict(envelope: Any = "Zm9v", requestHash: Any = hash, minBlock: Any = "100") =
    mapOf("envelope" to envelope, "requestHash" to requestHash, "minBlock" to minBlock)

  private fun invalid(
    request: Map<String, Any?> = request(),
    verdicts: List<Map<String, Any?>> = emptyList(),
    context: Map<String, Any?> = context(),
  ): String = assertThrows(InvalidSignInput::class.java) { SignInputParser.parse(request, verdicts, context) }.field

  @Test
  fun `a valid transaction request parses to typed values`() {
    val parsed = SignInputParser.parse(
      request(signer = mapOf("kind" to "imported", "slot" to 3.0)),
      listOf(verdict()),
      context(
        requester = mapOf("kind" to "dapp", "domain" to "app.uniswap.org"),
        cautions = listOf("sources_disagree"),
        assets = listOf(mapOf("token" to "0xabc", "symbol" to "USDC", "decimals" to 6, "listed" to true)),
        head = mapOf("baseFeePerGas" to "7", "gasLimit" to "30000000", "timestamp" to "1700000000"),
      ),
    )
    assertEquals(RequestKind.Transaction, parsed.kind)
    assertEquals(SignerRef.Imported(3u), parsed.signer)
    assertEquals(11155111uL, parsed.chainId)
    assertEquals(2, parsed.payload.size)
    assertEquals(100uL, parsed.verdicts.single().minBlock)
    assertEquals(RequesterData.Dapp("app.uniswap.org"), parsed.context.requester)
    assertEquals(HeadData("7", 30_000_000uL, 1_700_000_000uL), parsed.context.head)
  }

  @Test
  fun `a head without a block time is refused`() {
    val head = mapOf("baseFeePerGas" to "7", "gasLimit" to "30000000")
    assertEquals("head.timestamp", invalid(context = context(head = head)))
  }

  @Test
  fun `malformed fields are named and refused`() {
    assertEquals("kind", invalid(request = request(kind = "eth_sign")))
    assertEquals("chainId", invalid(request = request(chainId = "0x1")))
    assertEquals("chainId", invalid(request = request(chainId = 1)))
    assertEquals("payload", invalid(request = request(payload = "0XAB")))
    assertEquals("signer.index", invalid(request = request(signer = mapOf("kind" to "derived", "index" to 0x8000_0000L.toDouble()))))
    assertEquals("signer.index", invalid(request = request(signer = mapOf("kind" to "derived", "index" to -1))))
    assertEquals("signer.slot", invalid(request = request(signer = mapOf("kind" to "imported", "slot" to 8))))
    assertEquals("signer", invalid(request = request(signer = "derived")))
    assertEquals("verdict.envelope", invalid(verdicts = listOf(verdict(envelope = "not base64!"))))
    assertEquals("verdict.requestHash", invalid(verdicts = listOf(verdict(requestHash = "ab"))))
    assertEquals("verdict.minBlock", invalid(verdicts = listOf(verdict(minBlock = "-1"))))
    assertEquals("verdicts", invalid(verdicts = List(9) { verdict() }))
  }

  @Test
  fun `only cautions the app may raise are accepted`() {
    assertEquals("clientCautions", invalid(context = context(cautions = listOf("unlimited_approval"))))
    assertEquals("clientCautions", invalid(context = context(cautions = listOf(1))))
    assertEquals("clientCautions", invalid(context = context(cautions = "sources_disagree")))
  }

  @Test
  fun `an unverified dapp domain becomes the app-raised caution once`() {
    fun cautionsFor(verified: Boolean?, cautions: List<String> = emptyList()): List<String> {
      val requester = mutableMapOf<String, Any?>("kind" to "dapp", "domain" to "app.uniswap.org")
      if (verified != null) requester["verified"] = verified
      return SignInputParser.parse(request(), listOf(verdict()), context(requester = requester, cautions = cautions)).context.clientCautions
    }
    assertEquals(listOf("dapp_domain_unconfirmed"), cautionsFor(false))
    assertEquals(listOf("dapp_domain_unconfirmed"), cautionsFor(false, listOf("dapp_domain_unconfirmed")))
    assertEquals(emptyList<String>(), cautionsFor(true))
    assertEquals(listOf("dapp_domain_unconfirmed"), cautionsFor(null))
  }

  @Test
  fun `requester and assets are bounded`() {
    assertEquals("requester.domain", invalid(context = context(requester = mapOf("kind" to "dapp", "domain" to ""))))
    assertEquals("requester.domain", invalid(context = context(requester = mapOf("kind" to "dapp", "domain" to "a".repeat(254)))))
    assertEquals("requester", invalid(context = context(requester = mapOf("kind" to "wallet2"))))
    assertEquals("assets", invalid(context = context(assets = List(65) { mapOf("token" to "t") })))
    assertEquals(
      "assets.decimals",
      invalid(context = context(assets = listOf(mapOf("token" to "t", "symbol" to "S", "decimals" to 37, "listed" to true)))),
    )
  }

  private val holder = "0x" + "11".repeat(20)
  private val token = "0x" + "22".repeat(20)

  private fun parsedIntent(intent: Any?) = SignInputParser.parse(request(), emptyList(), context(intent = intent)).context.intent

  @Test
  fun `typed data is a request kind of its own`() {
    val parsed = SignInputParser.parse(request(kind = "typed_data", payload = "7b7d"), emptyList(), context())
    assertEquals(RequestKind.TypedData, parsed.kind)
  }

  @Test
  fun `a request without an intent carries none`() {
    assertEquals(null, parsedIntent(null))
  }

  @Test
  fun `every intent kind parses to its typed form`() {
    assertEquals(
      IntentData.Send(IntentAsset.Erc20(token), holder, "500000"),
      parsedIntent(mapOf("kind" to "send", "asset" to mapOf("kind" to "erc20", "token" to token), "recipient" to holder, "amount" to "500000")),
    )
    assertEquals(
      IntentData.Swap(IntentAsset.Erc20(token), "100", IntentAsset.Native, "7"),
      parsedIntent(
        mapOf(
          "kind" to "swap", "sell" to mapOf("kind" to "erc20", "token" to token), "sellAmount" to "100",
          "buy" to mapOf("kind" to "native"), "buyMin" to "7",
        ),
      ),
    )
    assertEquals(
      IntentData.Approve(IntentAsset.Nft(NftStandard.Erc721, token, "9"), null),
      parsedIntent(
        mapOf("kind" to "approve", "asset" to mapOf("kind" to "erc721", "token" to token, "tokenId" to "9"), "amount" to null),
      ),
    )
    assertEquals(IntentData.SignIn, parsedIntent(mapOf("kind" to "sign_in")))
    assertEquals(IntentData.NotSure, parsedIntent(mapOf("kind" to "not_sure")))
  }

  @Test
  fun `a malformed intent is refused before the core sees it`() {
    val bad = listOf(
      "text",
      mapOf("kind" to "claim"),
      mapOf("kind" to "send", "asset" to mapOf("kind" to "native"), "recipient" to "alice.eth", "amount" to "1"),
      mapOf("kind" to "send", "asset" to mapOf("kind" to "native"), "recipient" to holder, "amount" to "1.5"),
      mapOf("kind" to "send", "asset" to mapOf("kind" to "native"), "recipient" to holder, "amount" to "9".repeat(79)),
      mapOf("kind" to "send", "asset" to mapOf("kind" to "gold"), "recipient" to holder, "amount" to "1"),
      mapOf("kind" to "swap", "sell" to mapOf("kind" to "native"), "sellAmount" to "1", "buy" to mapOf("kind" to "native"), "buyMin" to "-1"),
    )
    bad.forEach { assertThrows(InvalidSignInput::class.java) { parsedIntent(it) } }
  }
}
