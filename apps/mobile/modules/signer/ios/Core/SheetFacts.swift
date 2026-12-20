import Foundation

enum Tone { case neutral, caution, red }

/// One block of the "What you're signing" card: a headline, a sentence, and the exact values.
struct SheetSection: Equatable {
  let title: String
  let body: String?
  let rows: [SheetField]
  var tone: Tone = .caution
}

enum IntentStatus { case matches, mismatch, unsure, acknowledged, changed, unavailable }

/// How the user's answer compares with the request, as the core decided.
struct IntentCheck: Equatable {
  let said: String
  let status: IntentStatus
  let detail: String?
}

/// The request card of an operator grant; every word but the fixed labels is the core's.
struct GrantCard: Equatable {
  let title: String
  let collection: String
  let scope: String
  let lasts: String
  let leavesNothing: Bool
  /// Set only when the core named the operator from its verified registry.
  let verifiedOperator: String?
  /// The row names the operator and shows its short address; the whole address sits under it.
  let operatorShort: String
  let chainName: String
}

enum AddressRole { case recipient, spender, operatorGrant }

/// A party that can receive or move the user's assets, drawn in full on the card.
struct CardAddress: Equatable {
  let role: AddressRole
  let address: String
}

/// What the sheet states, chosen in one place so the confirmation digest and the screen cannot
/// drift apart: everything the user confirms is drawn, and the party that receives the funds is
/// never behind a toggle. A short form in a row title is only a label: the whole address is always
/// drawn beside it, because an address that matches at both ends is how poisoning works.
enum SheetFacts {
  /// For a token transfer the recipient is inside the calldata; `to` is only the contract.
  static func recipient(_ model: SheetModel) -> String? {
    guard let tx = model.transaction else { return nil }
    return tx.transfer?.recipient ?? tx.to
  }

  /// The amount that leaves the wallet, from the transaction itself when no check backs it.
  static func headline(_ model: SheetModel) -> SheetAmount? {
    guard let tx = model.transaction else { return nil }
    return tx.transfer?.amount ?? tx.value
  }

  /// The core's text for an amount, with a note when the token's name and decimals are not the core's own.
  static func shown(_ amount: SheetAmount) -> String {
    amount.verified ? amount.text : "\(amount.text) (\(Copy.unverifiedToken))"
  }

  /// "Unlimited USDC" for a maximum approval, keeping the note when the symbol is not the core's own.
  static func unlimitedShown(_ amount: SheetAmount?) -> String {
    guard let amount, let symbol = shownSymbol(amount) else { return Copy.unlimited }
    return "\(Copy.unlimited) \(symbol)"
  }

  private static func shownSymbol(_ amount: SheetAmount) -> String? {
    Units.symbolOf(amount.text).map { amount.verified ? $0 : "\($0) (\(Copy.unverifiedToken))" }
  }

  static func infoLines(_ model: SheetModel) -> [SheetLine] {
    model.lines.filter { $0.severity == .info }
  }

  /// The core's plain-language lines worth drawing under the card. The fee line repeats the fee row
  /// and the gas and nonce rows of the details, and for a send or transfer the other lines repeat
  /// the amount and recipient rows. A contract call keeps the lines that say what it does.
  static func summaryLines(_ model: SheetModel) -> [SheetLine] {
    guard let transaction = model.transaction else { return infoLines(model) }
    if transaction.transfer != nil || transaction.dataHex.isEmpty { return [] }
    return infoLines(model).filter { !$0.text.hasPrefix(feeLinePrefix) }
  }

  /// The fee for a glance, rounded the kit's way; the exact cap is in the details.
  static func feeBrief(_ model: SheetModel) -> String? {
    guard let fee = model.transaction?.feeCap else { return nil }
    if !fee.readable { return fee.text }
    let brief = Units.brief(fee.text)
    return brief.below ? Copy.lessThan(brief.text) : brief.text
  }

