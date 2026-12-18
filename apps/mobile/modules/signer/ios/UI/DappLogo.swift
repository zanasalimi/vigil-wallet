import SwiftUI

/// The sites whose logos ship inside the module. A site never supplies its own picture.
enum DappLogo: CaseIterable {
  case uniswap, aave, openSea, oneInch, curve

  var domain: String {
    switch self {
    case .uniswap: return "uniswap.org"
    case .aave: return "aave.com"
    case .openSea: return "opensea.io"
    case .oneInch: return "1inch.io"
    case .curve: return "curve.fi"
    }
  }

  fileprivate var resource: String {
    switch self {
    case .uniswap: return "dapp_uniswap"
    case .aave: return "dapp_aave"
    case .openSea: return "dapp_opensea"
    case .oneInch: return "dapp_oneinch"
    case .curve: return "dapp_curve"
    }
  }

  /// The logo for a domain Vigil has checked, or nil for any other. Only the checked address
  /// counts: a look-alike such as `uniswap.org.evil.com` or `notuniswap.org` matches nothing.
  static func forHost(_ host: String) -> DappLogo? {
    let lower = host.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    return allCases.first { lower == $0.domain || lower.hasSuffix(".\($0.domain)") }
  }

  var image: Image? {
    guard
      let bundleURL = Bundle(for: LogoBundleToken.self).url(forResource: "VigilSignerLogos", withExtension: "bundle"),
      let bundle = Bundle(url: bundleURL),
      let picture = UIImage(named: resource, in: bundle, compatibleWith: nil)
    else { return nil }
    return Image(uiImage: picture)
  }
}

private final class LogoBundleToken {}
