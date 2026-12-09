package app.vigil.signer.core

import app.vigil.signer.logic.Encoding
import app.vigil.signer.logic.ReasonCode

class InvalidSignInput(val field: String) : Exception("Invalid $field")

/**
 * The trust boundary for what JavaScript passes to `sign`. Anything malformed is refused
 * before it reaches the core, and only reason codes the app may raise are accepted.
 */
object SignInputParser {
  private const val MAX_ASSETS = 64
  private const val MAX_VERDICTS = 8
  private const val MAX_DOMAIN = 253
  private const val DOMAIN_UNCONFIRMED = "dapp_domain_unconfirmed"
  private const val MAX_DERIVED_INDEX = 0x7fff_ffff
  private const val MAX_IMPORTED_SLOT = 7
  private const val MAX_DECIMALS = 36
  private const val REQUEST_HASH_BYTES = 32
  private const val ADDRESS_LENGTH = 42
  private const val MAX_AMOUNT_DIGITS = 78

  fun parse(request: Map<String, Any?>, verdicts: List<Map<String, Any?>>, context: Map<String, Any?>): SignInput {
    val kind = when (request["kind"]) {
      "transaction" -> RequestKind.Transaction
      "personal_message" -> RequestKind.PersonalMessage
      "typed_data" -> RequestKind.TypedData
      else -> throw InvalidSignInput("kind")
    }
    if (verdicts.size > MAX_VERDICTS) throw InvalidSignInput("verdicts")
    return SignInput(
      kind = kind,
      signer = signer(request["signer"]),
      chainId = u64(request["chainId"], "chainId"),
      payload = hex(request["payload"], "payload"),
      verdicts = verdicts.map(::verdict),
      context = parseContext(context),
    )
  }

  private fun u64(value: Any?, field: String): ULong =
    (value as? String)?.let(Encoding::u64) ?: throw InvalidSignInput(field)

  private fun hex(value: Any?, field: String): ByteArray =
    (value as? String)?.let(Encoding::hex) ?: throw InvalidSignInput(field)

  // The bridge delivers JavaScript numbers as Int or Double depending on their value.
  private fun integer(value: Any?, field: String, max: Int): Int {
    val number = when (value) {
      is Int -> value
      is Double -> if (value == Math.rint(value) && value in 0.0..max.toDouble()) value.toInt() else null
      else -> null
    }
    if (number == null || number < 0 || number > max) throw InvalidSignInput(field)
    return number
  }

  private fun signer(value: Any?): SignerRef {
    val map = value.asMap() ?: throw InvalidSignInput("signer")
    return when (map["kind"]) {
      // Derivation indices stay below 2^31 so none of them is hardened.
      "derived" -> SignerRef.Derived(integer(map["index"], "signer.index", MAX_DERIVED_INDEX).toUInt())
      "imported" -> SignerRef.Imported(integer(map["slot"], "signer.slot", MAX_IMPORTED_SLOT).toUByte())
      else -> throw InvalidSignInput("signer")
    }
  }

  private fun verdict(map: Map<String, Any?>): VerdictData {
    val envelope = (map["envelope"] as? String)?.let(Encoding::base64) ?: throw InvalidSignInput("verdict.envelope")
    val hash = hex(map["requestHash"], "verdict.requestHash")
    if (hash.size != REQUEST_HASH_BYTES) throw InvalidSignInput("verdict.requestHash")
    return VerdictData(envelope, hash, u64(map["minBlock"], "verdict.minBlock"))
  }

