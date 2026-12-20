import XCTest

@testable import VigilSigner

final class SheetFactsTests: XCTestCase {
  private let recipient = "0x" + String(repeating: "11", count: 20)
  private let token = "0x" + String(repeating: "22", count: 20)
  private let spender = "0x" + String(repeating: "44", count: 20)

  private func amount(_ text: String, readable: Bool = true) -> SheetAmount { SheetAmount(text: text, readable: readable) }

  private func transaction(to: String?, value: String = "0 ETH") -> TransactionView {
    TransactionView(
      to: to, value: amount(value), transfer: nil, nonce: 7, gasLimit: 60_000, feeCap: amount("0.0002 ETH"),
      l1FeeEstimate: amount("0.00001 ETH"), dataHex: "a9059cbb")
  }

  func testAPlainContractCallShowsTheCoresRegistryNameAsVerifiedOrNotVerified() {
    var named = transaction(to: spender)
    named.toName = "Uniswap"
    XCTAssertEqual(SheetFacts.contractNote(model(named)), "Uniswap · verified")
    XCTAssertEqual(SheetFacts.contractNote(model(transaction(to: spender))), "Not verified")
  }

  func testACreationOrAPlainSendHasNoContractNote() {
    XCTAssertNil(SheetFacts.contractNote(model(transaction(to: nil))))
    let send = TransactionView(
      to: spender, value: amount("1 ETH"), transfer: nil, nonce: 7, gasLimit: 21_000, feeCap: amount("0.0002 ETH"),
      l1FeeEstimate: nil, dataHex: "", toName: "Uniswap")
    XCTAssertNil(SheetFacts.contractNote(model(send)))
  }

  private func grant(
    _ text: String = "1,000 USDC", readable: Bool = true, unlimited: Bool = false, expires: UInt64? = 1_796_738_580,
    singleUse: Bool = false
  ) -> GrantView {
    GrantView(
      token: token, spender: spender, amount: amount(text, readable: readable), unlimited: unlimited,
      expiresAt: expires, singleUse: singleUse)
  }

  private func typed(
    _ kind: TypedKind, grants: [GrantView] = [], order: OrderView? = nil
  ) -> SheetModel {
    var sheet = model(nil, kind: .typedData)
    sheet.typedData = TypedDataView(
      kind: kind, primaryType: "Permit",
      domain: DomainView(name: "USD Coin", version: "2", chainId: "1", verifyingContract: token, label: nil),
      grants: grants, order: order, fields: [SheetField(path: "owner", value: recipient)])
    return sheet
  }

  func testAnAmountInATokenTheCoreDidNotVerifyIsMarkedWhereverItIsShown() {
    let unverified = SheetAmount(text: "5 SCAM", readable: true, verified: false)
    XCTAssertEqual(SheetFacts.shown(unverified), "5 SCAM (unverified token)")
    XCTAssertEqual(SheetFacts.shown(amount("25 USDC")), "25 USDC")
    let transfer = TransactionView(
      to: token, value: amount("0 ETH"), transfer: SheetTransfer(recipient: recipient, amount: unverified), nonce: 7,
      gasLimit: 60_000, feeCap: amount("0.0002 ETH"), l1FeeEstimate: nil, dataHex: "a9059cbb")
    XCTAssertTrue(SheetFacts.detailRows(model(transfer)).contains { $0.name == "Amount" && $0.value == "5 SCAM (unverified token)" })
    let bare = GrantView(token: token, spender: spender, amount: unverified, unlimited: false, expiresAt: nil, singleUse: false)
    XCTAssertTrue(SheetFacts.sections(typed(.permit2Single, grants: [bare]))[0].title.contains("(unverified token)"))
    XCTAssertEqual(SheetFacts.unlimitedShown(unverified), "Unlimited SCAM (unverified token)")
    XCTAssertEqual(SheetFacts.unlimitedShown(amount("1 USDC")), "Unlimited USDC")
    XCTAssertEqual(SheetFacts.unlimitedShown(nil), "Unlimited")
    let permit = GrantView(token: token, spender: spender, amount: unverified, unlimited: false, expiresAt: nil, singleUse: false)
    XCTAssertEqual(SheetFacts.sections(typed(.eip2612Permit, grants: [permit]))[0].title, "Let 0x4444…4444 spend your SCAM (unverified token)")
  }

