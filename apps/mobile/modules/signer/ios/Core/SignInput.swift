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
}

struct ContextData {
  let requester: RequesterData
  let clientCautions: [String]
  let assets: [AssetData]
  let head: HeadData?
  let l1FeeEstimate: String?
}
