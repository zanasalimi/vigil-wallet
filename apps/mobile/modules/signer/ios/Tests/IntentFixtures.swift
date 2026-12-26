import Foundation

@testable import VigilSigner

enum IntentFixtures {
  static let derived = IntentChip(id: "derived", label: "Let Uniswap use 100 USDC", kind: .derived)
  static let airdrop = IntentChip(id: "airdrop", label: "Claim an airdrop", kind: .decoy)
  static let signIn = IntentChip(id: "sign_in", label: "Sign in or verify wallet", kind: .decoy)
  static let notSure = IntentChip(id: "not_sure", label: "Not sure", kind: .notSure)

  static let options = IntentOptions(
    chips: [airdrop, derived, signIn, notSure], does: "It lets Uniswap spend up to 100 USDC.", row: "Up to 100 USDC")

  static func result(
    status: IntentComparison? = nil, outcome: OutcomeKind = .safe, holdRequired: Bool = false, blocked: Bool = false
  ) -> ChoiceResult {
    let sheet = SheetModel(
      kind: .transaction, requester: "app.example.org", from: "0x" + String(repeating: "33", count: 20), chainId: 8453,
      chainName: "Base", lines: [], reasons: [], simulation: .none, transaction: nil, message: nil, verdictExpiresAt: nil)
    return ChoiceResult(
      intent: .derived, status: status, holdRequired: holdRequired, blocked: blocked,
      prepared: Prepared(sheet: sheet, outcome: outcome, digest: Data(), confirmDigest: Data()))
  }
}
