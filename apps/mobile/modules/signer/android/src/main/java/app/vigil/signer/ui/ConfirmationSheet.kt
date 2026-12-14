package app.vigil.signer.ui

import android.app.Activity
import android.content.Context
import android.os.Build
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.CheckBox
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import app.vigil.signer.core.DetailField
import app.vigil.signer.core.IntentCheck
import app.vigil.signer.core.IntentStatus
import app.vigil.signer.core.LineSeverity
import app.vigil.signer.core.SheetAmount
import app.vigil.signer.core.SheetFacts
import app.vigil.signer.core.SheetLine
import app.vigil.signer.core.SheetModel
import app.vigil.signer.core.SheetSection
import app.vigil.signer.core.SimulationView
import app.vigil.signer.core.Tone
import app.vigil.signer.core.TransactionView
import app.vigil.signer.logic.Gesture
import app.vigil.signer.logic.IntegrityCache
import app.vigil.signer.logic.OutcomeKind
import app.vigil.signer.logic.SheetController
import app.vigil.signer.logic.SheetStep
import kotlinx.coroutines.channels.Channel

internal sealed interface SheetEvent {
  /** The control was used: show the system prompt, or the PIN pad on a device with no screen lock. */
  data object RequestPresence : SheetEvent

  /** Reject, back, swipe or close. Nothing is signed. */
  data object Reject : SheetEvent
}

/**
 * The confirmation sheet. It draws only what the core put in [SheetModel], pins every warning
 * above the scroll area, and offers the control the outcome allows: a tap for Safe, a 1.2 s
 * hold for Caution and a longer one for a guarded change (two taps for a screen reader, Switch
 * Access or Voice Access), nothing for Blocked. It never decides an
 * outcome itself. A touch that arrives through another app's window takes the control away
 * until a clean touch lands on the header.
 */
