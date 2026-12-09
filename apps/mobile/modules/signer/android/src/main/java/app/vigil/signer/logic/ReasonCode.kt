package app.vigil.signer.logic

/** Wire names of the reason codes the contract registry defines, as the sheet and JS see them. */
object ReasonCode {
  /** `EthSignUnsupported` becomes `eth_sign_unsupported`; digits stay attached to the word. */
  fun wireName(variant: String): String =
    buildString {
      variant.forEachIndexed { position, char ->
        if (char.isUpperCase() && position > 0) append('_')
        append(char.lowercaseChar())
      }
    }

  /** Reasons the app itself may add to a request, which are the only ones it may pass in. */
  val clientRaised = setOf(
    "address_lookalike", "clipboard_mismatch", "control_characters", "url_in_text", "idn_domain",
    "token_symbol_mismatch", "recipient_name_changed", "recipient_is_contract", "recipient_delegated",
    "sources_disagree", "replaces_pending", "dapp_domain_unconfirmed", "intent_changed",
    "implementation_changed", "spender_is_eoa",
  )
}
