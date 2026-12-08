import Foundation

/// What JavaScript hands over for one signature, validated and typed.
struct SignInput {
  let kind: RequestKind
  let signer: SignerRef
  let chainId: UInt64
  let payload: Data
  let verdicts: [VerdictData]
  let context: ContextData
}

enum RequestKind { case transaction, personalMessage, typedData }

enum SignerRef: Equatable {
  case derived(index: UInt32)
  case imported(slot: UInt8)
}

struct VerdictData {
  let envelope: Data
  let requestHash: Data
  let minBlock: UInt64
}

enum RequesterData: Equatable {
  case wallet
  case dapp(domain: String)
}

struct AssetData: Equatable {
  let token: String
  let symbol: String
  let decimals: UInt8
  let listed: Bool
}

struct HeadData: Equatable {
  let baseFeePerGas: String
  let gasLimit: UInt64
  let timestamp: UInt64
}

struct ContextData {
  let requester: RequesterData
  let clientCautions: [String]
  let assets: [AssetData]
  let head: HeadData?
  let l1FeeEstimate: String?
  var intent: IntentData?
}

/// An asset as the user's answer names it. Token ids are decimal digits.
enum IntentAsset: Equatable {
  case native
  case erc20(token: String)
  case nft(standard: NftStandard, token: String, tokenId: String)
}

enum NftStandard { case erc721, erc1155 }

/// What the user said they meant to do. Amounts are decimal base units, never floats.
enum IntentData: Equatable {
  case send(asset: IntentAsset, recipient: String, amount: String)
  case swap(sell: IntentAsset, sellAmount: String, buy: IntentAsset, buyMin: String?)
  case approve(asset: IntentAsset, amount: String?)
  case signIn
  case notSure
}
