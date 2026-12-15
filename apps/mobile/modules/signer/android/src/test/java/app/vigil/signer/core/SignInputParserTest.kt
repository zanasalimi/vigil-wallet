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
  fun `permit two answers are carried as bytes and bounded`() {
    val token = "0x" + "11".repeat(20)
    val spender = "0x" + "22".repeat(20)
    val read = mapOf("token" to token, "spender" to spender, "result" to "00".repeat(96))
    val parsed = SignInputParser.parse(
      request(kind = "typed_data", payload = "7b7d"), emptyList(), context() + mapOf("permit2Reads" to listOf(read)),
    )
    val carried = parsed.context.permit2Reads.single()
    assertEquals(token, carried.token)
    assertEquals(96, carried.result.size)
    assertEquals(emptyList<Permit2ReadData>(), SignInputParser.parse(request(), emptyList(), context()).context.permit2Reads)
    assertEquals(
      "permit2Reads.result",
      invalid(context = context() + mapOf("permit2Reads" to listOf(read + mapOf("result" to "00".repeat(257))))),
    )
    assertEquals(
      "permit2Reads.token",
      invalid(context = context() + mapOf("permit2Reads" to listOf(read + mapOf("token" to "0x1")))),
    )
    assertEquals("permit2Reads", invalid(context = context() + mapOf("permit2Reads" to "x")))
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

  private val safe = "0x" + "33".repeat(20)

  private fun vaultRequest(kind: String, key: String, body: Any?) = mapOf(
    "kind" to kind, "signer" to mapOf("kind" to "derived", "index" to 0), "chainId" to "84532", key to body,
  )

  private fun safeTxBody(overrides: Map<String, Any?> = emptyMap()): Map<String, Any?> =
    mapOf(
      "safe" to safe, "to" to token, "value" to "0", "data" to "a9059cbb", "operation" to "call", "nonce" to "4",
    ) + overrides

  private fun parseVault(request: Map<String, Any?>) = SignInputParser.parse(request, emptyList(), context())

  private fun invalidVault(request: Map<String, Any?>): String =
    assertThrows(InvalidSignInput::class.java) { parseVault(request) }.field

  @Test
  fun `a safe transaction carries its fields and no payload`() {
    val parsed = parseVault(vaultRequest("safe_tx", "safeTx", safeTxBody()))
    assertEquals(RequestKind.SafeTx, parsed.kind)
    assertEquals(0, parsed.payload.size)
    val tx = parsed.vault as VaultRequest.Safe
    assertEquals(safe, tx.safe)
    assertEquals(SafeOperationData.Call, tx.operation)
    assertEquals("4", tx.nonce)
    assertEquals(4, tx.data.size)
  }

  @Test
  fun `a safe transaction cannot smuggle refund fields or a ticket`() {
    val parsed = parseVault(
      vaultRequest("safe_tx", "safeTx", safeTxBody(mapOf("ticket" to "x", "gasPrice" to "1", "refundReceiver" to holder))),
    )
    val tx = parsed.vault as VaultRequest.Safe
    assertEquals("0", tx.value)
  }

  @Test
  fun `malformed safe transactions are named and refused`() {
    assertEquals("safeTx", invalidVault(vaultRequest("safe_tx", "safeTx", "x")))
    assertEquals("safeTx.operation", invalidVault(vaultRequest("safe_tx", "safeTx", safeTxBody(mapOf("operation" to "call2")))))
    assertEquals("safeTx.value", invalidVault(vaultRequest("safe_tx", "safeTx", safeTxBody(mapOf("value" to "1.5")))))
    assertEquals("safeTx.nonce", invalidVault(vaultRequest("safe_tx", "safeTx", safeTxBody(mapOf("nonce" to "-1")))))
    assertEquals("safeTx.to", invalidVault(vaultRequest("safe_tx", "safeTx", safeTxBody(mapOf("to" to "vault.eth")))))
    assertEquals("safeTx.data", invalidVault(vaultRequest("safe_tx", "safeTx", safeTxBody(mapOf("data" to "0x12")))))
    assertEquals("safeTx.data", invalidVault(vaultRequest("safe_tx", "safeTx", safeTxBody(mapOf("data" to "ab".repeat(8_193))))))
  }

  private fun createBody(overrides: Map<String, Any?> = emptyMap()): Map<String, Any?> =
    mapOf(
      "owner" to holder, "guardian" to token, "cooldownSecs" to 172_800, "salt" to "cd".repeat(32), "nonce" to "7",
      "maxFeePerGas" to "2000000000", "maxPriorityFeePerGas" to "1000000",
    ) + overrides

  @Test
  fun `a vault creation parses to typed parameters`() {
    val parsed = parseVault(vaultRequest("vault_create", "vaultCreate", createBody()))
    assertEquals(RequestKind.VaultCreate, parsed.kind)
    val create = parsed.vault as VaultRequest.Create
    assertEquals(172_800u, create.cooldownSecs)
    assertEquals(32, create.salt.size)
    assertEquals(7uL, create.nonce)
    assertEquals("2000000000", create.maxFeePerGas)
  }

  @Test
  fun `a vault creation with a short salt or a float fee is refused`() {
    assertEquals("vaultCreate.salt", invalidVault(vaultRequest("vault_create", "vaultCreate", createBody(mapOf("salt" to "cd".repeat(31))))))
    assertEquals("vaultCreate.maxFeePerGas", invalidVault(vaultRequest("vault_create", "vaultCreate", createBody(mapOf("maxFeePerGas" to "1e9")))))
    assertEquals("vaultCreate.nonce", invalidVault(vaultRequest("vault_create", "vaultCreate", createBody(mapOf("nonce" to "x")))))
    assertEquals("vaultCreate.guardian", invalidVault(vaultRequest("vault_create", "vaultCreate", createBody(mapOf("guardian" to "0x12")))))
    assertEquals("vaultCreate", invalidVault(vaultRequest("vault_create", "vaultCreate", null)))
  }

  private fun configBody(): Map<String, Any?> =
    mapOf(
      "safe" to safe, "delay" to token, "canceller" to holder, "owner" to holder, "guardian" to token,
      "cooldownSecs" to 86_400, "expirationSecs" to 604_800,
    )

  private fun replaceBody(overrides: Map<String, Any?> = emptyMap()): Map<String, Any?> =
    mapOf(
      "config" to configBody(), "owners" to listOf(holder, token), "modules" to listOf(token, holder),
      "newGuardian" to safe, "safeNonce" to "9",
    ) + overrides

  @Test
  fun `a guardian replacement carries fresh reads and never a ticket`() {
    val parsed = parseVault(vaultRequest("replace_guardian", "replaceGuardian", replaceBody()))
    assertEquals(RequestKind.ReplaceGuardian, parsed.kind)
    val replace = parsed.vault as VaultRequest.ReplaceGuardian
    assertEquals(listOf(holder, token), replace.owners)
    assertEquals(604_800u, replace.config.expirationSecs)
    assertEquals("9", replace.safeNonce)
  }

  private fun ownBody(overrides: Map<String, Any?> = emptyMap()): Map<String, Any?> =
    mapOf(
      "safe" to safe, "successor" to "ab".repeat(32), "owners" to listOf(holder, token),
      "modules" to listOf(token, holder), "safeNonce" to "9",
    ) + overrides

  @Test
  fun `an owner replacement names the vault and the pairing and brings no config or guardian`() {
    val parsed = parseVault(vaultRequest("replace_guardian", "replaceGuardian", ownBody()))
    assertEquals(RequestKind.ReplaceGuardian, parsed.kind)
    val own = parsed.vault as VaultRequest.ReplaceOwn
    assertEquals(safe, own.safe)
    assertEquals(32, own.successor.size)
    assertEquals(listOf(token, holder), own.modules)
    assertEquals("9", own.safeNonce)
  }

  @Test
  fun `an owner replacement with a bad pairing id or list is refused`() {
    assertEquals("replaceGuardian.successor", invalidVault(vaultRequest("replace_guardian", "replaceGuardian", ownBody(mapOf("successor" to "abcd")))))
    assertEquals("replaceGuardian.safe", invalidVault(vaultRequest("replace_guardian", "replaceGuardian", ownBody(mapOf("safe" to "x")))))
    assertEquals("replaceGuardian.owners", invalidVault(vaultRequest("replace_guardian", "replaceGuardian", ownBody(mapOf("owners" to emptyList<String>())))))
    assertEquals("replaceGuardian.safeNonce", invalidVault(vaultRequest("replace_guardian", "replaceGuardian", ownBody(mapOf("safeNonce" to "1.0")))))
  }

  private fun safeBody(overrides: Map<String, Any?> = emptyMap()): Map<String, Any?> =
    mapOf(
      "safe" to safe, "to" to token, "value" to "0", "data" to "abcd01", "operation" to "delegate_call", "nonce" to "9",
    ) + overrides

  @Test
  fun `a guardian replacement may carry the owner's transaction to be matched`() {
    val parsed = parseVault(vaultRequest("replace_guardian", "replaceGuardian", replaceBody(mapOf("proposed" to safeBody()))))
    val proposed = (parsed.vault as VaultRequest.ReplaceGuardian).proposed
    assertEquals("9", proposed?.nonce)
    assertEquals(SafeOperationData.DelegateCall, proposed?.operation)
    assertEquals(3, proposed?.data?.size)
  }

  @Test
  fun `an owner's replacement has no proposed transaction`() {
    val parsed = parseVault(vaultRequest("replace_guardian", "replaceGuardian", replaceBody()))
    assertEquals(null, (parsed.vault as VaultRequest.ReplaceGuardian).proposed)
  }

  @Test
  fun `a malformed proposed transaction is refused`() {
    assertEquals("safeTx.safe", invalidVault(vaultRequest("replace_guardian", "replaceGuardian", replaceBody(mapOf("proposed" to safeBody(mapOf("safe" to "x")))))))
    assertEquals("safeTx.operation", invalidVault(vaultRequest("replace_guardian", "replaceGuardian", replaceBody(mapOf("proposed" to safeBody(mapOf("operation" to "x")))))))
    assertEquals("safeTx", invalidVault(vaultRequest("replace_guardian", "replaceGuardian", replaceBody(mapOf("proposed" to "x")))))
  }

  @Test
  fun `a malformed guardian replacement is refused`() {
    assertEquals("replaceGuardian.owners", invalidVault(vaultRequest("replace_guardian", "replaceGuardian", replaceBody(mapOf("owners" to emptyList<String>())))))
    assertEquals("replaceGuardian.modules", invalidVault(vaultRequest("replace_guardian", "replaceGuardian", replaceBody(mapOf("modules" to List(17) { token })))))
    assertEquals("replaceGuardian.newGuardian", invalidVault(vaultRequest("replace_guardian", "replaceGuardian", replaceBody(mapOf("newGuardian" to "x")))))
    assertEquals("replaceGuardian.config.safe", invalidVault(vaultRequest("replace_guardian", "replaceGuardian", replaceBody(mapOf("config" to configBody() + ("safe" to 1))))))
    assertEquals("replaceGuardian.safeNonce", invalidVault(vaultRequest("replace_guardian", "replaceGuardian", replaceBody(mapOf("safeNonce" to "1.0")))))
  }
}