  /// Every address that receives funds or gains the right to move them, for the card to draw in
  /// full: the recipient, the spender of each granted approval and the operator of a grant.
  static func cardAddresses(_ model: SheetModel) -> [CardAddress] {
    var out: [CardAddress] = []
    if let to = recipient(model) { out.append(CardAddress(role: .recipient, address: to)) }
    if case let .success(_, approvals) = model.simulation {
      var seen = Set<String>()
      for approval in approvals where approval.granted && seen.insert(approval.spender.lowercased()).inserted {
        out.append(CardAddress(role: .spender, address: approval.spender))
      }
    }
    if let grant = model.operatorGrant { out.append(CardAddress(role: .operatorGrant, address: grant.operatorAddress)) }
    return out
  }

  /// The line under "Contract" for a plain call: the core's registry name with "verified", or "Not verified".
  /// Nil when the request does not call a contract. The name is never worded here.
  static func contractNote(_ model: SheetModel) -> String? {
    guard let tx = model.transaction, tx.transfer == nil, tx.to != nil, !tx.dataHex.isEmpty else { return nil }
    return tx.toName.map(Copy.verifiedName) ?? Copy.notVerified
  }

  /// The recipient in the short form for a row title; the whole address is drawn beside it.
  static func recipientShort(_ model: SheetModel) -> String? {
    recipient(model).map(IntentText.short)
  }

  // The line the core writes for the fee; the card already shows it, so it is not drawn twice.
  private static let feeLinePrefix = "Network fee:"

  /// The chain's own unit, read from the amount the core formatted, for wording the core leaves in wei.
  static func nativeSymbol(_ model: SheetModel) -> String? {
    guard let value = model.transaction?.value, value.readable else { return nil }
    return Units.symbolOf(value.text)
  }

  /// Every warning for the pinned area, Red before Caution and each reason once. Reasons the core
  /// raised without a sentence of its own are written from the copy table here.
  static func warnings(_ model: SheetModel, deviceWarning: Bool = false) -> [SheetLine] {
    var seen = Set<String>()
    var rows = model.lines.filter { $0.severity != .info }.map { line -> SheetLine in
      let text = line.text.isEmpty ? (Copy.lineFor(code: line.code) ?? Copy.genericCaution) : line.text
      return SheetLine(severity: line.severity, code: line.code, text: text)
    }
    // One line, and the sign control is left as the core's outcome made it.
    if deviceWarning { rows.insert(SheetLine(severity: .caution, code: "device_integrity", text: Copy.deviceWarning), at: 0) }
    rows = rows.filter { seen.insert($0.text).inserted }
    return rows.filter { $0.severity == .red } + rows.filter { $0.severity != .red }
  }

  /// The pinned From row: the wallet's name as a label beside the short address, which is the identity.
  static func fromRow(_ model: SheetModel) -> String {
    let address = IntentText.short(model.from)
    return model.fromName.isEmpty ? address : "\(model.fromName) · \(address)"
  }

  /// Name and value of every row in the details list, in display order.
  static func detailRows(_ model: SheetModel) -> [(name: String, value: String)] {
    guard let tx = model.transaction else { return [] }
    var rows = [
      (name: "Network", value: "\(model.chainName) (\(String(model.chainId)))"),
      (name: "From", value: model.from),
    ]
    if let transfer = tx.transfer {
      rows.append((name: "Recipient", value: transfer.recipient))
      rows.append((name: "Amount", value: shown(transfer.amount)))
      rows.append((name: "Contract", value: tx.to ?? "New contract"))
    } else {
      rows.append((name: "To", value: tx.to ?? "New contract"))
      rows.append((name: "Amount", value: shown(tx.value)))
    }
    rows.append((name: "Nonce", value: String(tx.nonce)))
    rows.append((name: "Network fee, up to", value: tx.feeCap.text))
    if let l1 = tx.l1FeeEstimate { rows.append((name: "Layer 1 fee, estimate", value: l1.text)) }
    if !tx.dataHex.isEmpty { rows.append((name: "Data", value: tx.dataHex)) }
    return rows
  }

