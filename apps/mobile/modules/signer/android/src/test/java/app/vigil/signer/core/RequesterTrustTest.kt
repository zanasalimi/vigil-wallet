package app.vigil.signer.core

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * A dapp's domain counts as confirmed only when JavaScript says Verify confirmed it. A requester
 * that carries no answer at all was never confirmed, so it gets the same caution as a "no".
 */
class RequesterTrustTest {
  private val request = mapOf(
    "kind" to "transaction",
    "signer" to mapOf("kind" to "derived", "index" to 0),
    "chainId" to "11155111",
    "payload" to "02c0",
  )

  private fun cautionsFor(requester: Map<String, Any?>): List<String> =
    SignInputParser.parse(
      request,
      emptyList(),
      mapOf(
        "requester" to requester,
        "clientCautions" to emptyList<String>(),
        "assets" to emptyList<Any>(),
        "head" to null,
        "l1FeeEstimate" to null,
        "intent" to null,
      ),
    ).context.clientCautions

  @Test
  fun `a dapp requester without a verified answer is unconfirmed`() {
    assertEquals(listOf("dapp_domain_unconfirmed"), cautionsFor(mapOf("kind" to "dapp", "domain" to "app.uniswap.org")))
  }

  @Test
  fun `a verified answer that is not a boolean is unconfirmed`() {
    assertEquals(
      listOf("dapp_domain_unconfirmed"),
      cautionsFor(mapOf("kind" to "dapp", "domain" to "app.uniswap.org", "verified" to "false")),
    )
  }
}