  func testAPermitStatesWhoMaySpendWhichTokenHowMuchAndUntilWhen() {
    let section = SheetFacts.sections(typed(.eip2612Permit, grants: [grant()]))[0]
    XCTAssertEqual(section.title, "Let 0x4444…4444 spend your USDC")
    XCTAssertTrue((section.body ?? "").contains("Up to 1,000 USDC, until 8 Dec 2026, 14:03 UTC"))
    let values = section.rows.map(\.value)
    for expected in [spender, token, "1,000 USDC", "8 Dec 2026, 14:03 UTC"] { XCTAssertTrue(values.contains(expected)) }
  }

  func testAMaximumGrantReadsUnlimitedAndAnEndlessOneHasNoDate() {
    let section = SheetFacts.sections(typed(.permit2Single, grants: [grant(unlimited: true, expires: UInt64.max)]))[0]
    XCTAssertEqual(section.title, "Let 0x4444…4444 use Unlimited USDC through Permit2")
    XCTAssertEqual(section.body, "Access lasts until No expiry.")
  }

  func testASingleUseTransferSaysSoAndAnUnreadableTokenIsNamedUnknownWithItsAddress() {
    let once = SheetFacts.sections(typed(.permit2TransferFrom, grants: [grant(singleUse: true)]))[0]
    XCTAssertEqual(once.title, "Let 0x4444…4444 take up to 1,000 USDC once")
    XCTAssertEqual(once.body, "This signature is single use.")
    let unknown = SheetFacts.sections(typed(.eip2612Permit, grants: [grant("5 (\(token))", readable: false)]))[0]
    XCTAssertEqual(unknown.title, "Unknown token")
    XCTAssertTrue((unknown.body ?? "").hasPrefix(token))
  }

  func testASeaportOrderListsWhatYouGiveGetAndWhatOthersGet() {
    let order = OrderView(
      gives: [OrderItemView(asset: "NFT #5 of \(token)", amount: nil, anyOfCollection: false, recipient: nil)],
      gets: [OrderItemView(asset: "native", amount: amount("2 ETH"), anyOfCollection: false, recipient: recipient)],
      othersGet: [OrderItemView(asset: token, amount: nil, anyOfCollection: true, recipient: spender)],
      expiresAt: 1_796_738_580, zone: spender)
    let sections = SheetFacts.sections(typed(.seaportOrder, order: order))
    XCTAssertEqual(sections.map(\.title), ["You give", "You get", "Others get", "Offer valid until"])
    XCTAssertEqual(sections[0].rows[0].path, "NFT #5 of \(token)")
    XCTAssertEqual(sections[1].rows[0].path, "2 ETH")
    XCTAssertEqual(sections[2].rows[0].path, "Any item from \(token)")
    XCTAssertTrue(sections[3].rows.contains { $0.path == "Restricted by \(spender)" })
    XCTAssertTrue(sections[3].rows.contains { $0.value == "8 Dec 2026, 14:03 UTC" })
  }

  func testAContractSignatureIsCalledOut() {
    let sections = SheetFacts.sections(typed(.contractAccountMessage))
    XCTAssertEqual(sections.count, 1)
    XCTAssertEqual(sections[0].title, "Contract signature")
  }

  func testADelegationIsRedAndNamesTheDelegateTheNetworkAndTheNonce() {
    var sheet = model(nil)
    sheet.delegations = [DelegationView(delegate: spender, chainId: "0", nonce: 3, clears: false)]
    let section = SheetFacts.sections(sheet)[0]
    XCTAssertEqual(section.tone, .red)
    let values = section.rows.map(\.value)
    for expected in [spender, "Any network", "3"] { XCTAssertTrue(values.contains(expected)) }
  }

