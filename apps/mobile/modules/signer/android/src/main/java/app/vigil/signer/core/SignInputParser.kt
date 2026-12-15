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
  private const val MAX_PERMIT2_READS = 64
  private const val MAX_PERMIT2_RESULT_BYTES = 256
  private const val MAX_DOMAIN = 253
  private const val DOMAIN_UNCONFIRMED = "dapp_domain_unconfirmed"
  private const val MAX_DERIVED_INDEX = 0x7fff_ffff
  private const val MAX_IMPORTED_SLOT = 7
  private const val MAX_DECIMALS = 36
  private const val REQUEST_HASH_BYTES = 32
  private const val ADDRESS_LENGTH = 42
  private const val MAX_AMOUNT_DIGITS = 78
  private const val MAX_SAFE_DATA = 8_192
  private const val MAX_ADDRESS_LIST = 16
  private const val SALT_BYTES = 32
  private const val PAIRING_ID_BYTES = 32

  fun parse(request: Map<String, Any?>, verdicts: List<Map<String, Any?>>, context: Map<String, Any?>): SignInput {
    val kind = when (request["kind"]) {
      "transaction" -> RequestKind.Transaction
      "personal_message" -> RequestKind.PersonalMessage
      "typed_data" -> RequestKind.TypedData
      "safe_tx" -> RequestKind.SafeTx
      "vault_create" -> RequestKind.VaultCreate
      "replace_guardian" -> RequestKind.ReplaceGuardian
      else -> throw InvalidSignInput("kind")
    }
    if (verdicts.size > MAX_VERDICTS) throw InvalidSignInput("verdicts")
    val vault = vaultRequest(kind, request)
    return SignInput(
      kind = kind,
      signer = signer(request["signer"]),
      chainId = u64(request["chainId"], "chainId"),
      payload = if (vault == null) hex(request["payload"], "payload") else ByteArray(0),
      verdicts = verdicts.map(::verdict),
      context = parseContext(context),
      vault = vault,
    )
  }

  private fun vaultRequest(kind: RequestKind, request: Map<String, Any?>): VaultRequest? =
    when (kind) {
      RequestKind.SafeTx -> parseSafe(request["safeTx"])
      RequestKind.VaultCreate -> {
        val map = request["vaultCreate"].asMap() ?: throw InvalidSignInput("vaultCreate")
        val salt = hex(map["salt"], "vaultCreate.salt")
        if (salt.size != SALT_BYTES) throw InvalidSignInput("vaultCreate.salt")
        VaultRequest.Create(
          owner = address(map["owner"], "vaultCreate.owner"),
          guardian = address(map["guardian"], "vaultCreate.guardian"),
          cooldownSecs = integer(map["cooldownSecs"], "vaultCreate.cooldownSecs", Int.MAX_VALUE).toUInt(),
          salt = salt,
          nonce = u64(map["nonce"], "vaultCreate.nonce"),
          maxFeePerGas = amount(map["maxFeePerGas"], "vaultCreate.maxFeePerGas"),
          maxPriorityFeePerGas = amount(map["maxPriorityFeePerGas"], "vaultCreate.maxPriorityFeePerGas"),
        )
      }
      RequestKind.ReplaceGuardian -> parseReplace(request["replaceGuardian"])
      else -> null
    }

  fun parseReplace(value: Any?): VaultRequest {
    val map = value.asMap() ?: throw InvalidSignInput("replaceGuardian")
    if (map.containsKey("successor")) {
      val id = hex(map["successor"], "replaceGuardian.successor")
      if (id.size != PAIRING_ID_BYTES) throw InvalidSignInput("replaceGuardian.successor")
      return VaultRequest.ReplaceOwn(
        safe = address(map["safe"], "replaceGuardian.safe"),
        successor = id,
        owners = addresses(map["owners"], "replaceGuardian.owners"),
        modules = addresses(map["modules"], "replaceGuardian.modules"),
        safeNonce = amount(map["safeNonce"], "replaceGuardian.safeNonce"),
      )
    }
    return VaultRequest.ReplaceGuardian(
      config = vaultConfig(map["config"]),
      owners = addresses(map["owners"], "replaceGuardian.owners"),
      modules = addresses(map["modules"], "replaceGuardian.modules"),
      newGuardian = address(map["newGuardian"], "replaceGuardian.newGuardian"),
      safeNonce = amount(map["safeNonce"], "replaceGuardian.safeNonce"),
      proposed = map["proposed"]?.let(::parseSafe),
    )
  }

  /** The fee fields of a guardian transaction. Nonce and gas limit are decimal strings, fees decimal wei. */
  fun parseFee(value: Any?): FeeFields {
    val map = value.asMap() ?: throw InvalidSignInput("fee")
    return FeeFields(
      nonce = u64(map["nonce"], "fee.nonce"),
      maxFeePerGas = amount(map["maxFeePerGas"], "fee.maxFeePerGas"),
      maxPriorityFeePerGas = amount(map["maxPriorityFeePerGas"], "fee.maxPriorityFeePerGas"),
      gasLimit = u64(map["gasLimit"], "fee.gasLimit"),
    )
  }

  /** A vault the app found again from the seed. The core checks every field against the reads before it pins one. */
  fun parseRecovered(value: Any?): RecoveredVaultData {
    val map = value.asMap() ?: throw InvalidSignInput("recovered")
    val role = VaultRole.entries.firstOrNull { it.wire == map["role"] } ?: throw InvalidSignInput("recovered.role")
    return RecoveredVaultData(
      role = role,
      account = integer(map["account"], "recovered.account", MAX_DERIVED_INDEX).toUInt(),
      config = vaultConfig(map["config"]),
      chainId = u64(map["chainId"], "recovered.chainId"),
      foundAt = u64(map["foundAt"], "recovered.foundAt"),
    )
  }

  fun amountOf(value: Any?, field: String): String = amount(value, field)

  /** A Safe transaction's fields as JavaScript names them; also the shape the frames between the phones are built from. */
  fun parseSafe(value: Any?): VaultRequest.Safe {
    val map = value.asMap() ?: throw InvalidSignInput("safeTx")
    val data = hex(map["data"], "safeTx.data")
    if (data.size > MAX_SAFE_DATA) throw InvalidSignInput("safeTx.data")
    return VaultRequest.Safe(
      safe = address(map["safe"], "safeTx.safe"),
      to = address(map["to"], "safeTx.to"),
      value = amount(map["value"], "safeTx.value"),
      data = data,
      operation = when (map["operation"]) {
        "call" -> SafeOperationData.Call
        "delegate_call" -> SafeOperationData.DelegateCall
        else -> throw InvalidSignInput("safeTx.operation")
      },
      nonce = amount(map["nonce"], "safeTx.nonce"),
    )
  }

  private fun vaultConfig(value: Any?): VaultConfigData {
    val map = value.asMap() ?: throw InvalidSignInput("replaceGuardian.config")
    val field = { name: String -> "replaceGuardian.config.$name" }
    return VaultConfigData(
      safe = address(map["safe"], field("safe")),
      delay = address(map["delay"], field("delay")),
      canceller = address(map["canceller"], field("canceller")),
      owner = address(map["owner"], field("owner")),
      guardian = address(map["guardian"], field("guardian")),
      cooldownSecs = integer(map["cooldownSecs"], field("cooldownSecs"), Int.MAX_VALUE).toUInt(),
      expirationSecs = integer(map["expirationSecs"], field("expirationSecs"), Int.MAX_VALUE).toUInt(),
    )
  }

  private fun addresses(value: Any?, field: String): List<String> {
    val list = value as? List<*> ?: throw InvalidSignInput(field)
    if (list.isEmpty() || list.size > MAX_ADDRESS_LIST) throw InvalidSignInput(field)
    return list.map { address(it, field) }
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
    return ContextData(
      requester, cautions, assets, head, map["l1FeeEstimate"] as? String, intent(map["intent"]),
      permit2Reads(map["permit2Reads"]),
    )
  }

  // Absent means no answers, which the core treats as a permit it cannot check and blocks.
  private fun permit2Reads(value: Any?): List<Permit2ReadData> {
    if (value == null) return emptyList()
    val list = value as? List<*> ?: throw InvalidSignInput("permit2Reads")
    if (list.size > MAX_PERMIT2_READS) throw InvalidSignInput("permit2Reads")
    return list.map { item ->
      val read = item.asMap() ?: throw InvalidSignInput("permit2Reads")
      val result = hex(read["result"], "permit2Reads.result")
      if (result.size > MAX_PERMIT2_RESULT_BYTES) throw InvalidSignInput("permit2Reads.result")
      Permit2ReadData(address(read["token"], "permit2Reads.token"), address(read["spender"], "permit2Reads.spender"), result)
    }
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
