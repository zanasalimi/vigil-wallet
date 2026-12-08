package app.vigil.signer.core

/** What JavaScript hands over for one signature, validated and typed. */
data class SignInput(
  val kind: RequestKind,
  val signer: SignerRef,
  val chainId: ULong,
  val payload: ByteArray,
  val verdicts: List<VerdictData>,
  val context: ContextData,
)

enum class RequestKind { Transaction, PersonalMessage, TypedData }

sealed interface SignerRef {
  data class Derived(val index: UInt) : SignerRef

  data class Imported(val slot: UByte) : SignerRef
}

class VerdictData(val envelope: ByteArray, val requestHash: ByteArray, val minBlock: ULong)

sealed interface RequesterData {
  data object Wallet : RequesterData

  data class Dapp(val domain: String) : RequesterData
}

data class AssetData(val token: String, val symbol: String, val decimals: UByte, val listed: Boolean)

data class HeadData(val baseFeePerGas: String, val gasLimit: ULong, val timestamp: ULong)

data class ContextData(
  val requester: RequesterData,
  val clientCautions: List<String>,
  val assets: List<AssetData>,
  val head: HeadData?,
  val l1FeeEstimate: String?,
  val intent: IntentData? = null,
)

/** An asset as the user's answer names it. Token ids are decimal digits. */
sealed interface IntentAsset {
  data object Native : IntentAsset

  data class Erc20(val token: String) : IntentAsset

  data class Nft(val standard: NftStandard, val token: String, val tokenId: String) : IntentAsset
}

enum class NftStandard { Erc721, Erc1155 }

/** What the user said they meant to do. Amounts are decimal base units, never floats. */
sealed interface IntentData {
  data class Send(val asset: IntentAsset, val recipient: String, val amount: String) : IntentData

  data class Swap(val sell: IntentAsset, val sellAmount: String, val buy: IntentAsset, val buyMin: String?) : IntentData

  data class Approve(val asset: IntentAsset, val amount: String?) : IntentData

  data object SignIn : IntentData

  data object NotSure : IntentData
}