  func testRemovingADelegationIsStatedPlainlyAndIsNotAnAlarm() {
    var sheet = model(nil)
    sheet.delegations = [DelegationView(delegate: spender, chainId: "1", nonce: 0, clears: true)]
    XCTAssertEqual(SheetFacts.sections(sheet)[0].title, "Removes the delegation")
    XCTAssertEqual(SheetFacts.sections(sheet)[0].tone, .neutral)
  }

  func testNestedCallsAreListedInOrderWithTheirArguments() {
    var sheet = model(nil)
    sheet.calls = [
      CallView(depth: 0, to: token, selector: "82ad56cb", name: "aggregate3", args: []),
      CallView(
        depth: 1, to: spender, selector: "095ea7b3", name: "approve",
        args: [SheetField(path: "spender", value: recipient), SheetField(path: "amount", value: "5")]),
      CallView(depth: 1, to: spender, selector: "deadbeef", name: nil, args: []),
    ]
    let rows = SheetFacts.sections(sheet)[0].rows
    XCTAssertEqual(rows.map(\.path), ["aggregate3 → \(token)", "  approve → \(spender)", "  0xdeadbeef → \(spender)"])
    XCTAssertEqual(rows[1].value, "spender = \(recipient)\namount = 5")
  }

  func testTheDetailsOfTypedDataCarryTheDomainAndEveryLeaf() {
    let values = SheetFacts.typedDetailRows(typed(.eip2612Permit)).map(\.value)
    for expected in ["Permit", "USD Coin", "2", "1", token, recipient] { XCTAssertTrue(values.contains(expected)) }
  }

  func testRedWarningsComeFirstAndAReasonShowsOnce() {
    let lines = [
      SheetLine(severity: .caution, code: "far_expiry", text: "Lasts a year"),
      SheetLine(severity: .red, code: "spender_is_eoa", text: "Spender is a person"),
      SheetLine(severity: .caution, code: "far_expiry", text: "Lasts a year"),
    ]
    XCTAssertEqual(SheetFacts.warnings(model(nil, lines: lines)).map(\.text), ["Spender is a person", "Lasts a year"])
  }

  func testAReasonTheCoreRaisedWithoutASentenceIsWrittenFromTheCopyTable() {
    let lines = [SheetLine(severity: .red, code: "overlay_detected", text: "")]
    XCTAssertTrue(SheetFacts.warnings(model(nil, lines: lines))[0].text.hasPrefix("Another app is drawing over Vigil"))
  }

  func testAModifiedPhoneAddsOneCautionLineAfterTheRedOnes() {
    let lines = [
      SheetLine(severity: .caution, code: "far_expiry", text: "Lasts a year"),
      SheetLine(severity: .red, code: "spender_is_eoa", text: "Spender is a person"),
    ]
    let rows = SheetFacts.warnings(model(nil, lines: lines), deviceWarning: true)
    XCTAssertEqual(rows.map(\.text), ["Spender is a person", Copy.deviceWarning, "Lasts a year"])
    XCTAssertEqual(rows[1].severity, .caution)
    XCTAssertEqual(SheetFacts.warnings(model(nil, lines: lines)).count + 1, rows.count)
  }

  func testTheIntentResultIsTheOneTheCoreDecided() {
    func status(_ result: IntentComparison?, _ codes: [String] = []) -> IntentStatus? {
      var sheet = model(nil)
      sheet.intent = "send 1 ETH"
      sheet.intentResult = result
      sheet.codes = codes
      return SheetFacts.intentCheck(sheet)?.status
    }
    XCTAssertEqual(status(.matched), .matches)
    XCTAssertEqual(status(.mismatch, ["intent_mismatch", "intent_changed"]), .mismatch)
    XCTAssertEqual(status(.matched, ["intent_changed"]), .changed)
    XCTAssertEqual(status(.unsure, ["intent_unsure"]), .unsure)
    // A caution the app raised cannot turn "unsure" into "changed".
    XCTAssertEqual(status(.unsure, ["intent_changed"]), .unsure)
    XCTAssertNil(SheetFacts.intentCheck(model(nil)))
  }

