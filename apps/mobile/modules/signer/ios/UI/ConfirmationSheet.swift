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
  @Published private(set) var sheet: SheetModel
  @Published private(set) var outcome: OutcomeKind
  /// Red and "Hold to sign anyway" when the checks could not be sure of the request.
  @Published private(set) var danger: Bool
  @Published private(set) var checks: [SheetCheck]
  /// The core's question and what the request does, or nil when this request has no question to ask.
  let options: IntentOptions?
  /// The chip being compared or last cleared, so the others can be dimmed.
  @Published private(set) var chosenChip: String?
  /// The decoy the core refused: grey and struck through until the user answers again.
  @Published private(set) var refusedChip: String?
  /// True while the chips can be tapped: before a pick, and again after a pick the core ruled out.
  @Published private(set) var chipsEnabled = true
  @Published private(set) var answerNote: AnswerNote?
  /// Asks the page to scroll something into view; the counter lets the same target be asked for twice.
  @Published private(set) var reveal: Reveal?
  @Published private(set) var step: SheetStep
  @Published private(set) var showsPresenceHelp = false
  @Published private(set) var errorText: String?
  @Published private(set) var reviewPending = false
  @Published private(set) var checksPending: Bool
  /// How many checks have landed; the rest are still scanning.
  @Published private(set) var landed = 0
  @Published private(set) var statusText: String
  @Published private(set) var mood = GuardianMood.idle

  struct Reveal: Equatable {
    enum Target { case note, control }
    let count: Int
    let target: Target
  }

  private var controller: SheetController
  private var reverted: Bool
  private let firstSheet: SheetModel
  private let firstOutcome: OutcomeKind
  private let firstReverted: Bool
  private var answer: IntentAnswer?
  /// True from the start until a pick is accepted; a refused decoy brings it back.
  private var pickOpen: Bool
  private let gate: IntentGate?
  private let compare: ((IntentChip) async -> ChoiceResult?)?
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
    prepared: Prepared, reverted: Bool, options: IntentOptions? = nil,
    compare: ((IntentChip) async -> ChoiceResult?)? = nil, confirm: @escaping () async -> PresenceResult,
    finish: @escaping (Bool) -> Void
  ) {
    sheet = prepared.sheet
    outcome = prepared.outcome
    danger = prepared.outcome == .caution || reverted
    self.reverted = reverted
    firstSheet = prepared.sheet
    firstOutcome = prepared.outcome
    firstReverted = reverted
    let asking = options != nil && prepared.outcome != .blocked
    self.options = asking ? options : nil
    pickOpen = asking
    gate = asking ? options.map { IntentGate(chips: $0.chips) } : nil
    self.compare = compare
    statusText = asking ? Copy.statusIntentAsk : Copy.statusChecking
    checks = Self.checks(
      prepared.sheet, outcome: prepared.outcome, options: asking ? options : nil, answer: nil)
    // Under reduced motion every answer is there at once, so nothing is waited for.
    let reduced = UIAccessibility.isReduceMotionEnabled
    controller = SheetController(
      outcome: prepared.outcome, reverted: reverted,
      twoStepInsteadOfHold: Announce.holdUnavailable, checksPending: !reduced && !asking, intentPending: asking)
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
    if pickOpen {
      // The question is open: the checks stay scanning until a pick is accepted.
      mood = .idle
    } else if controller.checksPending {
      mood = .scan
      landing = Task { @MainActor [weak self] in await self?.landChecks() }
    } else {
      landAll()
    }
  }

  /// The checks as the sheet shows them. The middle row is the core's "What it does" whenever a question is asked.
  private static func checks(
    _ sheet: SheetModel, outcome: OutcomeKind, options: IntentOptions?, answer: IntentAnswer?
  ) -> [SheetCheck] {
    let does = options.map { IntentAnswer.doesCheck($0, state: answer?.row ?? .open) }
    return SheetChecks.checks(sheet, outcome: outcome, deviceWarning: IntegrityCache.warns, does: does)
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
    let fallback = SheetChecks.status(outcome)
    statusText = answer?.status(fallback: fallback) ?? fallback
    switch outcome {
    case .blocked: mood = .alarm
    case .guarded: mood = .warn
    case .safe, .caution: mood = danger ? .warn : .happy
    }
    controller.checksShown()
    sync()
    // The screen change is posted when the sheet is presented; this says how the review came out.
    Announce.say(statusText)
    // The control that just arrived is the next thing to do, so it must not sit below the fold.
    if case .control = controller.step { askToReveal(.control) }
  }

  private func askToReveal(_ target: Reveal.Target) {
    reveal = Reveal(count: (reveal?.count ?? 0) + 1, target: target)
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

  /// A chip was tapped. The core compares it; nothing is cleared by the tap itself.
  func pick(_ chip: IntentChip) {
    guard let gate, let compare, gate.pick(chip.id) else { return }
    chosenChip = chip.id
    refusedChip = nil
    chipsEnabled = false
    answerNote = nil
    errorText = nil
    statusText = Copy.statusChecking
    Task { @MainActor in
      guard let result = await compare(chip) else {
        gate.compareFailed()
        chosenChip = nil
        chipsEnabled = true
        statusText = Copy.statusIntentAsk
        errorText = Copy.signFailed
        Announce.say(Copy.signFailed)
        return
      }
      gate.compared(blocked: result.blocked)
      answered(chip, result)
    }
  }

  /// The core's verdict on a pick, drawn in the same sheet. A decoy is struck and the question stays
  /// open with nothing to sign. Any other pick locks the chips and runs the checks again, and the
  /// control the core's outcome calls for arrives once the last one has landed, red when the core
  /// asked for a hold or the user was not sure.
  private func answered(_ chip: IntentChip, _ result: ChoiceResult) {
    guard let options else { return }
    let verdict = IntentAnswer.of(options, chip: chip, result: result)
    answer = verdict
    answerNote = verdict.note
    switch verdict {
    case .wrong:
      askAgain(chip, verdict)
      return
    case .said, .unsure, .refused:
      break
    }
    pickOpen = false
    var model = result.prepared.sheet
    model.intentResult = result.status
    sheet = model
    outcome = result.prepared.outcome
    reverted = false
    if case .reverted = model.simulation { reverted = true }
    // Not being sure never gets an easier control than the red hold.
    var unsure = false
    if case .unsure = verdict { unsure = true }
    danger = outcome == .caution || reverted || result.holdRequired || unsure
    let reduced = UIAccessibility.isReduceMotionEnabled
    controller = SheetController(
      outcome: outcome, reverted: reverted, twoStepInsteadOfHold: Announce.holdUnavailable, checksPending: !reduced)
    chipsEnabled = result.blocked
    chosenChip = result.blocked ? nil : chip.id
    checks = Self.checks(model, outcome: outcome, options: options, answer: verdict)
    landed = 0
    sync()
    landing?.cancel()
    if controller.checksPending {
      mood = .scan
      landing = Task { @MainActor [weak self] in await self?.landChecks() }
    } else {
      landAll()
    }
  }

  /// A refused decoy: the sheet goes back to the question it first asked, with the chip struck and nothing to sign.
  private func askAgain(_ chip: IntentChip, _ verdict: IntentAnswer) {
    pickOpen = true
    landing?.cancel()
    sheet = firstSheet
    outcome = firstOutcome
    reverted = firstReverted
    danger = false
    controller = SheetController(
      outcome: outcome, reverted: reverted, twoStepInsteadOfHold: Announce.holdUnavailable, checksPending: false,
      intentPending: true)
    chipsEnabled = true
    chosenChip = nil
    refusedChip = chip.id
    checks = Self.checks(firstSheet, outcome: firstOutcome, options: options, answer: nil)
    landed = 0
    statusText = verdict.status(fallback: Copy.statusIntentAsk)
    mood = .warn
    Haptics.error()
    sync()
    if let text = verdict.note?.text { Announce.say(text) }
    askToReveal(.note)
  }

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

private enum RevealID: Hashable { case status, control }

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
  private static let noteIcon: CGFloat = 16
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
        ScrollViewReader { scroller in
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
          .onReceive(model.$reveal.compactMap { $0 }) { reveal in
            // The red line, or the control that just arrived, must not sit below the fold or the home indicator.
            let id: RevealID = reveal.target == .note ? .status : .control
            withAnimation(reduceMotion ? nil : Motion.smooth) { scroller.scrollTo(id, anchor: .bottom) }
          }
        }
      }
    }
  }

  // MARK: Header

  /// Who is asking, in the kit's domain chip, and the round close button. Both stay on screen.
  private var header: some View {
    HStack(spacing: Space.s3) {
      chip.frame(maxWidth: .infinity, alignment: .leading)
      IconButton(glyph: .close, label: SheetChecks.closeLabel(model.outcome)) { model.reject() }
        .accessibilityIdentifier(SheetChecks.closeIdentifier(model.outcome))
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

  /// The kit's quiet line under the title: which wallet signs. The whole address is in the details.
  private var fromLine: some View {
    Text(Copy.fromLine(SheetFacts.fromRow(model.sheet))).kit(KitType.text).foregroundColor(Palette.textSecondary)
      .accessibilityIdentifier("sign-from")
  }

  private var page: some View {
    VStack(alignment: .leading, spacing: 0) {
      Text(SheetChecks.title(model.sheet)).kit(KitType.pageTitle).foregroundColor(Palette.textPrimary)
        .accessibilityAddTraits(.isHeader)
        .padding(.top, Space.s3).padding(.bottom, Space.s3_5)
      if !model.sheet.from.isEmpty { fromLine.padding(.bottom, Space.s3_5) }
      warnings
      bodyContent
      if let options = model.options { chipsSection(options.chips).padding(.top, Space.s5) }
      if let note = model.answerNote { noteRow(note).padding(.top, Space.s3) }
      statusRow.padding(.top, Space.s5).padding(.bottom, Space.s2).id(RevealID.status)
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
      controls.padding(.top, Space.s4).id(RevealID.control)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  /// The line under the chips. An icon and the words carry the tone with the colour.
  private func noteRow(_ note: AnswerNote) -> some View {
    let color: Color
    switch note.tone {
    case .neutral: color = Palette.textSecondary
    case .danger: color = Palette.danger
    case .warning: color = Palette.warning
    }
    return HStack(alignment: .top, spacing: Space.s2) {
      GlyphView(glyph: note.tone == .neutral ? .check : .alert, color: color, size: Self.noteIcon)
        .padding(.top, Space.s0_5)
      Text(note.text).kit(KitType.text).foregroundColor(color)
        .fixedSize(horizontal: false, vertical: true)
    }
    .accessibilityElement(children: .combine)
    .accessibilityIdentifier("intent-note")
  }

  /// The kit's question, with the core's answers as chips in the order the core gave them.
  private func chipsSection(_ chips: [IntentChip]) -> some View {
    VStack(alignment: .leading, spacing: Space.s2) {
      Text(Copy.intentAsk).kit(KitType.sectionTitle).foregroundColor(Palette.textPrimary)
        .accessibilityAddTraits(.isHeader)
      // The chip is drawn 38 high inside a full touch target, so the row gap is trimmed to keep the kit's 8 between chips.
      FlowLayout(spacing: Space.s2, lineSpacing: Space.s2 - (Size.touchMin - IntentChipStyle.visualHeight)) {
        ForEach(chips, id: \.id) { chip in
          Button(chip.label) { model.pick(chip) }
            .buttonStyle(IntentChipStyle(look: look(of: chip)))
            .disabled(!model.chipsEnabled)
            .opacity(model.chipsEnabled || model.chosenChip == chip.id ? 1 : 0.45)
            .accessibilityIdentifier("intent-chip-\(chip.id)")
        }
      }
    }
  }

  private func look(of chip: IntentChip) -> ChipLook {
    if model.refusedChip == chip.id { return .refused }
    return model.chosenChip == chip.id ? .selected : .rest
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
      if let grant = SheetFacts.grantCard(model.sheet) {
        grantCard(grant)
      } else if let transaction = model.sheet.transaction {
        transactionCard(transaction)
      }
      ForEach(Array(grantedApprovals.enumerated()), id: \.offset) { _, approval in
        Card {
          ListRow(
            title: Copy.approves, sub: IntentText.short(approval.spender),
            value: approval.unlimited
              ? SheetFacts.unlimitedShown(approval.amount) : (approval.amount.map(SheetFacts.shown) ?? Copy.unreadable),
            valueColor: Palette.danger, lead: .key)
          AddressBlock(address: approval.spender).padding(.bottom, Space.s2_5)
        }
      }
      if case let .reverted(reason?) = model.sheet.simulation {
        Banner(kind: .warning, title: Copy.simReverted, message: reason)
      }
      if let message = model.sheet.message { messageCard(message) }
      signingCard
      ForEach(Array(SheetFacts.summaryLines(model.sheet).enumerated()), id: \.offset) { _, line in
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
  /// funds is a row of its own, in the short form; the whole address is in the details.
  private func transactionCard(_ transaction: TransactionView) -> some View {
    let recipient = SheetFacts.recipient(model.sheet)
    let callsContract = transaction.transfer == nil && recipient != nil && !transaction.dataHex.isEmpty
    return Card {
      switch model.sheet.simulation {
      case let .success(deltas, approvals):
        if deltas.isEmpty && approvals.isEmpty { ListRow(title: Copy.nothingLeaves) }
        ForEach(Array(deltas.enumerated()), id: \.offset) { _, delta in deltaRow(delta) }
      default:
        ListRow(
          title: Copy.youSend, sub: SheetFacts.recipientShort(model.sheet).map(Copy.sendTo),
          value: SheetFacts.shown(SheetFacts.headline(model.sheet) ?? transaction.value), lead: .send)
      }
      ListRow(
        title: callsContract ? Copy.contract : Copy.to, sub: SheetFacts.contractNote(model.sheet), value: SheetFacts.recipientShort(model.sheet) ?? Copy.contractCreation,
        valueSub: model.sheet.chainName, lead: .link
      )
      .accessibilityIdentifier("sign-recipient")
      ForEach(SheetFacts.cardAddresses(model.sheet).filter { $0.role == .recipient }, id: \.address) { shown in
        AddressBlock(address: shown.address).padding(.bottom, Space.s2_5)
      }
      ListRow(
        title: Copy.networkFee, sub: Copy.feePaidTo(model.sheet.chainName),
        value: SheetFacts.feeBrief(model.sheet) ?? transaction.feeCap.text, valueSub: Copy.feeAtMost, lead: .gas)
    }
  }

  /// The kit's operator card: who can move what, for how long, and that nothing leaves now.
  private func grantCard(_ grant: GrantCard) -> some View {
    Card {
      ListRow(title: grant.title, sub: grant.collection, value: grant.scope, valueSub: grant.lasts, lead: .image)
      if grant.leavesNothing { ListRow(title: Copy.leavesNow, value: Copy.nothing, lead: .send) }
      if let name = grant.verifiedOperator {
        ListRow(title: Copy.contract, sub: Copy.verifiedName(name), value: grant.operatorShort, valueSub: grant.chainName, lead: .link)
      }
      ForEach(SheetFacts.cardAddresses(model.sheet).filter { $0.role == .operatorGrant }, id: \.address) { shown in
        AddressBlock(address: shown.address).padding(.bottom, Space.s2_5)
      }
    }
    .accessibilityIdentifier("sign-grant")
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
    var rows = SheetFacts.grantDetailRows(model.sheet).map { (name: $0.path, value: $0.value) }
    rows += SheetFacts.detailRows(model.sheet).map { row in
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
  @ViewBuilder private func detailLayout(_ name: String, _ value: String) -> some View {
    // A value of several lines, such as a call's arguments, goes under its name at full width.
    if value.contains("\n") {
      VStack(alignment: .leading, spacing: Space.s1) {
        Text(name).kit(KitType.text).foregroundColor(Palette.textSecondary)
        Text(value).kit(KitType.text).monospacedDigit().foregroundColor(Palette.textPrimary)
          .frame(maxWidth: .infinity, alignment: .leading)
          .textSelection(.enabled)
      }
    } else {
      HStack(alignment: .top, spacing: Space.s3) {
        Text(name).kit(KitType.text).foregroundColor(Palette.textSecondary)
        Text(value).kit(KitType.text).monospacedDigit().foregroundColor(Palette.textPrimary)
          .multilineTextAlignment(.trailing).frame(maxWidth: .infinity, alignment: .trailing)
          .textSelection(.enabled)
      }
    }
  }

  private func detail(_ name: String, _ value: String) -> some View {
    detailLayout(name, value)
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
    } else if model.reviewPending, model.step != .intent {
      // Unavailable is a state VoiceOver announces, so the text stays readable at full strength.
      Button(Copy.scrollToReview) {}
        .buttonStyle(PillButtonStyle(kind: .secondary, glyph: .info))
        .disabled(true)
    } else {
      switch model.step {
      case .intent:
        // Nothing is offered until a pick is accepted, but the room is kept so the sheet does not jump when it arrives.
        Color.clear.frame(height: Size.buttonLg).accessibilityHidden(true)
      case .blocked:
        Banner(kind: .danger, title: Copy.signingBlocked, message: Copy.blockedBody)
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
