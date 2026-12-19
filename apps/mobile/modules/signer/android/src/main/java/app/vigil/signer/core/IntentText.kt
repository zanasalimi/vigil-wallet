package app.vigil.signer.core

import app.vigil.signer.logic.Units

/** The user's own answer, written back to them as a phrase. Amounts keep every digit. */
object IntentText {
  private const val NATIVE_DECIMALS = 18
  private const val SHORT_HEAD = 6
  private const val SHORT_TAIL = 4

  /** "0x12ab…89ef": enough to recognise an address, never used where the whole one is needed. */
  fun short(address: String): String =
    if (address.length <= SHORT_HEAD + SHORT_TAIL) address else address.take(SHORT_HEAD) + "…" + address.takeLast(SHORT_TAIL)

  fun describe(intent: IntentData, assets: List<AssetData>, nativeSymbol: String?): String {
    fun amount(asset: IntentAsset, raw: String): String =
      when (asset) {
        IntentAsset.Native -> nativeSymbol?.let { Units.format(raw, NATIVE_DECIMALS, it) } ?: "$raw base units"
        is IntentAsset.Erc20 -> assets.firstOrNull { it.token.equals(asset.token, ignoreCase = true) }
          ?.let { Units.format(raw, it.decimals.toInt(), it.symbol) } ?: "$raw units of ${short(asset.token)}"
        is IntentAsset.Nft -> "NFT #${asset.tokenId} of ${short(asset.token)}"
      }

    fun name(asset: IntentAsset): String =
      when (asset) {
        IntentAsset.Native -> nativeSymbol ?: "the native currency"
        is IntentAsset.Erc20 -> assets.firstOrNull { it.token.equals(asset.token, ignoreCase = true) }?.symbol ?: short(asset.token)
        is IntentAsset.Nft -> "NFT #${asset.tokenId} of ${short(asset.token)}"
      }

    return when (intent) {
      is IntentData.Send -> "send ${amount(intent.asset, intent.amount)} to ${short(intent.recipient)}"
      is IntentData.Swap -> buildString {
        append("swap ${amount(intent.sell, intent.sellAmount)} for ${name(intent.buy)}")
        intent.buyMin?.let { append(", at least ${amount(intent.buy, it)}") }
      }
      is IntentData.Approve -> buildString {
        append("approve ${name(intent.asset)}")
        intent.amount?.let { append(" up to ${amount(intent.asset, it)}") }
      }
      IntentData.SignIn -> "sign in"
      IntentData.NotSure -> "you weren't sure what this does"
      // Chip answers are labelled by the core; native code never words them.
      IntentData.Derived, is IntentData.Decoy -> ""
    }
  }
}