  func testAnAnswerTheCoreCouldNotCompareNeverReadsAsAMatch() {
    func status(_ result: IntentComparison?) -> IntentStatus? {
      var sheet = model(nil)
      sheet.intent = "send 1 ETH"
      sheet.intentResult = result
      return SheetFacts.intentCheck(sheet)?.status
    }
    XCTAssertEqual(status(.notCompared), .unavailable)
    XCTAssertEqual(status(nil), .unavailable)
  }

  func testEveryFieldTheTypedConfirmationCoversReachesTheScreen() {
    let sheet = typed(.permit2Single, grants: [grant()])
    let shown =
      SheetFacts.sections(sheet).flatMap { [$0.title, $0.body ?? ""] + $0.rows.flatMap { [$0.path, $0.value] } }
      + SheetFacts.typedDetailRows(sheet).flatMap { [$0.path, $0.value] }
    for field in [spender, token, "1,000 USDC", "8 Dec 2026, 14:03 UTC", recipient] {
      XCTAssertTrue(shown.contains { $0.contains(field) }, "\(field) is not rendered")
    }
  }

  func testEveryFieldTheTransactionConfirmationCoversReachesTheScreen() {
    let info = SheetLine(severity: .info, code: nil, text: "Transfers 25 USDC")
    var tx = transaction(to: token)
    tx = TransactionView(
      to: token, value: tx.value, transfer: SheetTransfer(recipient: recipient, amount: amount("25 USDC")), nonce: 7,
      gasLimit: 60_000, feeCap: tx.feeCap, l1FeeEstimate: tx.l1FeeEstimate, dataHex: "a9059cbb")
    let sheet = model(tx, lines: [info])
    let rendered =
      SheetFacts.detailRows(sheet).map(\.value) + [SheetFacts.recipient(sheet) ?? "", SheetFacts.headline(sheet)?.text ?? ""]
      + SheetFacts.infoLines(sheet).map(\.text)
    for field in [sheet.from, "Ethereum", token, recipient, "25 USDC", "7", "0.0002 ETH", "0.00001 ETH", "a9059cbb", info.text] {
      XCTAssertTrue(rendered.contains { $0.contains(field) }, "\(field) is not rendered")
    }
  }
  private let feeLine = SheetLine(
    severity: .info, code: nil,
    text: "Network fee: at most 0.00000000000084 ETH (gas limit 21000 at up to 0.00000004 gwei per gas); transaction number 3")
  private let callLine = SheetLine(severity: .info, code: nil, text: "Calls swap on the router")

  private func plainSend(fee: String = "0.0002 ETH", readable: Bool = true) -> TransactionView {
    TransactionView(
      to: recipient, value: amount("0.001 ETH"), transfer: nil, nonce: 3, gasLimit: 21_000,
      feeCap: SheetAmount(text: fee, readable: readable), l1FeeEstimate: nil, dataHex: "")
  }

  func testAFeeTooSmallForFourDecimalsReadsAsLessThanNeverAsZero() {
    XCTAssertEqual(SheetFacts.feeBrief(model(plainSend(fee: "0.00000000000084 ETH"))), "Less than 0.0001 ETH")
    XCTAssertEqual(SheetFacts.feeBrief(model(plainSend())), "0.0002 ETH")
  }

  func testAnUnreadableFeeIsLeftAsTheCoreWroteIt() {
    XCTAssertEqual(SheetFacts.feeBrief(model(plainSend(fee: "84 base units", readable: false))), "84 base units")
  }

  func testTheFeeLineThatRepeatsTheRowsIsLeftOutAndTheExactNumbersStayInTheDetails() {
    let sheet = model(plainSend(), lines: [feeLine])
    XCTAssertTrue(SheetFacts.summaryLines(sheet).isEmpty)
    XCTAssertTrue(SheetFacts.detailRows(sheet).contains { $0.value == "0.0002 ETH" })
  }

  func testAContractCallKeepsTheLinesThatSayWhatItDoesAndDropsOnlyTheFeeLine() {
    let sheet = model(transaction(to: token), lines: [callLine, feeLine])
    XCTAssertEqual(SheetFacts.summaryLines(sheet), [callLine])
  }

