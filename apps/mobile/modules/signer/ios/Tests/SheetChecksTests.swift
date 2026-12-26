import XCTest

@testable import VigilSigner

final class SheetChecksTests: XCTestCase {
  private let transaction = TransactionView(
    to: "0x" + String(repeating: "11", count: 20), value: SheetAmount(text: "0.05 ETH", readable: true), transfer: nil,
    nonce: 41, gasLimit: 21_000, feeCap: SheetAmount(text: "0.0000052 ETH", readable: true), l1FeeEstimate: nil,
    dataHex: "")

  private func model(
    kind: RequestKind = .transaction, requester: String? = "app.example.org",
    simulation: SimulationView = .success(deltas: [], approvals: []), hasTransaction: Bool = true,
    lines: [SheetLine] = [], intent: String? = nil, intentResult: IntentComparison? = nil
  ) -> SheetModel {
    var sheet = SheetModel(
      kind: kind, requester: requester, from: "0x" + String(repeating: "33", count: 20), chainId: 8453, chainName: "Base",
      lines: lines, reasons: [], simulation: simulation, transaction: hasTransaction ? transaction : nil, message: nil,
      verdictExpiresAt: nil)
    sheet.intent = intent
    sheet.intentResult = intentResult
    return sheet
  }

  private func checks(_ sheet: SheetModel, _ outcome: OutcomeKind) -> [SheetCheck] {
    SheetChecks.checks(sheet, outcome: outcome, deviceWarning: false)
  }

  private func marks(_ sheet: SheetModel, _ outcome: OutcomeKind) -> [CheckMark] {
    checks(sheet, outcome).map(\.mark)
  }

  func testACleanSafeTransactionPassesEveryCheck() {
    XCTAssertEqual(marks(model(), .safe), [.pass, .pass])
    XCTAssertEqual(checks(model(), .safe).last?.value, Copy.findingsNone)
  }

  func testACautionOutcomeNeverShowsOnlyPasses() {
    for outcome in [OutcomeKind.caution, .guarded, .blocked] {
      XCTAssertNotEqual(marks(model(), outcome).last, .pass, "\(outcome)")
    }
  }

  func testEveryPinnedWarningIsCountedInTheFindings() {
    let lines = [
      SheetLine(severity: .caution, code: "far_expiry", text: "Lasts a year"),
      SheetLine(severity: .caution, code: "first_contact", text: "First time on this contract"),
    ]
    let findings = checks(model(lines: lines), .caution).last
    XCTAssertEqual(findings?.mark, .warn)
    XCTAssertEqual(findings?.value, Copy.findingsSome(2))
  }

  func testARedLineOrABlockedOutcomeFailsTheFindings() {
    let red = model(lines: [SheetLine(severity: .red, code: "raw_eth_sign", text: "Looks like a hash")])
    XCTAssertEqual(marks(red, .caution).last, .fail)
    XCTAssertEqual(marks(model(), .blocked).last, .fail)
  }

  func testAModifiedPhoneIsOneMoreFindingEvenOnASafeOutcome() {
    let rows = SheetChecks.checks(model(), outcome: .safe, deviceWarning: true)
    XCTAssertEqual(rows.last?.mark, .warn)
    XCTAssertEqual(rows.last?.value, Copy.findingsSome(1))
  }

  func testTheSimulationLineSaysWhatTheServerFound() {
    XCTAssertEqual(marks(model(simulation: .reverted(reason: "out of gas")), .caution).first, .fail)
    XCTAssertEqual(marks(model(simulation: .failed), .caution).first, .warn)
    XCTAssertEqual(marks(model(simulation: .none), .caution).first, .warn)
  }

  func testAMessageHasNoSimulationLine() {
    let message = model(kind: .personalMessage, simulation: .none, hasTransaction: false)
    XCTAssertFalse(checks(message, .caution).contains { $0.title == Copy.checkSimulated })
  }

