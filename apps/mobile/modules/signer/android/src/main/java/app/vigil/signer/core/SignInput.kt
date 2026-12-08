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

data class HeadData(val baseFeePerGas: String, val gasLimit: ULong)

data class ContextData(
  val requester: RequesterData,
  val clientCautions: List<String>,
  val assets: List<AssetData>,
  val head: HeadData?,
  val l1FeeEstimate: String?,
)
