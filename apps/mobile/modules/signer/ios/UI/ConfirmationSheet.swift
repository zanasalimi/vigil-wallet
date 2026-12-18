import SwiftUI

enum PresenceResult: Equatable {
  case signed
  case cancelled
  /// The core refused the confirmation because what it rebuilt differs from what was shown.
  case stale
  case failed
}

/// State behind the confirmation sheet. Every friction rule lives in `SheetController`; this
/// class only moves its steps into SwiftUI, lands the checks one by one and runs the presence
/// round trip.
final class ConfirmationSheetModel: ObservableObject {
  let sheet: SheetModel
  let outcome: OutcomeKind
  /// Red and "Hold to sign anyway" when the checks could not be sure of the request.
  let danger: Bool
  let checks: [SheetCheck]
  @Published private(set) var step: SheetStep
  @Published private(set) var showsPresenceHelp = false
  @Published private(set) var errorText: String?
  @Published private(set) var reviewPending = false
  @Published private(set) var checksPending: Bool
  /// How many checks have landed; the rest are still scanning.
  @Published private(set) var landed = 0
  @Published private(set) var statusText = Copy.statusChecking
  @Published private(set) var mood = GuardianMood.idle

  private let controller: SheetController
  private let confirm: () async -> PresenceResult
  private let finish: (Bool) -> Void
  private var observers: [NSObjectProtocol] = []
  private var expiry: Task<Void, Never>?
  private var landing: Task<Void, Never>?
  private var started = false

  // The kit's timing: the first answer lands after 650 ms and each next one 480 ms later.
  private static let firstCheckMillis: UInt64 = 650
  private static let nextCheckMillis: UInt64 = 480

  /// `finish(true)` after a signature, `finish(false)` for reject, close or a stale check.
  init(
    prepared: Prepared, reverted: Bool, confirm: @escaping () async -> PresenceResult,
    finish: @escaping (Bool) -> Void
  ) {
    sheet = prepared.sheet
    outcome = prepared.outcome
    danger = prepared.outcome == .caution || reverted
    checks = SheetChecks.checks(prepared.sheet, outcome: prepared.outcome, deviceWarning: IntegrityCache.warns)
    // Under reduced motion every answer is there at once, so nothing is waited for.
    let reduced = UIAccessibility.isReduceMotionEnabled
    controller = SheetController(
      outcome: prepared.outcome, reverted: reverted,
      twoStepInsteadOfHold: Announce.holdUnavailable, checksPending: !reduced)
    step = controller.step
    checksPending = controller.checksPending
    self.confirm = confirm
    self.finish = finish
    // Read again whenever one of them starts or stops, so the control never keeps a stale setting.
    let names: [Notification.Name] = [
      UIAccessibility.voiceOverStatusDidChangeNotification,
      UIAccessibility.switchControlStatusDidChangeNotification,
    ]
    observers = names.map { name in
      NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
        guard let self else { return }
        self.controller.assistiveTechChanged(Announce.holdUnavailable)
        self.sync()
      }
    }
  }

  deinit {
    observers.forEach(NotificationCenter.default.removeObserver)
    expiry?.cancel()
    landing?.cancel()
  }

  private func sync() {
    let wasArmed = step == .control(.twoStepConfirm)
    step = controller.step
    let armed = step == .control(.twoStepConfirm)
    if armed != wasArmed { armedChanged(armed) }
    showsPresenceHelp = controller.showsPresenceHelp
    reviewPending = controller.reviewPending
    checksPending = controller.checksPending
  }

  /// Called when the sheet appears. The control stays inactive until the last check has landed,
  /// so nobody signs past a check they never saw.
  func start() {
    guard !started else { return }
    started = true
    if controller.checksPending {
      mood = .scan
      landing = Task { @MainActor [weak self] in await self?.landChecks() }
    } else {
      landAll()
    }
  }

  @MainActor private func landChecks() async {
    for index in checks.indices {
      let wait = index == 0 ? Self.firstCheckMillis : Self.nextCheckMillis
      try? await Task.sleep(nanoseconds: wait * 1_000_000)
      if Task.isCancelled { return }
      landed = index + 1
      feel(checks[index].mark)
    }
    checksLanded()
  }

  /// With reduced motion every answer is there at once, and only the worst one is felt.
  private func landAll() {
    landed = checks.count
    if checks.contains(where: { $0.mark == .fail }) {
      feel(.fail)
    } else if checks.contains(where: { $0.mark == .warn }) {
      feel(.warn)
    } else {
      feel(.pass)
    }
    checksLanded()
  }

  private func feel(_ mark: CheckMark) {
    switch mark {
    case .pass: Haptics.selection()
    case .warn: Haptics.warning()
    case .fail: Haptics.error()
    }
  }

  private func checksLanded() {
    statusText = SheetChecks.status(outcome)
    switch outcome {
    case .safe: mood = .happy
    case .caution, .guarded: mood = .warn
    case .blocked: mood = .alarm
    }
    controller.checksShown()
    sync()
    // The screen change is posted when the sheet is presented; this says how the review came out.
    Announce.say(statusText)
  }

  /// Fed by the scroll area: a long Caution sheet keeps its control inactive until the end is seen.
  func scrollMetrics(overflows: Bool, atEnd: Bool) {
    controller.contentOverflows(overflows)
    if atEnd { controller.scrolledToEnd() }
    sync()
  }

  /// A second step that stays armed forever could be hit by accident, so it lapses.
  private func armedChanged(_ armed: Bool) {
    expiry?.cancel()
    expiry = nil
    guard armed else { return }
    Announce.say(Copy.signArmed)
    expiry = Task { @MainActor [weak self] in
      try? await Task.sleep(nanoseconds: UInt64(SheetController.armWindowMillis) * 1_000_000)
      guard !Task.isCancelled, let self else { return }
      self.controller.disarm()
      self.sync()
      Announce.say(Copy.signExpired)
    }
  }

  func tap() { if controller.tap() { requestPresence() } else { sync() } }

  /// The "Sign" action on the hold control: the same arm-then-confirm path as the two-step button.
  func signFromAction() {
    controller.armFromAction()
    sync()
  }

  func holdCompleted() { if controller.holdCompleted() { requestPresence() } }

  func signAnyway() {
    controller.signAnyway()
    sync()
  }

  func acknowledge(_ ticked: Bool) {
    controller.acknowledge(ticked)
    sync()
  }

  func reject() { finish(false) }

  private func requestPresence() {
    sync()
    errorText = nil
    Task { @MainActor in
      switch await confirm() {
      case .signed:
        controller.presenceConfirmed()
        sync()
        Haptics.success()
        finish(true)
      case .cancelled:
        controller.presenceCancelled()
        sync()
      case .failed:
        controller.presenceCancelled()
        errorText = Copy.signFailed
        Announce.say(Copy.signFailed)
        sync()
      case .stale:
        finish(false)
      }
    }
  }
}