  /// Domain and every leaf of the typed data, for the details disclosure.
  static func typedDetailRows(_ model: SheetModel) -> [SheetField] {
    guard let typed = model.typedData else { return [] }
    var rows = [SheetField(path: Copy.primaryType, value: typed.primaryType)]
    if let name = typed.domain.name { rows.append(SheetField(path: Copy.domainName, value: name)) }
    if let version = typed.domain.version { rows.append(SheetField(path: Copy.domainVersion, value: version)) }
    if let chain = typed.domain.chainId { rows.append(SheetField(path: "Network", value: chain)) }
    if let contract = typed.domain.verifyingContract {
      let label = typed.domain.label.map { " (\($0))" } ?? ""
      rows.append(SheetField(path: "Contract", value: contract + label))
    }
    return rows + typed.fields
  }

  /// Nil unless the core says the grant covers every item, so a narrower one is never drawn as this card.
  static func grantCard(_ model: SheetModel) -> GrantCard? {
    guard let grant = model.operatorGrant, grant.allItems else { return nil }
    return GrantCard(
      title: Copy.operatorCanMove(grant.operatorLabel), collection: grant.collectionLabel, scope: Copy.allItems,
      lasts: grant.lasts, leavesNothing: grant.leavesNothingNow,
      verifiedOperator: grant.operatorVerified ? grant.operatorLabel : nil,
      operatorShort: IntentText.short(grant.operatorAddress), chainName: model.chainName)
  }

  /// The labels on the card can be shortened or a brand, so the full addresses are one tap away.
  static func grantDetailRows(_ model: SheetModel) -> [SheetField] {
    guard let grant = model.operatorGrant else { return [] }
    return [SheetField(path: Copy.operatorTitle, value: grant.operatorAddress), SheetField(path: Copy.collection, value: grant.collection)]
  }

  /// The sections of the scrolling card for typed data, delegations and nested calls.
  static func sections(_ model: SheetModel) -> [SheetSection] {
    var out: [SheetSection] = []
    if let vault = model.vault { out.append(vaultSection(vault)) }
    if let typed = model.typedData { out += typedSections(typed) }
    out += model.delegations.map(delegation)
    if !model.calls.isEmpty { out.append(calls(model.calls)) }
    return out
  }

  private static func vaultSection(_ vault: VaultView) -> SheetSection {
    let title: String
    switch vault.kind {
    case .create: title = Copy.vaultCreateTitle
    case .replaceGuardian: title = Copy.vaultReplaceTitle
    case .transfer: title = Copy.vaultTransferTitle
    case .queue: title = Copy.vaultQueueTitle
    case .other: title = Copy.vaultOtherTitle
    }
    // Skipping the waiting time is the one vault action that removes the protection, so it is drawn in red.
    var rows = [SheetField(path: Copy.vault, value: vault.safe)]
    if let guardian = vault.guardian {
      rows.append(SheetField(path: Copy.guardian, value: guardian.label))
      rows.append(SheetField(path: Copy.guardianAccount, value: guardian.address))
    }
    return SheetSection(title: title, body: nil, rows: rows, tone: vault.kind == .transfer ? .red : .caution)
  }

  static func intentCheck(_ model: SheetModel) -> IntentCheck? {
    guard let said = model.intent else { return nil }
    let status: IntentStatus
    if model.intentResult == .mismatch {
      status = .mismatch
    } else if model.intentResult == .unsure {
      // Above "changed": the app can raise that caution, so it must not be able to relabel
      // what the core could not decide.
      status = .unsure
    } else if model.intentResult == .acknowledged || model.intentResult == .described {
      status = .acknowledged
    } else if model.codes.contains("intent_changed") {
      status = .changed
    } else if model.intentResult == .matched {
      status = .matches
    } else {
      status = .unavailable
    }
    let described = model.lines.first { $0.code == "intent_mismatch" }?.text
    let detail = described.flatMap { $0.isEmpty ? nil : $0 } ?? (status == .mismatch ? Copy.reasonCopy["intent_mismatch"] : nil)
    return IntentCheck(said: said, status: status, detail: detail)
  }

  private static func typedSections(_ typed: TypedDataView) -> [SheetSection] {
    var out: [SheetSection] = []
    if typed.kind == .contractAccountMessage {
      out.append(SheetSection(title: Copy.contractSignatureTitle, body: Copy.contractSignatureBody, rows: []))
    }
    out += typed.grants.map { grant(typed.kind, $0) }
    if let order = typed.order { out += orderSections(order) }
    return out
  }