  func testAMessageWithNoTransactionKeepsAllItsInfoLines() {
    XCTAssertEqual(SheetFacts.summaryLines(model(nil, lines: [callLine])), [callLine])
  }

  func testTheRecipientIsShownShortWithTheFullAddressInTheDetails() {
    let sheet = model(plainSend())
    XCTAssertEqual(SheetFacts.recipientShort(sheet), IntentText.short(recipient))
    XCTAssertTrue(SheetFacts.detailRows(sheet).contains { $0.value == recipient })
  }
  private func grantedApproval(_ spender: String, granted: Bool = true) -> SheetApproval {
    SheetApproval(spender: spender, token: token, amount: nil, unlimited: true, granted: granted)
  }

  private func rendered(_ address: String) -> String {
    AddressGroups.rows(address).flatMap { $0 }.map(\.text).joined()
  }

  func testTheWholeRecipientAddressIsAlwaysDrawnForASendAndATokenTransfer() {
    let send = model(plainSend())
    let transfer = model(
      TransactionView(
        to: token, value: amount("0 ETH"), transfer: SheetTransfer(recipient: recipient, amount: amount("25 USDC")),
        nonce: 7, gasLimit: 60_000, feeCap: amount("0.0002 ETH"), l1FeeEstimate: nil, dataHex: "a9059cbb"))
    for sheet in [send, transfer] {
      let drawn = SheetFacts.cardAddresses(sheet).filter { $0.role == .recipient }
      XCTAssertEqual(drawn.map(\.address), [recipient])
      XCTAssertEqual(rendered(recipient), recipient)
    }
  }

  func testTheWholeSpenderAddressOfEveryGrantedApprovalIsDrawn() {
    let sheet = model(
      transaction(to: token),
      simulation: .success(
        deltas: [], approvals: [grantedApproval(recipient), grantedApproval(spender, granted: false), grantedApproval(spender)]))
    XCTAssertEqual(SheetFacts.cardAddresses(sheet).filter { $0.role == .spender }.map(\.address), [recipient, spender])
  }

  func testTheWholeOperatorAddressOfAGrantIsDrawn() {
    var sheet = model(nil)
    sheet.operatorGrant = OperatorGrantView(
      operatorAddress: spender, operatorLabel: "OpenSea", operatorVerified: false, collection: token, collectionLabel: "Pudgy Penguins",
      allItems: true, lasts: "Until you revoke it", leavesNothingNow: true)
    XCTAssertEqual(SheetFacts.cardAddresses(sheet).filter { $0.role == .operatorGrant }.map(\.address), [spender])
    XCTAssertEqual(rendered(spender), spender)
  }

  func testARequestWithNoAddressToShowDrawsNone() {
    XCTAssertTrue(SheetFacts.cardAddresses(model(nil)).isEmpty)
  }

}

final class OperatorGrantTests: XCTestCase {
  private let operatorAddress = "0x1E0049783F008A0085193E00003D00cd54003c71"
  private let collectionAddress = "0xBd3531dA5CF5857e7CfAA92426877b022e612cf8"

  private func sheet(allItems: Bool = true, leavesNothingNow: Bool = true, granting: Bool = true) -> SheetModel {
    var sheet = model(nil)
    if granting {
      sheet.operatorGrant = OperatorGrantView(
        operatorAddress: operatorAddress, operatorLabel: "OpenSea", operatorVerified: true, collection: collectionAddress,
        collectionLabel: "Pudgy Penguins", allItems: allItems, lasts: "Until you revoke it",
        leavesNothingNow: leavesNothingNow)
    }
    return sheet
  }

  func testAnOperatorGrantIsDrawnFromTheCoresLabelsAndTheFixedCopy() {
    let card = SheetFacts.grantCard(sheet())
    XCTAssertEqual(card?.title, Copy.operatorCanMove("OpenSea"))
    XCTAssertEqual(card?.collection, "Pudgy Penguins")
    XCTAssertEqual(card?.scope, Copy.allItems)
    XCTAssertEqual(card?.lasts, "Until you revoke it")
    XCTAssertEqual(card?.leavesNothing, true)
    XCTAssertEqual(card?.operatorShort, IntentText.short(operatorAddress))
    XCTAssertEqual(card?.chainName, "Ethereum")
  }