private let scrollSpace = "sheetScroll"

private struct ContentFrameKey: PreferenceKey {
  static var defaultValue = CGRect.zero
  static func reduce(value: inout CGRect, nextValue: () -> CGRect) { value = nextValue() }
}

private extension CheckMark {
  var status: CheckStatus {
    switch self {
    case .pass: return .pass
    case .warn: return .warn
    case .fail: return .fail
    }
  }
}

/// The confirmation sheet, laid out as the kit's signing page: who asks, what it is, the amounts
/// in a card, the details behind a toggle, then the checks landing one by one and the control at
/// the end. It draws only what the core put in the sheet model and never decides an outcome
/// itself. Every outcome that can be signed is held (two taps for VoiceOver, Switch Control or
/// Voice Control); Caution is held on a red control and Blocked has none.
struct ConfirmationSheetView: View {
  @ObservedObject var model: ConfirmationSheetModel
  @StateObject private var capture = CaptureMonitor()
  @State private var detailsOpen = false
  @State private var acknowledged = false
  @State private var warningsExpanded = false
  @State private var messageExpanded = false
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  private static let maxPinned = 3
  private static let messageLimit = 4_096
  private static let domainUnconfirmed = "dapp_domain_unconfirmed"
  private static let eyesWidth: CGFloat = 56
  private static let eyesHeight: CGFloat = 32
  private static let chipHeight: CGFloat = 36
  private static let favSize: CGFloat = 28
  private static let favIcon: CGFloat = 14
  private static let checkIcon: CGFloat = 16
  private static let chevron: CGFloat = 16
  private static let halfTurn = 180.0
  private static let pageBottom: CGFloat = 30
  /// Slack for the end of the scroll, in points, so a rounding error never hides the control.
  private static let endSlack: CGFloat = 4

