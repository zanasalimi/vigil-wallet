import SwiftUI

enum PresenceResult: Equatable {
  case signed
  case cancelled
  /// The core refused the confirmation because what it rebuilt differs from what was shown.
  case stale
  case failed
}

/// State behind the confirmation sheet. Every friction rule lives in `SheetController`; this
/// class only moves its steps into SwiftUI and runs the presence round trip.
final class ConfirmationSheetModel: ObservableObject {
  let sheet: SheetModel
  let outcome: OutcomeKind
  @Published private(set) var step: SheetStep
  @Published private(set) var showsPresenceHelp = false
  @Published private(set) var errorText: String?
  @Published private(set) var reviewPending = false

  var outcomeLabel: String {
    switch outcome {
    case .safe: return Copy.badgeSafe
    case .caution: return Copy.badgeCaution
    case .guarded: return Copy.badgeGuarded
    case .blocked: return Copy.badgeBlocked
    }
  }

  private let controller: SheetController
  private let confirm: () async -> PresenceResult
  private let finish: (Bool) -> Void
  private var observers: [NSObjectProtocol] = []
  private var expiry: Task<Void, Never>?

  /// `finish(true)` after a signature, `finish(false)` for reject, close or a stale check.
  init(
    prepared: Prepared, reverted: Bool, confirm: @escaping () async -> PresenceResult,
    finish: @escaping (Bool) -> Void
  ) {
    sheet = prepared.sheet
    outcome = prepared.outcome
    controller = SheetController(
      outcome: prepared.outcome, reverted: reverted,
      twoStepInsteadOfHold: Announce.holdUnavailable)
    step = controller.step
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
  }