  func testARequestWithoutAGrantHasNoGrantCard() {
    XCTAssertNil(SheetFacts.grantCard(sheet(granting: false)))
  }

  func testAGrantThatIsNotForEveryItemIsNotDrawnAsOneSoThePlainCardStays() {
    XCTAssertNil(SheetFacts.grantCard(sheet(allItems: false)))
  }

  func testNothingIsClaimedAboutWhatLeavesWhenTheCoreDidNotSayIt() {
    XCTAssertEqual(SheetFacts.grantCard(sheet(leavesNothingNow: false))?.leavesNothing, false)
  }

  func testTheDetailsGiveTheFullOperatorAndCollectionAddresses() {
    XCTAssertEqual(
      SheetFacts.grantDetailRows(sheet()),
      [SheetField(path: Copy.operatorTitle, value: operatorAddress), SheetField(path: Copy.collection, value: collectionAddress)])
    XCTAssertTrue(SheetFacts.grantDetailRows(sheet(granting: false)).isEmpty)
  }

}

/// A plain sheet for one request, shared by the sheet and intent tests.
private func model(
  _ transaction: TransactionView?, lines: [SheetLine] = [], kind: RequestKind = .transaction,
  simulation: SimulationView = .none
) -> SheetModel {
  SheetModel(
    kind: kind, requester: nil, from: "0x" + String(repeating: "33", count: 20), chainId: 1, chainName: "Ethereum",
    lines: lines, reasons: [], simulation: simulation, transaction: transaction, message: nil, verdictExpiresAt: nil)
}

final class IntentTextTests: XCTestCase {
  private let holder = "0x12ab" + String(repeating: "0", count: 32) + "89ef"
  private let usdc = "0x" + String(repeating: "aa", count: 20)
  private var assets: [AssetData] { [AssetData(token: usdc, symbol: "USDC", decimals: 6, listed: true)] }

  func testASendReadsWithTheTokensDecimalsAndAShortAddress() {
    XCTAssertEqual(
      IntentText.describe(.send(asset: .erc20(token: usdc), recipient: holder, amount: "1500000"), assets: assets, nativeSymbol: "ETH"),
      "send 1.5 USDC to 0x12ab…89ef")
  }

  func testASwapNamesWhatIsSoldWhatIsBoughtAndTheFloor() {
    let intent = IntentData.swap(sell: .erc20(token: usdc), sellAmount: "100000000", buy: .native, buyMin: "20000000000000000")
    XCTAssertEqual(IntentText.describe(intent, assets: assets, nativeSymbol: "ETH"), "swap 100 USDC for ETH, at least 0.02 ETH")
  }

  func testAnApprovalASignInAndNotBeingSureEachReadPlainly() {
    XCTAssertEqual(
      IntentText.describe(.approve(asset: .erc20(token: usdc), amount: "5000000"), assets: assets, nativeSymbol: nil),
      "approve USDC up to 5 USDC")
    XCTAssertEqual(IntentText.describe(.signIn, assets: assets, nativeSymbol: nil), "sign in")
    XCTAssertEqual(IntentText.describe(.notSure, assets: assets, nativeSymbol: nil), "you weren't sure what this does")
  }

  func testAnUnlistedTokenFallsBackToItsShortAddressNeverAGuessedSymbol() {
    let other = "0x" + String(repeating: "bb", count: 20)
    XCTAssertEqual(
      IntentText.describe(.send(asset: .erc20(token: other), recipient: holder, amount: "7"), assets: assets, nativeSymbol: nil),
      "send 7 units of 0xbbbb…bbbb to 0x12ab…89ef")
  }

  private let vault = "0x" + String(repeating: "44", count: 20)

