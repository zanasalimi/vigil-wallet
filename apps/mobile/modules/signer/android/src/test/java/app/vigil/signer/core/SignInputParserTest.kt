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
  ) = mapOf(
    "requester" to requester, "clientCautions" to cautions, "assets" to assets, "head" to head, "l1FeeEstimate" to null,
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
        head = mapOf("baseFeePerGas" to "7", "gasLimit" to "30000000"),
      ),
    )
    assertEquals(RequestKind.Transaction, parsed.kind)
    assertEquals(SignerRef.Imported(3u), parsed.signer)
    assertEquals(11155111uL, parsed.chainId)
    assertEquals(2, parsed.payload.size)
    assertEquals(100uL, parsed.verdicts.single().minBlock)
    assertEquals(RequesterData.Dapp("app.uniswap.org"), parsed.context.requester)
    assertEquals(HeadData("7", 30_000_000uL), parsed.context.head)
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
    assertEquals(emptyList<String>(), cautionsFor(null))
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
}
