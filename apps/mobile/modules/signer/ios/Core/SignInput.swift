import Foundation

/// What JavaScript hands over for one signature, validated and typed.
struct SignInput {
  let kind: RequestKind
  /// The id of a signing wallet of the stored list. Native resolves it; an unlisted id is refused by the core.
  let wallet: UInt32
  let chainId: UInt64
  let payload: Data
  let verdicts: [VerdictData]
  var context: ContextData
  /// Set exactly for the vault kinds, which carry fields instead of a payload.
  var vault: VaultRequest?
  /// Filled by native code from the sealed store. It is never read from what JavaScript sent.
  var vaults: [VaultPin] = []
}

enum RequestKind { case transaction, personalMessage, typedData, safeTx, vaultCreate, replaceGuardian }

enum SafeOperationData { case call, delegateCall }

struct VaultConfigData: Equatable {
  let safe: String
  let delay: String
  let canceller: String
  let owner: String
  let guardian: String
  let cooldownSecs: UInt32
  let expirationSecs: UInt32
}

struct SafeTxData: Equatable {
  let safe: String
  let to: String
  let value: String
  let data: Data
  let operation: SafeOperationData
  let nonce: String
}

struct VaultCreateData: Equatable {
  let owner: String
  let guardian: String
  let cooldownSecs: UInt32
  let salt: Data
  let nonce: UInt64
  let maxFeePerGas: String
  let maxPriorityFeePerGas: String
}

struct ReplaceGuardianData: Equatable {
  let config: VaultConfigData
  let owners: [String]
  let modules: [String]
  let newGuardian: String
  let safeNonce: String
  /// Set on the guardian: the owner's transaction, which is signed only if the core builds exactly it.
  var proposed: SafeTxData? = nil
  /// Set on the owner once the book has been read: what the core builds the replacement from.
  var own: OwnReplacement? = nil
  /// Names one signing attempt. The core draws a new salt on every mint, so the native signer mints once per
  /// id; a value built again, even from equal fields, is a new attempt.
  let attempt = UUID()

  static func == (lhs: Self, rhs: Self) -> Bool {
    lhs.config == rhs.config && lhs.owners == rhs.owners && lhs.modules == rhs.modules
      && lhs.newGuardian == rhs.newGuardian && lhs.safeNonce == rhs.safeNonce && lhs.proposed == rhs.proposed
  }
}

/// What the owner's app may say about a replacement: which vault, which of its own pairings holds the new
/// guardian, and the fresh list reads. The vault's terms and the guardian come from the book, not from here.
struct ReplaceOwnData: Equatable {
  let safe: String
  let successor: Data
  let owners: [String]
  let modules: [String]
  let safeNonce: String
}

/// The stored book and the pairing with the new guardian, which the core builds an owner's replacement from.
struct OwnReplacement {
  let book: Data
  let successor: PairingRecord
}

/// The three vault requests. Gas, refund and gas token fields do not exist. The admin ticket is
/// never an input: the native side asks the core for one when it builds a guardian replacement,
/// so a request from JavaScript cannot name one.
enum VaultRequest: Equatable {
  case safe(SafeTxData)
  case create(VaultCreateData)
  case replaceGuardian(ReplaceGuardianData)
  case replaceOwn(ReplaceOwnData)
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
  /// Permit2's answers to the reads the core listed for a permit; the core judges them.
  var permit2Reads: [Permit2ReadData] = []
}

struct Permit2ReadData {
  let token: String
  let spender: String
  let result: Data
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
  /// The chip the core derived from the request's own bytes. Only the core produces it.
  case derived
  /// A chip of a different kind than the request. Only the core produces it.
  case decoy(Pretext)
  case signIn
  case notSure
}

enum Pretext: Equatable { case claim, signIn, send, validate }