  private func sync() {
    let wasArmed = step == .control(.twoStepConfirm)
    step = controller.step
    let armed = step == .control(.twoStepConfirm)
    if armed != wasArmed { armedChanged(armed) }
    showsPresenceHelp = controller.showsPresenceHelp
    reviewPending = controller.reviewPending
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

/// A fraction of the screen, so the warnings never push the control out of reach at large type.
private let pinnedMaxHeightFraction: CGFloat = 0.4

struct ConfirmationSheetView: View {
  @ObservedObject var model: ConfirmationSheetModel
  @StateObject private var capture = CaptureMonitor()
  @State private var detailsOpen = false
  @State private var acknowledged = false
  @State private var warningsExpanded = false
  @State private var typedDetailsOpen = false

  var body: some View {
    ZStack {
      Palette.sheet.ignoresSafeArea()
      if capture.isCaptured {
        Text(Copy.recordingHidden).font(.callout).foregroundColor(Palette.textSecondary).padding(Space.s6)
          .multilineTextAlignment(.center)
      } else {
        content
      }
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("sign-sheet")
    .onAppear {
      switch model.outcome {
      case .caution, .guarded: Haptics.warning()
      case .blocked: Haptics.error()
      case .safe: break
      }
      // The screen change is posted when the sheet is presented; this says how the review came out.
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { Announce.say(model.outcomeLabel) }
    }
  }

  private var content: some View {
    VStack(spacing: 0) {
      ScrollView { pinned }
        .frame(maxHeight: UIScreen.main.bounds.height * pinnedMaxHeightFraction)
        .fixedSize(horizontal: false, vertical: true)
      Divider().background(Palette.hairline)
      GeometryReader { viewport in
        ScrollView {
          scrolling.padding(Space.gutter)
            .background(
              GeometryReader { content in
                Color.clear.preference(key: ContentFrameKey.self, value: content.frame(in: .named(scrollSpace)))
              })
        }
        .coordinateSpace(name: scrollSpace)
        .onPreferenceChange(ContentFrameKey.self) { frame in
          model.scrollMetrics(overflows: frame.height > viewport.size.height, atEnd: frame.maxY <= viewport.size.height + 4)
        }
      }
      Divider().background(Palette.hairline)
      controls.padding(Space.gutter)
    }
  }

  // MARK: Pinned

  private var pinned: some View {
    VStack(alignment: .leading, spacing: Space.s3) {
      HStack {
        VStack(alignment: .leading, spacing: Space.s1) {
          Text(model.sheet.requester ?? Copy.wallet).font(.headline).foregroundColor(Palette.textPrimary)
            .accessibilityIdentifier("sign-requester")
          Text("\(model.sheet.chainName) · \(String(model.sheet.chainId))").font(.footnote)
            .foregroundColor(Palette.textSecondary)
        }
        Spacer()
        badge
      }
      ForEach(Array(shownWarnings.enumerated()), id: \.offset) { _, line in warning(line) }
      if hiddenWarnings > 0 {
        Button(Copy.moreChecks(hiddenWarnings)) { warningsExpanded = true }
          .font(.callout).foregroundColor(Palette.textSecondary).frame(minHeight: Size.touchMin)
      }
      if model.sheet.transaction != nil { recipientBlock }
    }
    .padding(Space.gutter)
  }

  /// Who receives the funds, in full and above the fold; the details toggle must never hide it.
  private var recipientBlock: some View {
    VStack(alignment: .leading, spacing: Space.s1) {
      Text(Copy.to).font(.caption).foregroundColor(Palette.textSecondary)
      Text(SheetFacts.recipient(model.sheet) ?? Copy.contractCreation).font(.callout.monospaced().weight(.semibold))
        .foregroundColor(Palette.textPrimary).textSelection(.enabled)
    }
    .accessibilityElement(children: .combine)
  }

  /// Red first, then Caution; three rows at most, and the rest one tap away, never hidden.
  private var shownWarnings: [SheetLine] {
    let rows = SheetFacts.warnings(model.sheet, deviceWarning: IntegrityCache.warns)
    return warningsExpanded ? rows : Array(rows.prefix(Self.maxPinned))
  }

  private var hiddenWarnings: Int {
    SheetFacts.warnings(model.sheet, deviceWarning: IntegrityCache.warns).count - shownWarnings.count
  }

  private static let maxPinned = 3

  private var badge: some View {
    let (text, icon, colour, background): (String, String, Color, Color) = {
      switch model.outcome {
      case .safe: return (Copy.badgeSafe, "checkmark.shield", Palette.safe, Palette.safeBackground)
      case .caution: return (Copy.badgeCaution, "exclamationmark.triangle", Palette.warning, Palette.warningBackground)
      case .guarded: return (Copy.badgeGuarded, "exclamationmark.triangle", Palette.warning, Palette.warningBackground)
      case .blocked: return (Copy.badgeBlocked, "xmark.octagon", Palette.danger, Palette.dangerBackground)
      }
    }()
    // The icon and the word carry the state; the colour only reinforces them.
    return Label(text, systemImage: icon).font(.footnote.weight(.semibold)).foregroundColor(colour)
      .padding(.horizontal, Space.s3).frame(minHeight: Space.s8)
      .background(background).clipShape(Capsule())
      // Read as the word alone, and a heading to jump to; the icon is decoration.
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(text)
      .accessibilityAddTraits(.isHeader)
      .accessibilityIdentifier("sign-badge")
  }

  /// A word and a glyph accompany the colour, and a screen reader hears the word first.
  private func warning(_ line: SheetLine) -> some View {
    let red = line.severity == .red
    let colour = red ? Palette.danger : Palette.warning
    return HStack(alignment: .top, spacing: Space.s2) {
      Image(systemName: red ? "xmark.octagon" : "exclamationmark.triangle").foregroundColor(colour)
      Text(line.text).font(.callout).foregroundColor(Palette.textPrimary)
      Spacer(minLength: 0)
    }
    .padding(Space.s3)
    .background(red ? Palette.dangerBackground : Palette.warningBackground)
    .clipShape(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous))
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("\(red ? Copy.blockedWord : Copy.checkWord). \(line.text)")
  }

  // MARK: Scrolling

  private var scrolling: some View {
    VStack(alignment: .leading, spacing: Space.sectionGap) {
      if let check = SheetFacts.intentCheck(model.sheet) { intentBlock(check) }
      ForEach(Array(SheetFacts.infoLines(model.sheet).enumerated()), id: \.offset) { _, line in
        Text(line.text).font(.callout).foregroundColor(Palette.textSecondary)
      }
      if let message = model.sheet.message { messageBlock(message) }
      signingCard
      simulation
      headline
      details
      typedDetails
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  /// The user's own answer and how the request compares with it. A word and a glyph carry the result.
  private func intentBlock(_ check: IntentCheck) -> some View {
    let label: String
    switch check.status {
    case .matches: label = Copy.intentMatches
    case .mismatch: label = Copy.intentMismatch
    case .unsure: label = Copy.intentUnsure
    case .changed: label = Copy.intentChanged
    case .unavailable: label = Copy.intentUnavailable
    }
    let status: CheckStatus = check.status == .matches ? .pass : (check.status == .mismatch ? .fail : .warn)
    return card {
      Text("\(Copy.intentSaid): \(check.said)").foregroundColor(Palette.textPrimary)
      CheckRow(status: status, title: label, value: check.detail)
    }
  }

  /// Typed data, delegations and nested calls, with the exact values under each headline.
  @ViewBuilder private var signingCard: some View {
    let sections = SheetFacts.sections(model.sheet)
    if !sections.isEmpty {
      VStack(alignment: .leading, spacing: Space.s2) {
        if model.sheet.typedData != nil {
          Text(Copy.signingWhat).font(.footnote.weight(.semibold)).foregroundColor(Palette.textSecondary)
        }
        ForEach(Array(sections.enumerated()), id: \.offset) { _, section in sectionCard(section) }
        if model.sheet.typedData != nil {
          Text(Copy.typedCaption).font(.footnote).foregroundColor(Palette.textSecondary)
        }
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
    return VStack(alignment: .leading, spacing: Space.s2) {
      Text(section.title).font(.body.weight(.semibold)).foregroundColor(tint)
      if let body = section.body { Text(body).font(.callout).foregroundColor(Palette.textSecondary) }
      ForEach(Array(section.rows.enumerated()), id: \.offset) { _, row in
        if row.value.isEmpty {
          Text(row.path).font(.footnote.monospaced()).foregroundColor(Palette.textPrimary)
        } else {
          detail(row.path, row.value)
        }
      }
    }
    .padding(Space.s4).frame(maxWidth: .infinity, alignment: .leading)
    .background(section.tone == .red ? Palette.dangerBackground : Palette.surface1)
    .clipShape(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
    .accessibilityElement(children: .combine)
  }

  @ViewBuilder private var typedDetails: some View {
    let rows = SheetFacts.typedDetailRows(model.sheet)
    if !rows.isEmpty {
      DisclosureGroup(Copy.details, isExpanded: $typedDetailsOpen) {
        VStack(alignment: .leading, spacing: Space.s2) {
          ForEach(Array(rows.enumerated()), id: \.offset) { _, row in detail(row.path, row.value) }
        }
        .padding(.top, Space.s2)
      }
      .foregroundColor(Palette.textSecondary)
    }
  }

  private func messageBlock(_ message: String) -> some View {
    VStack(alignment: .leading, spacing: Space.s2) {
      Text(Copy.youSign).font(.footnote).foregroundColor(Palette.textSecondary)
      // The text comes from a site, so it is shown as plain text and nothing in it is a link.
      Text(verbatim: message).font(.body).foregroundColor(Palette.textPrimary)
        .padding(Space.s3).frame(maxWidth: .infinity, alignment: .leading)
        .background(Palette.surface1)
        .clipShape(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous))
    }
  }

  @ViewBuilder private var simulation: some View {
    switch model.sheet.simulation {
    case let .success(deltas, approvals):
      card {
        Text(Copy.predictedHeader).font(.caption).foregroundColor(Palette.textSecondary)
        if deltas.isEmpty && approvals.isEmpty {
          Text(Copy.nothingLeaves).foregroundColor(Palette.textPrimary)
        }
        ForEach(Array(deltas.enumerated()), id: \.offset) { _, delta in deltaRow(delta) }
        ForEach(Array(approvals.enumerated()), id: \.offset) { _, approval in approvalRow(approval) }
      }
    case let .reverted(reason):
      card {
        Text(reason ?? Copy.reasonCopy["simulation_reverted"] ?? "").foregroundColor(Palette.textPrimary)
      }
    case .failed, .none:
      EmptyView()
    }
  }

  /// With no verified check the exact amount still comes from the transaction itself.
  @ViewBuilder private var headline: some View {
    if let amount = SheetFacts.headline(model.sheet) {
      switch model.sheet.simulation {
      case .failed, .none:
        card { Text(SheetFacts.shown(amount)).font(.headline).monospacedDigit().foregroundColor(Palette.textPrimary) }
      default:
        EmptyView()
      }
    }
  }

  private func card<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
    VStack(alignment: .leading, spacing: Space.s2) { content() }
      .font(.body)
      .padding(Space.s4).frame(maxWidth: .infinity, alignment: .leading)
      .background(Palette.surface1)
      .clipShape(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
  }

  private func deltaRow(_ delta: SheetAmount) -> some View {
    let leaving = delta.text.hasPrefix("−") || delta.text.hasPrefix("-")
    return HStack(spacing: Space.s2) {
      Image(systemName: leaving ? "minus.circle" : "plus.circle")
      Text(delta.readable ? SheetFacts.shown(delta) : "\(Copy.unreadable): \(delta.text)")
        .monospacedDigit()
      Spacer(minLength: 0)
    }
    .foregroundColor(leaving ? Palette.textPrimary : Palette.safe)
    .accessibilityElement(children: .combine)
  }

  private func approvalRow(_ approval: SheetApproval) -> some View {
    VStack(alignment: .leading, spacing: Space.s1) {
      Label(approval.granted ? "Approves a spender" : "Revokes a spender", systemImage: "exclamationmark.triangle")
        .foregroundColor(approval.granted ? Palette.danger : Palette.textPrimary)
      Text(approval.spender).font(.footnote.monospaced()).foregroundColor(Palette.textSecondary)
      Text(approval.unlimited ? SheetFacts.unlimitedShown(approval.amount) : (approval.amount.map(SheetFacts.shown) ?? ""))
        .foregroundColor(approval.unlimited ? Palette.danger : Palette.textPrimary)
    }
    .accessibilityElement(children: .combine)
  }

  private var details: some View {
    DisclosureGroup(Copy.details, isExpanded: $detailsOpen) {
      VStack(alignment: .leading, spacing: Space.s2) {
        ForEach(Array(SheetFacts.detailRows(model.sheet).enumerated()), id: \.offset) { _, row in
          detail(row.name, row.value)
        }
      }
      .padding(.top, Space.s2)
    }
    .foregroundColor(Palette.textSecondary)
  }

  private func detail(_ name: String, _ value: String) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      Text(name).font(.caption).foregroundColor(Palette.textSecondary)
      Text(value).font(.footnote.monospaced()).foregroundColor(Palette.textPrimary)
        .textSelection(.enabled)
    }
    .accessibilityElement(children: .combine)
  }

  // MARK: Controls

  @ViewBuilder private var controls: some View {
    VStack(spacing: Space.s2) {
      if model.showsPresenceHelp {
        Text(Copy.presenceHelp).font(.footnote).foregroundColor(Palette.warning).multilineTextAlignment(.center)
      }
      if let error = model.errorText {
        Text(error).font(.footnote).foregroundColor(Palette.danger).multilineTextAlignment(.center)
      }
      switch model.step {
      case .blocked:
        Banner(kind: .danger, title: Copy.signingBlocked, message: Copy.blockedBody)
        Button(Copy.close) { model.reject() }.buttonStyle(FilledButtonStyle(kind: .secondary))
          .accessibilityIdentifier("sign-close")
      case .revertGate:
        Button(Copy.signAnyway) { model.signAnyway() }.buttonStyle(GhostButtonStyle())
          .accessibilityIdentifier("sign-anyway")
        rejectButton
      case .acknowledge:
        Toggle(Copy.acknowledgeFailure, isOn: Binding(get: { acknowledged }, set: { value in
          acknowledged = value
          model.acknowledge(value)
        }))
        .font(.callout).foregroundColor(Palette.textPrimary)
        rejectButton
      case let .control(gesture):
        if model.reviewPending {
          // Unavailable is a state VoiceOver announces, so the text stays readable at full strength.
          Button {
          } label: {
            Label(Copy.scrollToReview, systemImage: "info.circle")
              .font(.body.weight(.semibold)).foregroundColor(Palette.textSecondary)
              .frame(maxWidth: .infinity, minHeight: Size.buttonLg).background(Palette.surface1)
              .clipShape(RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
          }
          .disabled(true)
        } else {
          control(gesture)
        }
        rejectButton
      case .presence, .signing:
        ProgressView(Copy.signing).foregroundColor(Palette.textSecondary).frame(minHeight: Size.buttonLg)
      }
    }
  }

  private var rejectButton: some View {
    Button(Copy.reject) { model.reject() }.buttonStyle(GhostButtonStyle())
      .accessibilityIdentifier("sign-reject")
  }

  @ViewBuilder private func control(_ gesture: Gesture) -> some View {
    switch gesture {
    case .tap:
      Button(Copy.sign) { model.tap() }.buttonStyle(FilledButtonStyle(kind: .confirm))
        .accessibilityIdentifier("sign-confirm")
    case .hold:
      HoldButton(
        title: model.outcome == .guarded ? Copy.guardedHold : Copy.holdToSign,
        durationMillis: model.outcome.holdMillis,
        onAssistiveSign: { model.signFromAction() }
      ) { model.holdCompleted() }
      .accessibilityIdentifier("sign-hold")
    case .twoStepSign, .twoStepConfirm:
      // One button for both steps, so VoiceOver focus stays on it when its label changes.
      let armed = gesture == .twoStepConfirm
      Button(armed ? Copy.confirmSign : Copy.sign) { model.tap() }
        .buttonStyle(FilledButtonStyle(kind: armed ? .confirm : .secondary))
        .accessibilityLabel(armed ? Copy.signArmed : Copy.sign)
        .accessibilityIdentifier("sign-confirm")
    }
  }
}
