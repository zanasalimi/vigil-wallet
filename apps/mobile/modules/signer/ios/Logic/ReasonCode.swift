import Foundation

/// Wire names of the reason codes the contract registry defines, as the sheet and JS see them.
enum ReasonCode {
  /// `EthSignUnsupported` becomes `eth_sign_unsupported`; digits stay attached to the word.
  static func wireName(_ variant: String) -> String {
    var out = ""
    for (position, char) in variant.enumerated() {
      if char.isUppercase && position > 0 { out.append("_") }
      out.append(contentsOf: char.lowercased())
    }
    return out
  }

  /// Reasons the app itself may add to a request, which are the only ones it may pass in.
  static let clientRaised: Set<String> = [
    "address_lookalike", "clipboard_mismatch", "control_characters", "url_in_text", "idn_domain",
    "token_symbol_mismatch", "recipient_name_changed", "recipient_is_contract", "recipient_delegated",
    "sources_disagree", "replaces_pending", "dapp_domain_unconfirmed", "intent_changed",
    "implementation_changed", "spender_is_eoa",
  ]
}
