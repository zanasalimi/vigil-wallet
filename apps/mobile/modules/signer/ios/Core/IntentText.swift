import Foundation

/// The user's own answer, written back to them as a phrase. Amounts keep every digit.
enum IntentText {
  private static let nativeDecimals = 18

  /// "0x12ab…89ef": enough to recognise an address, never used where the whole one is needed.
  static func short(_ address: String) -> String {
    address.count <= 10 ? address : String(address.prefix(6)) + "…" + String(address.suffix(4))
  }

  static func describe(_ intent: IntentData, assets: [AssetData], nativeSymbol: String?) -> String {
    func listed(_ token: String) -> AssetData? {
      assets.first { $0.token.lowercased() == token.lowercased() }
    }
    func amount(_ asset: IntentAsset, _ raw: String) -> String {
      switch asset {
      case .native:
        return nativeSymbol.flatMap { Units.format(raw, decimals: nativeDecimals, symbol: $0) } ?? "\(raw) base units"
      case let .erc20(token):
        return listed(token).flatMap { Units.format(raw, decimals: Int($0.decimals), symbol: $0.symbol) }
          ?? "\(raw) units of \(short(token))"
      case let .nft(_, token, tokenId):
        return "NFT #\(tokenId) of \(short(token))"
      }
    }
    func name(_ asset: IntentAsset) -> String {
      switch asset {
      case .native: return nativeSymbol ?? "the native currency"
      case let .erc20(token): return listed(token)?.symbol ?? short(token)
      case let .nft(_, token, tokenId): return "NFT #\(tokenId) of \(short(token))"
      }
    }

    switch intent {
    case let .send(asset, recipient, raw):
      return "send \(amount(asset, raw)) to \(short(recipient))"
    case let .swap(sell, sellAmount, buy, buyMin):
      var text = "swap \(amount(sell, sellAmount)) for \(name(buy))"
      if let buyMin { text += ", at least \(amount(buy, buyMin))" }
      return text
    case let .approve(asset, raw):
      var text = "approve \(name(asset))"
      if let raw { text += " up to \(amount(asset, raw))" }
      return text
    case .signIn: return "sign in"
    case .notSure: return "you weren't sure what this does"
    // Chip answers are labelled by the core; native code never words them.
    case .derived, .decoy: return ""
    }
  }
}
