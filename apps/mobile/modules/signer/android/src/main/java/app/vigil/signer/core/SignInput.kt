package app.vigil.signer.core

/** What JavaScript hands over for one signature, validated and typed. */
data class SignInput(
  val kind: RequestKind,
  val signer: SignerRef,
  val chainId: ULong,
  val payload: ByteArray,
  val verdicts: List<VerdictData>,
  val context: ContextData,
  /** Set exactly for the vault kinds, which carry fields instead of a payload. */
  val vault: VaultRequest? = null,
  /** Filled by native code from the sealed store. It is never read from what JavaScript sent. */
  val vaults: List<VaultPin> = emptyList(),
)

enum class RequestKind { Transaction, PersonalMessage, TypedData, SafeTx, VaultCreate, ReplaceGuardian }

enum class SafeOperationData { Call, DelegateCall }

data class VaultConfigData(
  val safe: String,
  val delay: String,
  val canceller: String,
  val owner: String,
  val guardian: String,
  val cooldownSecs: UInt,
  val expirationSecs: UInt,
)

/**
 * The three vault requests. Gas, refund and gas token fields do not exist. The admin ticket
 * is never an input: the native side asks the core for one when it builds a guardian
 * replacement, so a request from JavaScript cannot name one.
 */
sealed interface VaultRequest {
  class Safe(
    val safe: String,
    val to: String,
    val value: String,
    val data: ByteArray,
    val operation: SafeOperationData,
    val nonce: String,
  ) : VaultRequest

  class Create(
    val owner: String,
    val guardian: String,
    val cooldownSecs: UInt,
    val salt: ByteArray,
    val nonce: ULong,
    val maxFeePerGas: String,
    val maxPriorityFeePerGas: String,
  ) : VaultRequest

  class ReplaceGuardian(
    val config: VaultConfigData,
    val owners: List<String>,
    val modules: List<String>,
    val newGuardian: String,
    val safeNonce: String,
    /** Set on the guardian: the owner's transaction, which is signed only if the core builds exactly it. */
    val proposed: Safe? = null,
    /** Set on the owner once the book has been read: what the core builds the replacement from. */
    val own: OwnReplacement? = null,
  ) : VaultRequest

  /**
   * What the owner's app may say about a replacement: which vault, which of its own pairings holds the new
   * guardian, and the fresh list reads. The vault's terms and the guardian come from the book, not from here.
   */
  class ReplaceOwn(
    val safe: String,
    val successor: ByteArray,
    val owners: List<String>,
    val modules: List<String>,
    val safeNonce: String,
  ) : VaultRequest
}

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
  /** Permit2's answers to the reads the core listed for a permit; the core judges them. */
  val permit2Reads: List<Permit2ReadData> = emptyList(),
)

class Permit2ReadData(val token: String, val spender: String, val result: ByteArray)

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

  /** The chip the core derived from the request's own bytes. Only the core produces it. */
  data object Derived : IntentData

  /** A chip of a different kind than the request. Only the core produces it. */
  data class Decoy(val pretext: Pretext) : IntentData
}

enum class Pretext { Claim, SignIn, Send, Swap }

/** The stored book and the pairing with the new guardian, which the core builds an owner's replacement from. */
class OwnReplacement(val book: ByteArray, val successor: PairingRecord)
