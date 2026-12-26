package app.vigil.signer.core

import app.vigil.signer.logic.OutcomeKind

internal val derivedChip = IntentChip("derived", "Let Uniswap use 100 USDC", ChipKind.Derived)
internal val airdropChip = IntentChip("airdrop", "Claim an airdrop", ChipKind.Decoy)
internal val signInChip = IntentChip("sign_in", "Sign in or verify wallet", ChipKind.Decoy)
internal val notSureChip = IntentChip("not_sure", "Not sure", ChipKind.NotSure)

internal val approvalOptions = IntentOptions(
  chips = listOf(airdropChip, derivedChip, signInChip, notSureChip),
  does = "It lets Uniswap spend up to 100 USDC.",
  row = "Up to 100 USDC",
)

internal fun choiceResult(
  blocked: Boolean = false,
  status: IntentComparison? = null,
  outcome: OutcomeKind = OutcomeKind.Safe,
  holdRequired: Boolean = outcome == OutcomeKind.Caution,
) = ChoiceResult(
  intent = IntentData.Derived,
  status = status,
  holdRequired = holdRequired,
  blocked = blocked,
  prepared = Prepared(
    SheetModel(
      kind = RequestKind.Transaction,
      requester = "app.example.org",
      from = "0x3333333333333333333333333333333333333333",
      chainId = 8453UL,
      chainName = "Base",
      lines = emptyList(),
      reasons = emptyList(),
      simulation = SimulationView.None,
      transaction = null,
      message = null,
      verdictExpiresAt = null,
    ),
    outcome,
    ByteArray(32),
    ByteArray(32),
  ),
)