internal class ConfirmationSheet(
  private val host: Activity,
  private val model: SheetModel,
  private val outcome: OutcomeKind,
) : SecureDialog(host, onBack = { }) {
  val events = Channel<SheetEvent>(Channel.UNLIMITED)

  private val reverted = model.simulation is SimulationView.Reverted
  private val controller = SheetController(outcome, reverted, twoStepInsteadOfHold = context.holdUnavailable())
  private var stopWatching: () -> Unit = { }
  private val controlSlot = FrameLayout(context)
  private val warningSlot = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
  private val help = context.text(Copy.PRESENCE_HELP, 14f, Palette.warning)
  private val failure = context.text(Copy.SIGN_FAILED, 14f, Palette.danger)
  private val header: View = requesterRow()
  private var warningsExpanded = false
  private val disarm = Runnable {
    controller.disarm()
    renderControl()
  }
  private var armedShown = false

  // One view serves both two-step labels, so screen-reader focus stays on it when it is armed.
  private val twoStepButton: TextView by lazy { context.primaryButton(Copy.SIGN, Palette.confirm, Palette.onConfirm) { tapped() }.testId("sign-confirm") }

  init {
    setScreen(layout(), Copy.REVIEW_TRANSACTION)
    renderWarnings()
    renderControl()
    onBackPressedDispatcher.addCallback(
      this,
      object : androidx.activity.OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
          events.trySend(SheetEvent.Reject)
        }
      },
    )
    // Haptic on show: a warning for Caution, an error for Blocked, a light tap for Safe.
    controlSlot.post {
      controlSlot.performHapticFeedback(hapticFor(outcome))
      // The pane title says a review opened; this says how it came out, which is what decides what to do next.
      controlSlot.announceForAccessibility(outcomeLabel())
    }
  }

  override fun onStart() {
    super.onStart()
    // Read again whenever a service starts or stops, so the control never keeps a stale setting.
    stopWatching = context.watchAssistiveTech {
      val before = controller.step
      controller.assistiveTechChanged(context.holdUnavailable())
      if (before != controller.step) renderControl()
    }
  }

  override fun onStop() {
    stopWatching()
    stopWatching = { }
    controlSlot.removeCallbacks(disarm)
    super.onStop()
  }

  private fun outcomeLabel(): String =
    when (outcome) {
      OutcomeKind.Safe -> Copy.BADGE_SAFE
      OutcomeKind.Caution -> Copy.BADGE_CAUTION
      OutcomeKind.Guarded -> Copy.BADGE_GUARDED
      OutcomeKind.Blocked -> Copy.BADGE_BLOCKED
    }

  private fun hapticFor(outcome: OutcomeKind): Int =
    when (outcome) {
      OutcomeKind.Safe -> HapticFeedbackConstants.VIRTUAL_KEY
      OutcomeKind.Caution, OutcomeKind.Guarded -> HapticFeedbackConstants.LONG_PRESS
      OutcomeKind.Blocked -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) HapticFeedbackConstants.REJECT else HapticFeedbackConstants.LONG_PRESS
    }

  override fun onObscuredTouch() {
    if (controller.overlayDetected) return
    controller.overlayObscured()
    renderWarnings()
    renderControl()
    controlSlot.performHapticFeedback(hapticFor(OutcomeKind.Blocked))
    warningSlot.announceForAccessibility(Copy.reason(SheetFacts.OVERLAY))
  }

  override fun onCleanTouch(event: MotionEvent) {
    if (!controller.overlayDetected || event.actionMasked != MotionEvent.ACTION_DOWN) return
    val spot = IntArray(2)
    header.getLocationOnScreen(spot)
    val inside = event.rawX >= spot[0] && event.rawX <= spot[0] + header.width &&
      event.rawY >= spot[1] && event.rawY <= spot[1] + header.height
    if (!inside) return
    controller.overlayCleared()
    renderWarnings()
    renderControl()
  }

  private fun scrollState(overflows: Boolean, atEnd: Boolean) {
    val before = controller.reviewPending
    controller.contentOverflows(overflows)
    if (atEnd) controller.scrolledToEnd()
    if (before != controller.reviewPending) renderControl()
  }

  /** The prompt was cancelled or failed. Nothing was signed, and the control is ready again. */
  fun presenceCancelled() {
    controller.presenceCancelled()
    help.visibility = if (controller.showsPresenceHelp) View.VISIBLE else View.GONE
    renderControl()
  }

  fun presenceConfirmed() {
    controller.presenceConfirmed()
    renderControl()
  }

  /** The signature exists. A success tap tells a user who cannot see the screen it worked. */
  fun signed() {
    val constant = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.VIRTUAL_KEY
    controlSlot.performHapticFeedback(constant)
  }

  /** Signing failed after confirmation. Nothing was signed; the user can try again or reject. */
  fun signingFailed() {
    controller.presenceCancelled()
    failure.visibility = View.VISIBLE
    failure.announceForAccessibility(Copy.SIGN_FAILED)
    renderControl()
  }

  private fun layout(): View {
    val top = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(context.dp(Space.GUTTER), context.dp(Space.S4), context.dp(Space.GUTTER), context.dp(Space.S3))
      addView(header)
      addView(badge().spaced(top = Space.S3))
      addView(warningSlot)
      model.transaction?.let { addView(recipientBlock().spaced(top = Space.S3)) }
      addView(context.text("${model.chainName} · ${model.chainId}", 13f, Palette.textSecondary).spaced(top = Space.S3))
    }
    val scrolling = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(context.dp(Space.GUTTER), context.dp(Space.S2), context.dp(Space.GUTTER), context.dp(Space.S4))
      addBody(this)
    }
    val bottom = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(context.dp(Space.GUTTER), context.dp(Space.S3), context.dp(Space.GUTTER), context.dp(Space.S4))
      background = context.roundedBackground(Palette.sheet, 0)
      addView(help.apply { visibility = View.GONE })
      addView(failure.apply { visibility = View.GONE })
      addView(controlSlot.spaced(top = Space.S2))
      addView(rejectButton().spaced(top = Space.S2))
    }
    return LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      background = context.roundedBackground(Palette.sheet, 0)
      addView(BoundedScroll(context, PINNED_FRACTION).apply { addView(top) })
      addView(
        EndAwareScroll(context, ::scrollState).apply { addView(scrolling) },
        LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f),
      )
      addView(bottom)
      testId("sign-sheet")
    }
  }

  private fun requesterRow(): View =
    context.column(
      context.text(model.requester ?: Copy.YOU, 17f, bold = true).testId("sign-requester"),
      context.text(model.from, 13f, Palette.textSecondary),
    )

  /** Colour is never the only signal: each outcome has its own word and glyph. */
  private fun badge(): View {
    val (glyph, label, tint, tintBackground) = when (outcome) {
      OutcomeKind.Safe -> Quad("✓", Copy.BADGE_SAFE, Palette.safe, Palette.safeBackground)
      OutcomeKind.Caution -> Quad("!", Copy.BADGE_CAUTION, Palette.warning, Palette.warningBackground)
      OutcomeKind.Guarded -> Quad("!", Copy.BADGE_GUARDED, Palette.warning, Palette.warningBackground)
      OutcomeKind.Blocked -> Quad("✕", Copy.BADGE_BLOCKED, Palette.danger, Palette.dangerBackground)
    }
    return context.text("$glyph  $label", 15f, tint, bold = true).apply {
      // The glyph is decoration, so it is read as the word alone, and the badge is a heading to jump to.
      contentDescription = label
      asHeading()
      background = context.roundedBackground(tintBackground, Radius.SM)
      setPadding(context.dp(Space.S3), context.dp(Space.S2), context.dp(Space.S3), context.dp(Space.S2))
      layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT)
      testId("sign-badge")
    }
  }

  /** Red first, then Caution; three rows at most, and the rest one tap away, never hidden. */
  private fun renderWarnings() {
    warningSlot.removeAllViews()
    val rows = SheetFacts.warnings(model, blocked = outcome == OutcomeKind.Blocked, overlay = controller.overlayDetected, deviceWarning = IntegrityCache.warns)
    val shown = if (warningsExpanded) rows else rows.take(MAX_PINNED)
    shown.forEach { warningSlot.addView(warning(it).spaced(top = Space.S2)) }
    val hidden = rows.size - shown.size
    if (hidden > 0) {
      warningSlot.addView(
        context.text(Copy.moreChecks(hidden), 14f, Palette.textSecondary).apply {
          minHeight = context.dp(Sizes.TOUCH_MIN)
          gravity = Gravity.CENTER_VERTICAL
          isClickable = true
          isFocusable = true
          asButton()
          setOnClickListener {
            warningsExpanded = true
            renderWarnings()
          }
        },
      )
    }
  }

  /** A word and a glyph accompany the colour, and a screen reader hears the word first. */
  private fun warning(line: SheetLine): View {
    val red = line.severity == LineSeverity.Red
    val (tint, tintBackground) = if (red) Palette.danger to Palette.dangerBackground else Palette.warning to Palette.warningBackground
    val word = if (red) Copy.BLOCKED_WORD else Copy.CHECK_WORD
    val text = line.text.ifEmpty { Copy.reason(line.code.orEmpty()) ?: Copy.GENERIC_CAUTION }
    return context.text("${if (red) "✕" else "!"}  $text", 14f, Palette.textPrimary).apply {
      background = context.roundedBackground(tintBackground, Radius.SM, tint)
      setPadding(context.dp(Space.S3), context.dp(Space.S3), context.dp(Space.S3), context.dp(Space.S3))
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
      contentDescription = "$word. $text"
    }
  }

  /** Who receives the funds, in full and above the fold; the details toggle must never hide it. */
  private fun recipientBlock(): View =
    context.column(
      context.text(Copy.TO, 13f, Palette.textSecondary),
      context.text(SheetFacts.recipient(model) ?: Copy.CONTRACT_CREATION, 15f, bold = true),
    )

  private fun addBody(into: LinearLayout) {
    SheetFacts.intentCheck(model)?.let { into.addView(intentBlock(it).spaced(bottom = Space.S2)) }
    SheetFacts.infoLines(model).forEach {
      into.addView(context.text(it.text, 14f, Palette.textSecondary).spaced(bottom = Space.S2))
    }
    model.message?.let { into.addView(messageBlock(it)) }
    val sections = SheetFacts.sections(model)
    if (sections.isNotEmpty()) {
      if (model.typedData != null) into.addView(sectionHeader(Copy.SIGNING_WHAT))
      sections.forEach { into.addView(sectionCard(it).spaced(top = Space.S2)) }
      if (model.typedData != null) into.addView(context.text(Copy.TYPED_CAPTION, 13f, Palette.textSecondary).spaced(top = Space.S2))
    }
    when (val simulation = model.simulation) {
      is SimulationView.Success -> {
        into.addView(sectionHeader(Copy.PREDICTED))
        if (simulation.deltas.isEmpty() && simulation.approvals.isEmpty()) {
          into.addView(card(listOf(context.text(Copy.NOTHING_LEAVES, 15f, Palette.textSecondary))))
        } else {
          into.addView(card(simulation.deltas.map(::deltaRow)))
        }
        simulation.approvals.filter { it.granted }.forEach { approval ->
          into.addView(
            card(
              listOf(
                context.text(Copy.APPROVES, 13f, Palette.textSecondary),
                context.text(approval.spender, 14f),
                context.text(if (approval.unlimited) SheetFacts.unlimitedShown(approval.amount) else approval.amount?.let(SheetFacts::shown) ?: Copy.UNREADABLE_AMOUNT, 15f, Palette.danger, bold = true),
              ),
            ).spaced(top = Space.S2),
          )
        }
      }
      is SimulationView.Reverted -> simulation.reason?.let { into.addView(card(listOf(context.text(it, 14f, Palette.warning)))) }
      else -> Unit
    }
    model.transaction?.let { transaction ->
      if (model.simulation == SimulationView.None || model.simulation == SimulationView.Failed) {
        // With no verified check the exact amount still comes from the transaction itself.
        val headline = SheetFacts.headline(model) ?: transaction.value
        into.addView(card(listOf(context.text(SheetFacts.shown(headline), 17f, bold = true))).spaced(top = Space.S2))
      }
      into.addView(details(detailViews(transaction)).spaced(top = Space.S3))
    }
    if (model.typedData != null) into.addView(details(typedDetailViews()).spaced(top = Space.S3))
  }

  private fun sectionHeader(title: String): View =
    context.text(title, 13f, Palette.textSecondary, bold = true).spaced(top = Space.SECTION_GAP, bottom = Space.S2)

  /** The user's own answer and how the request compares with it. A word and a glyph carry the result. */
  private fun intentBlock(check: IntentCheck): View {
    val label = when (check.status) {
      IntentStatus.Matches -> Copy.INTENT_MATCHES
      IntentStatus.Mismatch -> Copy.INTENT_MISMATCH
      IntentStatus.Unsure -> Copy.INTENT_UNSURE
      IntentStatus.Changed -> Copy.INTENT_CHANGED
      IntentStatus.Unavailable -> Copy.INTENT_UNAVAILABLE
    }
    val status = when (check.status) {
      IntentStatus.Matches -> CheckStatus.Pass
      IntentStatus.Mismatch -> CheckStatus.Fail
      else -> CheckStatus.Warn
    }
    return card(listOf(context.text("${Copy.INTENT_SAID}: ${check.said}", 15f), context.checkRow(status, label, check.detail)))
  }

  private fun sectionCard(section: SheetSection): View {
    val rows = mutableListOf<View>()
    val tint = when (section.tone) {
      Tone.Red -> Palette.danger
      Tone.Caution -> Palette.textPrimary
      Tone.Neutral -> Palette.textSecondary
    }
    rows += context.text(section.title, 16f, tint, bold = true)
    section.body?.let { rows += context.text(it, 14f, Palette.textSecondary) }
    section.rows.forEach { rows += keyValue(it.path, it.value) }
    val card = card(rows)
    if (section.tone == Tone.Red) card.background = context.roundedBackground(Palette.dangerBackground, Radius.LG, Palette.danger)
    return card
  }

  private fun keyValue(path: String, value: String): View =
    if (value.isEmpty()) context.text(path, 14f) else detail(path, value)

  private fun deltaRow(amount: SheetAmount): View {
    val leaves = amount.text.startsWith("−") || amount.text.startsWith("-")
    // A sign and a word accompany the colour, so nothing depends on seeing it.
    val label = if (leaves) Copy.LEAVES else Copy.ARRIVES
    val value = context.text(
      SheetFacts.shown(amount).let { if (leaves) it else "+" + it.removePrefix("+") },
      17f,
      if (leaves) Palette.textPrimary else Palette.safe,
      bold = true,
      gravity = Gravity.END,
    )
    return LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      minimumHeight = context.dp(Sizes.TOUCH_MIN)
      addView(context.text(label, 16f), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
      addView(value)
    }
  }

  private fun card(rows: List<View>): LinearLayout =
    LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      background = context.roundedBackground(Palette.surface1, Radius.LG)
      setPadding(context.dp(Space.S4), context.dp(Space.S3), context.dp(Space.S4), context.dp(Space.S3))
      rows.forEachIndexed { index, row -> addView(row.also { if (index > 0) it.spaced(top = Space.S2) }) }
    }

  private fun messageBlock(text: String): View {
    val capped = text.length > MESSAGE_LIMIT
    val body = context.text(if (capped) text.take(MESSAGE_LIMIT) else text, 15f)
    val block = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      background = context.roundedBackground(Palette.surface1, Radius.LG)
      setPadding(context.dp(Space.S4), context.dp(Space.S3), context.dp(Space.S4), context.dp(Space.S3))
      addView(context.text(Copy.MESSAGE, 13f, Palette.textSecondary))
      addView(body.spaced(top = Space.S1))
    }
    if (capped) {
      block.addView(
        context.text("Show full message", 14f, Palette.textSecondary).apply {
          minHeight = context.dp(Sizes.TOUCH_MIN)
          gravity = Gravity.CENTER_VERTICAL
          isClickable = true
          isFocusable = true
          asButton()
          setOnClickListener {
            body.text = text
            visibility = View.GONE
          }
        },
      )
    }
    return block
  }

  private fun detailViews(transaction: TransactionView): List<View> =
    SheetFacts.detailRows(model).map { (field, value) ->
      val label = when (field) {
        DetailField.Network -> Copy.NETWORK
        DetailField.From -> Copy.FROM
        DetailField.To -> if (transaction.transfer == null) Copy.TO else Copy.CONTRACT
        DetailField.Recipient -> Copy.TO
        DetailField.TransferAmount -> Copy.AMOUNT
        DetailField.Nonce -> Copy.NONCE
        DetailField.NetworkFee -> Copy.NETWORK_FEE
        DetailField.L1Fee -> Copy.L1_FEE
        DetailField.RawData -> Copy.RAW_DATA
      }
      detail(label, value.ifEmpty { Copy.CONTRACT_CREATION })
    }

  private fun typedDetailViews(): List<View> = SheetFacts.typedDetailRows(model).map { detail(it.path, it.value) }

  private fun details(rows: List<View>): View {
    val list = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      visibility = View.GONE
      rows.forEach(::addView)
    }
    val toggle = context.text(Copy.DETAILS, 15f, Palette.textSecondary).apply {
      minHeight = context.dp(Sizes.TOUCH_MIN)
      gravity = Gravity.CENTER_VERTICAL
      isClickable = true
      isFocusable = true
      asToggleButton { list.visibility == View.VISIBLE }
      setOnClickListener {
        list.visibility = if (list.visibility == View.GONE) View.VISIBLE else View.GONE
        sendAccessibilityEvent(android.view.accessibility.AccessibilityEvent.TYPE_VIEW_CLICKED)
      }
    }
    return context.column(toggle, list)
  }

  private fun detail(label: String, value: String): View =
    context.column(context.text(label, 12f, Palette.textSecondary), context.text(value, 14f)).also { it.spaced(top = Space.S2) }

  private fun rejectButton(): View =
    context.text(if (outcome == OutcomeKind.Blocked) Copy.CLOSE else Copy.REJECT, 16f, Palette.textSecondary, gravity = Gravity.CENTER).apply {
      minHeight = context.dp(Sizes.BUTTON_MD)
      isClickable = true
      isFocusable = true
      asButton()
      testId(if (outcome == OutcomeKind.Blocked) "sign-close" else "sign-reject")
      setOnClickListener { events.trySend(SheetEvent.Reject) }
    }

  private fun renderControl() {
    val step = controller.step
    val twoStep = step as? SheetStep.Control
    val reusable = !controller.overlayDetected && !controller.reviewPending &&
      (twoStep?.gesture == Gesture.TwoStepSign || twoStep?.gesture == Gesture.TwoStepConfirm)
    if (reusable && controlSlot.getChildAt(0) === twoStepButton) {
      showTwoStepLabel(twoStep?.gesture == Gesture.TwoStepConfirm, announce = true)
      return
    }
    controlSlot.removeCallbacks(disarm)
    armedShown = false
    controlSlot.removeAllViews()
    // While something covers the sheet, no control is offered at all.
    if (controller.overlayDetected) {
      controlSlot.addView(context.banner(BannerKind.Danger, Copy.OVERLAY_TITLE, Copy.OVERLAY_BODY))
      return
    }
    if (controller.reviewPending) {
      controlSlot.addView(
        context.text("ⓘ  ${Copy.SCROLL_TO_REVIEW}", 16f, Palette.textSecondary, gravity = Gravity.CENTER).apply {
          minHeight = context.dp(Sizes.BUTTON_LG)
          background = context.roundedBackground(Palette.surface1, Radius.MD)
          // Unavailable is a state the system announces, so the text stays readable at full strength.
          isEnabled = false
          isFocusable = true
          contentDescription = Copy.SCROLL_TO_REVIEW
          asButton()
        },
      )
      return
    }
    val view: View? = when (step) {
      SheetStep.Blocked -> context.banner(BannerKind.Danger, Copy.SIGNING_BLOCKED, Copy.BLOCKED_BODY)
      SheetStep.RevertGate -> context.text(Copy.SIGN_ANYWAY, 16f, Palette.warning, bold = true, gravity = Gravity.CENTER).apply {
        minHeight = context.dp(Sizes.BUTTON_LG)
        background = context.roundedBackground(Palette.surface1, Radius.MD, Palette.warning)
        isClickable = true
        isFocusable = true
        asButton()
        testId("sign-anyway")
        setOnClickListener {
          controller.signAnyway()
          renderControl()
        }
      }
      is SheetStep.Acknowledge -> CheckBox(context).apply {
        text = Copy.ACKNOWLEDGE_FAILURE
        setTextColor(Palette.textPrimary)
        isChecked = step.ticked
        minHeight = context.dp(Sizes.TOUCH_MIN)
        setOnCheckedChangeListener { _, ticked ->
          controller.acknowledge(ticked)
          renderControl()
        }
      }
      is SheetStep.Control -> when (step.gesture) {
        Gesture.Tap -> context.primaryButton(Copy.SIGN, Palette.confirm, Palette.onConfirm) { tapped() }.testId("sign-confirm")
        Gesture.TwoStepSign, Gesture.TwoStepConfirm -> twoStepButton.also { showTwoStepLabel(step.gesture == Gesture.TwoStepConfirm, announce = false) }
        Gesture.Hold -> HoldButton(
          context,
          if (controller.requiresPin) Copy.GUARDED_HOLD else Copy.HOLD_TO_SIGN,
          outcome.holdMillis,
          onAssistiveSign = ::armedFromAction,
        ) { if (controller.holdCompleted()) events.trySend(SheetEvent.RequestPresence) }.testId("sign-hold")
      }
      SheetStep.Presence -> null
      SheetStep.Signing -> context.text(Copy.SIGNING, 16f, Palette.textSecondary, gravity = Gravity.CENTER).apply { minHeight = context.dp(Sizes.BUTTON_LG) }
    }
    if (view != null) controlSlot.addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
  }

  /** Same view, new label: replacing it would drop the user's screen-reader focus. */
  private fun showTwoStepLabel(armed: Boolean, announce: Boolean) {
    val changed = armed != armedShown
    armedShown = armed
    twoStepButton.text = if (armed) Copy.CONFIRM_SIGN else Copy.SIGN
    twoStepButton.contentDescription = if (armed) Copy.SIGN_ARMED else Copy.SIGN
    if (!changed) return
    controlSlot.removeCallbacks(disarm)
    // A second step that stays armed forever could be hit by accident, so it lapses.
    if (armed) controlSlot.postDelayed(disarm, SheetController.ARM_WINDOW_MILLIS)
    if (announce) controlSlot.announceForAccessibility(if (armed) Copy.SIGN_ARMED else Copy.SIGN_EXPIRED)
  }

  /** The "Sign" action or a plain click on the hold control: the same arm-then-confirm path. */
  private fun armedFromAction() {
    controller.armFromAction()
    renderControl()
    controlSlot.getChildAt(0)?.focusForAccessibility()
    controlSlot.announceForAccessibility(Copy.SIGN_ARMED)
  }

  private fun tapped() {
    if (controller.tap()) events.trySend(SheetEvent.RequestPresence) else renderControl()
  }


  private data class Quad(val glyph: String, val label: String, val tint: Int, val tintBackground: Int)

  private companion object {
    const val MESSAGE_LIMIT = 4096
    const val MAX_PINNED = 3
    const val PINNED_FRACTION = 0.4f
  }
}

/** A scroll view that never takes more than a fraction of the screen, so the control below stays in reach. */
private class BoundedScroll(context: Context, private val fraction: Float) : ScrollView(context) {
  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    val limit = (resources.displayMetrics.heightPixels * fraction).toInt()
    super.onMeasure(widthMeasureSpec, MeasureSpec.makeMeasureSpec(limit, MeasureSpec.AT_MOST))
  }
}
