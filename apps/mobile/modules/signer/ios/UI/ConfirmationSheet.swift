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

  private let controller: SheetController
  private let confirm: () async -> PresenceResult
  private let finish: (Bool) -> Void

  /// `finish(true)` after a signature, `finish(false)` for reject, close or a stale check.
  init(
    prepared: Prepared, reverted: Bool, confirm: @escaping () async -> PresenceResult,
    finish: @escaping (Bool) -> Void
  ) {
    sheet = prepared.sheet
    outcome = prepared.outcome
    controller = SheetController(
      outcome: prepared.outcome, reverted: reverted,
      twoStepInsteadOfHold: UIAccessibility.isVoiceOverRunning)
    step = controller.step
    self.confirm = confirm
    self.finish = finish
  }

  private func sync() {
    step = controller.step
    showsPresenceHelp = controller.showsPresenceHelp
  }

  func tap() { if controller.tap() { requestPresence() } else { sync() } }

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
        finish(true)
      case .cancelled:
        controller.presenceCancelled()
        sync()
      case .failed:
        controller.presenceCancelled()
        errorText = Copy.signFailed
        sync()
      case .stale:
        finish(false)
      }
    }
  }
}

/// A fraction of the screen, so the warnings never push the control out of reach at large type.
private let pinnedMaxHeightFraction: CGFloat = 0.4

struct ConfirmationSheetView: View {
  @ObservedObject var model: ConfirmationSheetModel
  @StateObject private var capture = CaptureMonitor()
  @State private var detailsOpen = false
  @State private var acknowledged = false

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
    .onAppear {
      switch model.outcome {
      case .caution: Haptics.warning()
      case .blocked: Haptics.error()
      case .safe: break
      }
    }
  }

  private var content: some View {
    VStack(spacing: 0) {
      ScrollView { pinned }
        .frame(maxHeight: UIScreen.main.bounds.height * pinnedMaxHeightFraction)
        .fixedSize(horizontal: false, vertical: true)
      Divider().background(Palette.hairline)
      ScrollView { scrolling.padding(Space.gutter) }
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
          Text("\(model.sheet.chainName) · \(String(model.sheet.chainId))").font(.footnote)
            .foregroundColor(Palette.textSecondary)
        }
        Spacer()
        badge
      }
      ForEach(Array(warnings.enumerated()), id: \.offset) { _, line in warning(line) }
      if model.sheet.transaction != nil { recipientBlock }
    }
    .padding(Space.gutter)
  }

  /// Who receives the funds, in full and above the fold; the details toggle must never hide it.
  private var recipientBlock: some View {
    VStack(alignment: .leading, spacing: Space.s1) {
      Text("To").font(.caption).foregroundColor(Palette.textTertiary)
      Text(SheetFacts.recipient(model.sheet) ?? "New contract").font(.callout.monospaced().weight(.semibold))
        .foregroundColor(Palette.textPrimary).textSelection(.enabled)
    }
    .accessibilityElement(children: .combine)
  }

  private var warnings: [SheetLine] {
    model.sheet.lines.filter { $0.severity != .info }
  }

  private var badge: some View {
    let (text, icon, colour, background): (String, String, Color, Color) = {
      switch model.outcome {
      case .safe: return (Copy.badgeSafe, "checkmark.shield", Palette.safe, Palette.safeBackground)
      case .caution: return (Copy.badgeCaution, "exclamationmark.triangle", Palette.warning, Palette.warningBackground)
      case .blocked: return (Copy.badgeBlocked, "xmark.octagon", Palette.danger, Palette.dangerBackground)
      }
    }()
    // The icon and the word carry the state; the colour only reinforces them.
    return Label(text, systemImage: icon).font(.footnote.weight(.semibold)).foregroundColor(colour)
      .padding(.horizontal, Space.s3).frame(minHeight: Space.s8)
      .background(background).clipShape(Capsule())
      .accessibilityElement(children: .combine)
  }

  private func warning(_ line: SheetLine) -> some View {
    let colour = line.severity == .red ? Palette.danger : Palette.warning
    return HStack(alignment: .top, spacing: Space.s2) {
      Image(systemName: line.severity == .red ? "xmark.octagon" : "exclamationmark.triangle")
        .foregroundColor(colour)
      Text(line.text.isEmpty ? (Copy.lineFor(code: line.code) ?? Copy.genericCaution) : line.text)
        .font(.callout).foregroundColor(Palette.textPrimary)
      Spacer(minLength: 0)
    }
    .accessibilityElement(children: .combine)
  }

  // MARK: Scrolling

  private var scrolling: some View {
    VStack(alignment: .leading, spacing: Space.sectionGap) {
      ForEach(Array(SheetFacts.infoLines(model.sheet).enumerated()), id: \.offset) { _, line in
        Text(line.text).font(.callout).foregroundColor(Palette.textSecondary)
      }
      if let message = model.sheet.message { messageBlock(message) }
      simulation
      headline
      details
    }
    .frame(maxWidth: .infinity, alignment: .leading)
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
        Text(Copy.predictedHeader).font(.caption).foregroundColor(Palette.textTertiary)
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
        card { Text(amount.text).font(.headline).monospacedDigit().foregroundColor(Palette.textPrimary) }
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
      .clipShape(RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
  }

  private func deltaRow(_ delta: SheetAmount) -> some View {
    let leaving = delta.text.hasPrefix("−") || delta.text.hasPrefix("-")
    return HStack(spacing: Space.s2) {
      Image(systemName: leaving ? "minus.circle" : "plus.circle")
      Text(delta.readable ? delta.text : "\(Copy.unreadable): \(delta.text)")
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
      Text(approval.unlimited ? Copy.unlimited : (approval.amount?.text ?? ""))
        .foregroundColor(approval.unlimited ? Palette.danger : Palette.textPrimary)
    }
    .accessibilityElement(children: .combine)
  }

  private var details: some View {
    DisclosureGroup("Details", isExpanded: $detailsOpen) {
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
      Text(name).font(.caption).foregroundColor(Palette.textTertiary)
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
        Button(Copy.close) { model.reject() }.buttonStyle(FilledButtonStyle(kind: .secondary))
      case .revertGate:
        Button(Copy.signAnyway) { model.signAnyway() }.buttonStyle(GhostButtonStyle())
        rejectButton
      case .acknowledge:
        Toggle(Copy.acknowledgeFailure, isOn: Binding(get: { acknowledged }, set: { value in
          acknowledged = value
          model.acknowledge(value)
        }))
        .font(.callout).foregroundColor(Palette.textPrimary)
        rejectButton
      case let .control(gesture):
        control(gesture)
        rejectButton
      case .presence, .signing:
        ProgressView(Copy.signing).foregroundColor(Palette.textSecondary).frame(minHeight: Size.buttonLg)
      }
    }
  }

  private var rejectButton: some View {
    Button(Copy.reject) { model.reject() }.buttonStyle(GhostButtonStyle())
  }

  @ViewBuilder private func control(_ gesture: Gesture) -> some View {
    switch gesture {
    case .tap:
      Button(Copy.sign) { model.tap() }.buttonStyle(FilledButtonStyle(kind: .confirm))
    case .hold:
      HoldButton(title: Copy.holdToSign) { model.holdCompleted() }
    case .twoStepSign:
      Button(Copy.sign) { model.tap() }.buttonStyle(FilledButtonStyle(kind: .secondary))
    case .twoStepConfirm:
      Button(Copy.confirmSign) { model.tap() }.buttonStyle(FilledButtonStyle(kind: .confirm))
    }
  }
}