  func testAVaultActionLeadsTheSectionsWithWhatItDoesAndTheVaultItIsFor() {
    var create = model(nil)
    create.vault = VaultView(safe: vault, kind: .create)
    XCTAssertEqual(SheetFacts.sections(create).first?.title, Copy.vaultCreateTitle)
    XCTAssertEqual(SheetFacts.sections(create).first?.rows, [SheetField(path: Copy.vault, value: vault)])
    var replace = model(nil)
    replace.vault = VaultView(safe: vault, kind: .replaceGuardian)
    XCTAssertEqual(SheetFacts.sections(replace).first?.title, Copy.vaultReplaceTitle)
  }

  func testAVaultCreationNamesTheGuardianByTheLabelThePairingStored() {
    let guardian = VaultGuardian(label: "Pixel 8", address: "0x27b1fdb04752bbc536007a920d24acb045561c26")
    var create = model(nil)
    create.vault = VaultView(safe: vault, kind: .create, guardian: guardian)
    XCTAssertEqual(
      SheetFacts.sections(create).first?.rows,
      [
        SheetField(path: Copy.vault, value: vault), SheetField(path: Copy.guardian, value: "Pixel 8"),
        SheetField(path: Copy.guardianAccount, value: guardian.address),
      ])
  }

  func testTheStoredGuardianIsAddedToACreationSheetAndToNothingElse() {
    let guardian = VaultGuardian(label: "Pixel 8", address: "0x27b1fdb04752bbc536007a920d24acb045561c26")
    func prepared(_ kind: VaultKind?) -> Prepared {
      var sheet = model(nil)
      sheet.vault = kind.map { VaultView(safe: vault, kind: $0) }
      return Prepared(sheet: sheet, outcome: .guarded, digest: Data(), confirmDigest: Data())
    }
    XCTAssertEqual(prepared(.create).withGuardian(guardian).sheet.vault?.guardian, guardian)
    XCTAssertNil(prepared(.create).withGuardian(nil).sheet.vault?.guardian)
    XCTAssertNil(prepared(.transfer).withGuardian(guardian).sheet.vault?.guardian)
    XCTAssertNil(prepared(nil).withGuardian(guardian).sheet.vault)
  }

  func testAQueuedVaultWithdrawalIsNamedAndKeepsTheWaitingTimeInView() {
    var queued = model(nil)
    queued.vault = VaultView(safe: vault, kind: .queue)
    let section = SheetFacts.sections(queued).first
    XCTAssertEqual(section?.title, Copy.vaultQueueTitle)
    XCTAssertEqual(section?.tone, .caution)
    XCTAssertEqual(section?.rows, [SheetField(path: Copy.vault, value: vault)])
  }

  func testAVaultTransferIsMarkedAsSkippingTheDelay() {
    var transfer = model(nil)
    transfer.vault = VaultView(safe: vault, kind: .transfer)
    let section = SheetFacts.sections(transfer).first
    XCTAssertEqual(section?.title, Copy.vaultTransferTitle)
    XCTAssertEqual(section?.tone, .red)
  }

  func testARequestWithNoVaultAddsNoVaultSection() {
    XCTAssertTrue(SheetFacts.sections(model(nil)).isEmpty)
  }

  func testTheAdminReasonsOfAGuardedSheetDescribeAChangeTheUserStarted() {
    XCTAssertTrue(Copy.reasonCopy["safe_admin_call"]?.contains("blocks") == true)
    XCTAssertFalse(Copy.guardedReason("safe_admin_call").contains("blocks"))
    XCTAssertFalse(Copy.guardedReason("delay_config_change").contains("blocks"))
    XCTAssertEqual(Copy.guardedReason("delay_bypass"), Copy.reasonCopy["delay_bypass"])
  }

  func testFromRowNamesTheWalletBesideAShortAddress() {
    let base = model(nil)
    XCTAssertEqual(SheetFacts.fromRow(base), IntentText.short(base.from))
    var named = base
    named.fromName = "Savings"
    XCTAssertEqual(SheetFacts.fromRow(named), "Savings · \(IntentText.short(base.from))")
  }
}