  var body: some View {
    ZStack {
      Palette.canvas.ignoresSafeArea()
      if capture.isCaptured {
        Text(Copy.recordingHidden).kit(KitType.bodyText).foregroundColor(Palette.textSecondary).padding(Space.s6)
          .multilineTextAlignment(.center)
      } else {
        content
      }
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("sign-sheet")
    .onAppear { model.start() }
  }

  private var content: some View {
    VStack(spacing: 0) {
      header
      GeometryReader { viewport in
        ScrollView {
          page.padding(.horizontal, Space.gutter).padding(.bottom, Self.pageBottom)
            .background(
              GeometryReader { content in
                Color.clear.preference(key: ContentFrameKey.self, value: content.frame(in: .named(scrollSpace)))
              })
        }
        .coordinateSpace(name: scrollSpace)
        .onPreferenceChange(ContentFrameKey.self) { frame in
          model.scrollMetrics(
            overflows: frame.height > viewport.size.height, atEnd: frame.maxY <= viewport.size.height + Self.endSlack)
        }
      }
    }
  }

  // MARK: Header

  /// Who is asking, in the kit's domain chip, and the round close button. Both stay on screen.
  private var header: some View {
    HStack(spacing: Space.s3) {
      chip.frame(maxWidth: .infinity, alignment: .leading)
      IconButton(glyph: .close, label: model.outcome == .blocked ? Copy.close : Copy.reject) { model.reject() }
        .accessibilityIdentifier(model.outcome == .blocked ? "sign-close" : "sign-reject")
    }
    .padding(EdgeInsets(top: Space.s2, leading: Space.gutter, bottom: Space.s1, trailing: Space.s2))
  }

  private var verified: Bool {
    model.sheet.requester != nil && !model.sheet.codes.contains(Self.domainUnconfirmed)
  }

  private var chip: some View {
    let name = model.sheet.requester ?? Copy.wallet
    return HStack(spacing: Space.s2) {
      ZStack {
        RoundedRectangle(cornerRadius: Radius.xs, style: .continuous).fill(Palette.surface2)
        if let logo = verified ? model.sheet.requester.flatMap(DappLogo.forHost)?.image : nil {
          // The picture ships in the module and is picked by the checked domain; the app never supplies it.
          logo.resizable().scaledToFill().frame(width: Self.favSize, height: Self.favSize)
            .clipShape(RoundedRectangle(cornerRadius: Radius.xs, style: .continuous))
            .accessibilityHidden(true)
        } else {
          GlyphView(glyph: .link, color: Palette.textPrimary, size: Self.favIcon)
        }
      }
      .frame(width: Self.favSize, height: Self.favSize)
      // A look-alike domain differs by a letter, so the whole name is shown, never cut short.
      Text(name).kit(KitType.textBold).foregroundColor(Palette.textPrimary)
        .fixedSize(horizontal: false, vertical: true)
      if verified { GlyphView(glyph: .checkCircle, color: Palette.safe, size: Self.checkIcon) }
    }
    .padding(EdgeInsets(top: Space.s1, leading: Space.s1, bottom: Space.s1, trailing: Space.s3))
    .frame(minHeight: Self.chipHeight)
    .background(Capsule().fill(Palette.surface1))
    .accessibilityElement(children: .ignore)
    .accessibilityLabel([name, verified ? Copy.domainVerified : nil].compactMap { $0 }.joined(separator: ", "))
    .accessibilityIdentifier("sign-requester")
  }

  // MARK: Page

  private var page: some View {
    VStack(alignment: .leading, spacing: 0) {
      Text(SheetChecks.title(model.sheet)).kit(KitType.pageTitle).foregroundColor(Palette.textPrimary)
        .accessibilityAddTraits(.isHeader)
        .padding(.top, Space.s3).padding(.bottom, Space.s3_5)
      warnings
      bodyContent
      statusRow.padding(.top, Space.s5).padding(.bottom, Space.s2)
      ForEach(Array(model.checks.enumerated()), id: \.offset) { index, check in
        let resolved = index < model.landed
        CheckRow(status: resolved ? check.mark.status : .loading, title: check.title, value: resolved ? check.value : nil)
      }
      if model.showsPresenceHelp {
        Text(Copy.presenceHelp).kit(KitType.text).foregroundColor(Palette.warningText).padding(.top, Space.s3)
      }
      if let error = model.errorText {
        Text(error).kit(KitType.text).foregroundColor(Palette.dangerText).padding(.top, Space.s3)
      }
      controls.padding(.top, Space.s4)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  /// The eyes and one line that says how it came out, as the kit puts them above the checks.
  private var statusRow: some View {
    HStack(spacing: Space.s2_5) {
      GuardianView(mood: model.mood, width: Self.eyesWidth, height: Self.eyesHeight)
      Text(model.statusText).kit(KitType.status).foregroundColor(Palette.textSecondary)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityAddTraits(.isHeader)
        .accessibilityIdentifier("sign-badge")
    }
  }

  // MARK: Warnings

  /// Red first, then Caution; three at most, and the rest one tap away, never hidden.
  private var allWarnings: [SheetLine] { SheetFacts.warnings(model.sheet, deviceWarning: IntegrityCache.warns) }

  @ViewBuilder private var warnings: some View {
    let rows = allWarnings
    let shown = warningsExpanded ? rows : Array(rows.prefix(Self.maxPinned))
    ForEach(Array(shown.enumerated()), id: \.offset) { _, line in
      let red = line.severity == .red
      // A word and an icon accompany the colour, and a screen reader hears the word first.
      Banner(kind: red ? .danger : .warning, title: red ? Copy.blockedWord : Copy.checkWord, message: line.text)
        .padding(.bottom, Space.s2)
    }
    if rows.count > shown.count {
      Button(Copy.moreChecks(rows.count - shown.count)) { warningsExpanded = true }
        .buttonStyle(PillButtonStyle(kind: .secondary, size: .small, fills: false))
        .padding(.bottom, Space.s2)
    }
  }

  // MARK: Body

  @ViewBuilder private var bodyContent: some View {
    VStack(alignment: .leading, spacing: Space.s2) {
      if let transaction = model.sheet.transaction { transactionCard(transaction) }
      ForEach(Array(grantedApprovals.enumerated()), id: \.offset) { _, approval in
        Card {
          ListRow(
            title: Copy.approves, sub: approval.spender,
            value: approval.unlimited
              ? SheetFacts.unlimitedShown(approval.amount) : (approval.amount.map(SheetFacts.shown) ?? Copy.unreadable),
            valueColor: Palette.danger, lead: .key)
        }
      }
      if case let .reverted(reason?) = model.sheet.simulation {
        Banner(kind: .warning, title: Copy.simReverted, message: reason)
      }
      if let message = model.sheet.message { messageCard(message) }
      signingCard
      ForEach(Array(SheetFacts.infoLines(model.sheet).enumerated()), id: \.offset) { _, line in
        Text(line.text).kit(KitType.text).foregroundColor(Palette.textSecondary).padding(.leading, Space.s1)
      }
      if !detailRows.isEmpty { details }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  private var grantedApprovals: [SheetApproval] {
    if case let .success(_, approvals) = model.sheet.simulation { return approvals.filter(\.granted) }
    return []
  }

  /// What moves and where, as the kit's card rows. A verified simulation gives the amounts; with
  /// none, the exact amount still comes from the transaction itself. The party that receives the
  /// funds is a row of its own, in full.
  private func transactionCard(_ transaction: TransactionView) -> some View {
    let recipient = SheetFacts.recipient(model.sheet)
    let callsContract = transaction.transfer == nil && recipient != nil && !transaction.dataHex.isEmpty
    return Card {
      switch model.sheet.simulation {
      case let .success(deltas, approvals):
        if deltas.isEmpty && approvals.isEmpty { ListRow(title: Copy.nothingLeaves) }
        ForEach(Array(deltas.enumerated()), id: \.offset) { _, delta in deltaRow(delta) }
      default:
        ListRow(title: Copy.youSend, value: SheetFacts.shown(SheetFacts.headline(model.sheet) ?? transaction.value))
      }
      ListRow(
        title: callsContract ? Copy.contract : Copy.to, sub: recipient ?? Copy.contractCreation, lead: .link
      )
      .accessibilityIdentifier("sign-recipient")
      ListRow(
        title: Copy.network, sub: Copy.chainId(String(model.sheet.chainId)), value: model.sheet.chainName)
      ListRow(
        title: Copy.networkFee, sub: Copy.feePaidTo(model.sheet.chainName), value: transaction.feeCap.text,
        valueSub: Copy.feeAtMost, lead: .gas)
    }
  }

  /// A sign and a word come with the colour, so nothing depends on seeing green.
  private func deltaRow(_ delta: SheetAmount) -> some View {
    let leaves = delta.text.hasPrefix("−") || delta.text.hasPrefix("-")
    let shown = delta.readable ? SheetFacts.shown(delta) : "\(Copy.unreadable): \(delta.text)"
    let signed = leaves || !delta.readable ? shown : "+" + (shown.hasPrefix("+") ? String(shown.dropFirst()) : shown)
    return ListRow(
      title: leaves ? Copy.youSend : Copy.youGet, value: signed,
      valueColor: leaves ? Palette.textPrimary : Palette.safe)
  }

  private func messageCard(_ message: String) -> some View {
    let capped = message.count > Self.messageLimit && !messageExpanded
    return Card {
      VStack(alignment: .leading, spacing: Space.s1) {
        Text(Copy.message).kit(KitType.sectionHeading).foregroundColor(Palette.textSecondary)
        // The text comes from a site, so it is shown as plain text and nothing in it is a link.
        Text(verbatim: capped ? String(message.prefix(Self.messageLimit)) : message)
          .font(Typography.callout.font).foregroundColor(Palette.textPrimary)
        if capped {
          Button(Copy.showFullMessage) { messageExpanded = true }
            .buttonStyle(PillButtonStyle(kind: .ghost, size: .small, fills: false))
        }
      }
      .padding(.vertical, Space.s2_5)
      .frame(maxWidth: .infinity, alignment: .leading)
    }
  }

  /// Typed data, delegations and nested calls, with the exact values under each headline.
  @ViewBuilder private var signingCard: some View {
    let sections = SheetFacts.sections(model.sheet)
    if !sections.isEmpty {
      if model.sheet.typedData != nil { SectionHeading(label: Copy.signingWhat) }
      ForEach(Array(sections.enumerated()), id: \.offset) { _, section in sectionCard(section) }
      if model.sheet.typedData != nil {
        Text(Copy.typedCaption).kit(KitType.bannerBody).foregroundColor(Palette.textSecondary)
          .padding(.leading, Space.s1)
      }
    }
  }

  private func sectionCard(_ section: SheetSection) -> some View {
    let tint: Color = {
      switch section.tone {
      case .red: return Palette.danger
      case .caution: return Palette.textPrimary
      case .neutral: return Palette.textSecondary
      }
    }()
    return Card(fill: section.tone == .red ? Palette.dangerBackground : Palette.surface1) {
      VStack(alignment: .leading, spacing: Space.s2) {
        Text(section.title).kit(KitType.sectionTitle).foregroundColor(tint)
        if let body = section.body { Text(body).kit(KitType.text).foregroundColor(Palette.textSecondary) }
        ForEach(Array(section.rows.enumerated()), id: \.offset) { _, row in
          if row.value.isEmpty {
            Text(row.path).kit(KitType.text).foregroundColor(Palette.textPrimary)
          } else {
            detail(row.path, row.value)
          }
        }
      }
      .padding(.vertical, Space.s2_5)
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .accessibilityElement(children: .combine)
  }

  // MARK: Details

  /// Name and value of every row behind the toggle: the core's rows, the gas limit and the typed data.
  private var detailRows: [(name: String, value: String)] {
    var rows = SheetFacts.detailRows(model.sheet).map { row in
      (name: row.name, value: row.name == Copy.nonce ? Copy.nonceRead(row.value) : row.value)
    }
    if let transaction = model.sheet.transaction { rows.append((name: Copy.gasLimit, value: String(transaction.gasLimit))) }
    return rows + SheetFacts.typedDetailRows(model.sheet).map { (name: $0.path, value: $0.value) }
  }

  /// The kit's details toggle: a grey label with a chevron that turns, and the rows below it.
  private var details: some View {
    VStack(alignment: .leading, spacing: 0) {
      Button {
        withAnimation(reduceMotion ? nil : Motion.smooth) { detailsOpen.toggle() }
      } label: {
        HStack(spacing: Space.s1) {
          Text(Copy.details).kit(KitType.textBold).foregroundColor(Palette.textSecondary)
          GlyphView(glyph: .chevronDown, color: Palette.textSecondary, size: Self.chevron)
            .rotationEffect(.degrees(detailsOpen ? Self.halfTurn : 0))
        }
        .padding(.horizontal, Space.s1)
        .frame(minHeight: Size.touchMin)
        .contentShape(Rectangle())
      }
      .buttonStyle(PressStyle())
      // The state is carried by the selected trait, so no extra wording is needed.
      .accessibilityAddTraits(detailsOpen ? .isSelected : [])
      if detailsOpen {
        VStack(alignment: .leading, spacing: 0) {
          ForEach(Array(detailRows.enumerated()), id: \.offset) { _, row in detail(row.name, row.value) }
        }
        .transition(.opacity)
      }
    }
  }

  /// One line of the details: a grey label and the value on the right, wrapped and never cut.
  private func detail(_ name: String, _ value: String) -> some View {
    HStack(alignment: .top, spacing: Space.s3) {
      Text(name).kit(KitType.text).foregroundColor(Palette.textSecondary)
      Text(value).kit(KitType.text).monospacedDigit().foregroundColor(Palette.textPrimary)
        .multilineTextAlignment(.trailing).frame(maxWidth: .infinity, alignment: .trailing)
        .textSelection(.enabled)
    }
    .padding(.horizontal, Space.s1).padding(.vertical, Space.s2)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("\(name), \(value)")
  }

  // MARK: Control

  /// The control slot, at the end of the scroll. It waits, drawn but inactive, until the last
  /// check has landed.
  @ViewBuilder private var controls: some View {
    if model.checksPending {
      if case .control = model.step { holdControl(enabled: false) }
    } else if model.reviewPending {
      // Unavailable is a state VoiceOver announces, so the text stays readable at full strength.
      Button(Copy.scrollToReview) {}
        .buttonStyle(PillButtonStyle(kind: .secondary, glyph: .info))
        .disabled(true)
    } else {
      switch model.step {
      case .blocked:
        Banner(kind: .danger, title: Copy.signingBlocked, message: blockedReason)
      case .revertGate:
        Button(Copy.signAnyway) { model.signAnyway() }
          .buttonStyle(PillButtonStyle(kind: .dangerSoft))
          .accessibilityIdentifier("sign-anyway")
      case .acknowledge:
        Toggle(Copy.acknowledgeFailure, isOn: Binding(get: { acknowledged }, set: { value in
          acknowledged = value
          model.acknowledge(value)
        }))
        .kitStyle(Typography.callout).foregroundColor(Palette.textPrimary).tint(Palette.warning)
        .frame(minHeight: Size.touchMin)
      case let .control(gesture):
        control(gesture)
      case .presence, .signing:
        ProgressView(Copy.signing).foregroundColor(Palette.textSecondary).frame(minHeight: Size.buttonLg)
          .frame(maxWidth: .infinity)
      }
    }
  }

  /// The first red reason says why in the user's terms; the generic line covers the rest.
  private var blockedReason: String {
    SheetFacts.warnings(model.sheet).first { $0.severity == .red }?.text ?? Copy.blockedBody
  }

  /// White for a clear request; red and "Hold to sign anyway" when the checks could not be sure.
  private func holdControl(enabled: Bool) -> some View {
    let label: String
    if model.outcome == .guarded {
      label = Copy.guardedHold
    } else if model.danger {
      label = Copy.holdAnyway
    } else {
      label = Copy.holdToSign
    }
    return HoldButton(
      title: label, durationMillis: model.outcome.holdMillis, kind: model.danger ? .danger : .primary, enabled: enabled,
      onAssistiveSign: { model.signFromAction() }
    ) { model.holdCompleted() }
    .accessibilityIdentifier("sign-hold")
  }

  @ViewBuilder private func control(_ gesture: Gesture) -> some View {
    switch gesture {
    case .hold:
      holdControl(enabled: true)
    case .twoStepSign, .twoStepConfirm:
      // One button for both steps, so VoiceOver focus stays on it when its label changes.
      let armed = gesture == .twoStepConfirm
      Button(armed ? Copy.confirmSign : Copy.sign) { model.tap() }
        .buttonStyle(PillButtonStyle(kind: model.danger ? .danger : .primary))
        .accessibilityLabel(armed ? Copy.signArmed : Copy.sign)
        .accessibilityIdentifier("sign-confirm")
    }
  }
}