  func testTheAnswerTheUserGaveIsItsOwnCheck() {
    let matched = model(intent: "Swap USDC for ETH", intentResult: .matched)
    let line = checks(matched, .safe)[1]
    XCTAssertEqual(line.mark, .pass)
    XCTAssertEqual(line.value, "Swap USDC for ETH")
    let mismatch = model(intent: "Claim an airdrop", intentResult: .mismatch)
    XCTAssertEqual(checks(mismatch, .blocked)[1].mark, .fail)
  }

  func testTheTitleFollowsTheRequest() {
    XCTAssertEqual(SheetChecks.title(model()), Copy.titleTransaction)
    XCTAssertEqual(SheetChecks.title(model(requester: nil)), Copy.titleReview)
    XCTAssertEqual(SheetChecks.title(model(kind: .typedData)), Copy.titleSignature)
    XCTAssertEqual(SheetChecks.title(model(kind: .safeTx)), Copy.titleVault)
  }

  func testTheStatusLineFollowsTheOutcome() {
    XCTAssertEqual(SheetChecks.status(.safe), Copy.statusSafe)
    XCTAssertEqual(SheetChecks.status(.caution), Copy.statusCaution)
    XCTAssertEqual(SheetChecks.status(.guarded), Copy.statusGuarded)
    XCTAssertEqual(SheetChecks.status(.blocked), Copy.statusBlocked)
  }

  func testAnAskedQuestionPutsWhatItDoesInTheMiddle() {
    let does = IntentAnswer.doesCheck(IntentFixtures.options, state: .passed)
    let sheet = model(intent: "Let Uniswap use 100 USDC", intentResult: .acknowledged)
    let rows = SheetChecks.checks(sheet, outcome: .safe, deviceWarning: false, does: does)
    XCTAssertEqual(rows.map(\.title), [Copy.checkSimulated, Copy.checkDoes, Copy.checkFindings])
    XCTAssertEqual(rows[1].value, "Up to 100 USDC")
  }

  func testNotSureTurnsTheMiddleRowAmberInsteadOfAddingTheOlderUnsureRow() {
    let does = IntentAnswer.doesCheck(IntentFixtures.options, state: .unsure)
    let sheet = model(intent: "you weren't sure", intentResult: .unsure)
    let rows = SheetChecks.checks(sheet, outcome: .caution, deviceWarning: false, does: does)
    XCTAssertEqual(rows.count, 3)
    XCTAssertEqual(rows[1].mark, .warn)
    XCTAssertEqual(rows[1].value, Copy.checkDoesUnsure)
  }

  func testADescribedPickIsANoteAndNeverAPassingRow() {
    let sheet = model(intent: "Something else: sign a message", intentResult: .described)
    XCTAssertEqual(SheetFacts.intentCheck(sheet)?.status, .acknowledged)
  }

  func testAnAcknowledgedPickIsANoteAndNeverAPassingRow() {
    let sheet = model(intent: "Let Uniswap use 100 USDC", intentResult: .acknowledged)
    XCTAssertEqual(SheetFacts.intentCheck(sheet)?.status, .acknowledged)
    XCTAssertFalse(checks(sheet, .safe).map(\.title).contains(Copy.intentMatches))
  }

  func testAMismatchFromADecoyIsAFailedRow() {
    let sheet = model(intent: "Claim an airdrop", intentResult: .mismatch)
    XCTAssertEqual(checks(sheet, .blocked).first { $0.title == Copy.intentMatches }?.mark, .fail)
  }

  func testTheCloseControlFollowsTheOutcomeAPickLeadsTo() {
    XCTAssertEqual(SheetChecks.closeLabel(.safe), Copy.reject)
    XCTAssertEqual(SheetChecks.closeLabel(.caution), Copy.reject)
    XCTAssertEqual(SheetChecks.closeLabel(.blocked), Copy.close)
    XCTAssertEqual(SheetChecks.closeIdentifier(.blocked), "sign-close")
    XCTAssertEqual(SheetChecks.closeIdentifier(.guarded), "sign-reject")
  }
}