  private static func grant(_ kind: TypedKind, _ grant: GrantView) -> SheetSection {
    let amount = amountText(grant)
    let rows = [
      SheetField(path: Copy.spender, value: grant.spender),
      SheetField(path: Copy.token, value: grant.token),
      SheetField(path: "Amount", value: amount),
      SheetField(path: grant.singleUse ? Copy.signBefore : Copy.validUntil, value: date(grant.expiresAt)),
    ]
    guard grant.amount.readable else {
      return SheetSection(title: Copy.unknownToken, body: Copy.unknownTokenBody(grant.token), rows: rows)
    }
    let symbol = shownSymbol(grant.amount) ?? Copy.tokens
    let spender = IntentText.short(grant.spender)
    switch kind {
    case .eip2612Permit:
      return SheetSection(
        title: Copy.permitTitle(spender, symbol), body: Copy.permitBody(amount, date(grant.expiresAt)), rows: rows)
    case .permit2Single, .permit2Batch:
      return SheetSection(
        title: Copy.permit2Title(spender, amount), body: Copy.permit2Body(date(grant.expiresAt)), rows: rows)
    default:
      return SheetSection(title: Copy.transferTitle(spender, amount), body: Copy.transferBody, rows: rows)
    }
  }

  /// "Unlimited USDC" for a maximum grant; the core's own digits otherwise.
  private static func amountText(_ grant: GrantView) -> String {
    grant.unlimited ? unlimitedShown(grant.amount) : shown(grant.amount)
  }

  private static func date(_ seconds: UInt64?) -> String {
    seconds.flatMap(DateText.format) ?? Copy.noExpiry
  }

  private static func orderSections(_ order: OrderView) -> [SheetSection] {
    var out = [
      SheetSection(title: Copy.youGive, body: nil, rows: order.gives.map(item)),
      SheetSection(title: Copy.youGet, body: nil, rows: order.gets.map(item)),
    ]
    if !order.othersGet.isEmpty {
      out.append(SheetSection(title: Copy.othersGet, body: nil, rows: order.othersGet.map(item)))
    }
    var ends = [SheetField(path: Copy.offerValid, value: date(order.expiresAt))]
    if let zone = order.zone { ends.append(SheetField(path: Copy.restrictedBy(zone), value: "")) }
    out.append(SheetSection(title: Copy.offerValid, body: nil, rows: ends, tone: .neutral))
    return out
  }

  private static func item(_ item: OrderItemView) -> SheetField {
    let what: String
    if item.anyOfCollection {
      what = Copy.anyFromCollection(item.asset)
    } else if let amount = item.amount {
      what = amount.readable ? shown(amount) : "\(Copy.unknownToken): \(amount.text)"
    } else {
      what = item.asset
    }
    return SheetField(path: what, value: item.recipient ?? "")
  }

  private static func delegation(_ delegation: DelegationView) -> SheetSection {
    if delegation.clears {
      return SheetSection(title: Copy.delegationClears, body: nil, rows: [], tone: .neutral)
    }
    let network = delegation.chainId == "0" ? Copy.anyNetwork : "Network \(delegation.chainId)"
    return SheetSection(
      title: Copy.delegationTitle, body: Copy.delegationBody(IntentText.short(delegation.delegate)),
      rows: [
        SheetField(path: Copy.delegate, value: delegation.delegate),
        SheetField(path: "Network", value: network),
        SheetField(path: "Nonce", value: String(delegation.nonce)),
      ], tone: .red)
  }

  private static func calls(_ calls: [CallView]) -> SheetSection {
    SheetSection(
      title: Copy.callsTitle, body: nil,
      rows: calls.map { call in
        let indent = String(repeating: "  ", count: call.depth)
        let label = call.name ?? "0x\(call.selector)"
        let target = call.to.isEmpty ? "" : " → \(call.to)"
        return SheetField(
          path: "\(indent)\(label)\(target)",
          value: call.args.map { "\($0.path) = \($0.value)" }.joined(separator: "\n"))
      }, tone: .neutral)
  }
}