  private fun parseContext(map: Map<String, Any?>): ContextData {
    val requesterMap = map["requester"].asMap() ?: throw InvalidSignInput("requester")
    val requester = when (requesterMap["kind"]) {
      "wallet" -> RequesterData.Wallet
      "dapp" -> {
        val domain = requesterMap["domain"] as? String
        if (domain.isNullOrEmpty() || domain.length > MAX_DOMAIN) throw InvalidSignInput("requester.domain")
        RequesterData.Dapp(domain)
      }
      else -> throw InvalidSignInput("requester")
    }
    val raised = (map["clientCautions"] as? List<*>)?.map { it as? String ?: throw InvalidSignInput("clientCautions") }
      ?: throw InvalidSignInput("clientCautions")
    if (raised.any { it !in ReasonCode.clientRaised }) throw InvalidSignInput("clientCautions")
    // A dapp whose domain WalletConnect Verify did not confirm, or gave no answer for, is a caution the app raises itself.
    val unconfirmed = requesterMap["verified"] != true && requester is RequesterData.Dapp
    val cautions = if (unconfirmed && DOMAIN_UNCONFIRMED !in raised) raised + DOMAIN_UNCONFIRMED else raised
    val assetMaps = map["assets"] as? List<*> ?: throw InvalidSignInput("assets")
    if (assetMaps.size > MAX_ASSETS) throw InvalidSignInput("assets")
    val assets = assetMaps.map { item ->
      val asset = item.asMap() ?: throw InvalidSignInput("assets")
      AssetData(
        token = asset["token"] as? String ?: throw InvalidSignInput("assets.token"),
        symbol = asset["symbol"] as? String ?: throw InvalidSignInput("assets.symbol"),
        decimals = integer(asset["decimals"], "assets.decimals", MAX_DECIMALS).toUByte(),
        listed = asset["listed"] as? Boolean ?: throw InvalidSignInput("assets.listed"),
      )
    }
    val head = map["head"].asMap()?.let {
      HeadData(
        it["baseFeePerGas"] as? String ?: throw InvalidSignInput("head"),
        u64(it["gasLimit"], "head.gasLimit"),
        u64(it["timestamp"], "head.timestamp"),
      )
    }
    return ContextData(requester, cautions, assets, head, map["l1FeeEstimate"] as? String, intent(map["intent"]))
  }

  private fun intent(value: Any?): IntentData? {
    if (value == null) return null
    val map = value.asMap() ?: throw InvalidSignInput("intent")
    return when (map["kind"]) {
      "send" -> IntentData.Send(
        asset(map["asset"], "intent.asset"),
        address(map["recipient"], "intent.recipient"),
        amount(map["amount"], "intent.amount"),
      )
      "swap" -> IntentData.Swap(
        asset(map["sell"], "intent.sell"),
        amount(map["sellAmount"], "intent.sellAmount"),
        asset(map["buy"], "intent.buy"),
        map["buyMin"]?.let { amount(it, "intent.buyMin") },
      )
      "approve" -> IntentData.Approve(asset(map["asset"], "intent.asset"), map["amount"]?.let { amount(it, "intent.amount") })
      "sign_in" -> IntentData.SignIn
      "not_sure" -> IntentData.NotSure
      else -> throw InvalidSignInput("intent")
    }
  }

  private fun asset(value: Any?, field: String): IntentAsset {
    val map = value.asMap() ?: throw InvalidSignInput(field)
    return when (map["kind"]) {
      "native" -> IntentAsset.Native
      "erc20" -> IntentAsset.Erc20(address(map["token"], field))
      "erc721" -> IntentAsset.Nft(NftStandard.Erc721, address(map["token"], field), amount(map["tokenId"], field))
      "erc1155" -> IntentAsset.Nft(NftStandard.Erc1155, address(map["token"], field), amount(map["tokenId"], field))
      else -> throw InvalidSignInput(field)
    }
  }

  // The core parses and checksums the address; this only keeps obviously wrong values from crossing.
  private fun address(value: Any?, field: String): String =
    (value as? String)?.takeIf { it.length == ADDRESS_LENGTH && it.startsWith("0x") } ?: throw InvalidSignInput(field)

  private fun amount(value: Any?, field: String): String =
    (value as? String)?.takeIf { it.length in 1..MAX_AMOUNT_DIGITS && it.all { c -> c in '0'..'9' } }
      ?: throw InvalidSignInput(field)

  @Suppress("UNCHECKED_CAST")
  private fun Any?.asMap(): Map<String, Any?>? = (this as? Map<*, *>)?.takeIf { m -> m.keys.all { it is String } } as Map<String, Any?>?
}
