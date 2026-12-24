package app.vigil.signer.ui

import android.app.Activity
import android.graphics.Outline
import android.graphics.Paint
import android.graphics.Rect
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.ViewOutlineProvider
import android.view.accessibility.AccessibilityEvent
import android.widget.CheckBox
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.dynamicanimation.animation.DynamicAnimation
import app.vigil.signer.R
import app.vigil.signer.core.AnswerCheck
import app.vigil.signer.core.CheckMark
import app.vigil.signer.core.DappLogo
import app.vigil.signer.core.ChoiceResult
import app.vigil.signer.core.AddressRole
import app.vigil.signer.core.DetailField
import app.vigil.signer.core.GrantCard
import app.vigil.signer.core.IntentText
import app.vigil.signer.core.IntentAnswer
import app.vigil.signer.core.IntentChip
import app.vigil.signer.core.IntentOptions
import app.vigil.signer.core.LineSeverity
import app.vigil.signer.core.NoteTone
import app.vigil.signer.core.SheetAmount
import app.vigil.signer.core.SheetChecks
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

  /** A chip was tapped. The core compares it; nothing is cleared by the tap itself. */
  data class Pick(val chipId: String) : SheetEvent
}

/**
 * The confirmation sheet, laid out as the kit's signing page: who asks, what it is, the amounts
 * in a card, the details behind a toggle, then the checks landing one by one and the control
 * at the end. It draws only what the core put in [SheetModel] and never decides an outcome
 * itself. Every outcome that can be signed is held (two taps for a screen reader, Switch
 * Access or Voice Access); Caution is held on a red control and Blocked has none. A touch
 * that arrives through another app's window takes the control away until a clean touch lands
 * on the header.
 */
internal class ConfirmationSheet(
  private val host: Activity,
  private val firstModel: SheetModel,
  private val firstOutcome: OutcomeKind,
  /** The core's question and what the request does, or null when this request has no question to ask. */
  private val options: IntentOptions? = null,
) : SecureDialog(host, onBack = { }) {
  val events = Channel<SheetEvent>(Channel.UNLIMITED)

  private var model = firstModel
  private var outcome = firstOutcome
  // What the last pick meant; null until one has been compared.
  private var answer: IntentAnswer? = null
  // Declared before the header is built, so building it can set it.
  private var closeButton: View? = null
  private var reverted = model.simulation is SimulationView.Reverted
  private val asking = options != null && outcome != OutcomeKind.Blocked
  // True from the start until a pick is accepted; a refused decoy brings it back.
  private var pickOpen = asking
  private val reduced = context.reducedMotion()
  private var controller = SheetController(
    outcome,
    reverted,
    twoStepInsteadOfHold = context.holdUnavailable(),
    checksPending = !reduced && !asking,
    intentPending = asking,
  )
  private var stopWatching: () -> Unit = { }
  private val controlSlot = FrameLayout(context)
  private val warningSlot = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
  private val help = context.text(Copy.PRESENCE_HELP, 14f, Palette.warningText).paragraph()
  private val failure = context.text(Copy.SIGN_FAILED, 14f, Palette.dangerText).paragraph()
  private val header: View = headerRow()
  private val eyes = GuardianView(context, EYES_WIDTH, EYES_HEIGHT)
  private val status = context.text(if (asking) Copy.STATUS_INTENT_ASK else Copy.STATUS_CHECKING, STATUS_SP, Palette.textSecondary, weight = WEIGHT_MEDIUM)
  private var checks = currentChecks()
  private var checkRows = checks.map { CheckRowView(context, it.title) }
  private val checksList = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
  private val noteGlyph = GlyphView(context, Glyph.Check, Palette.textSecondary, NOTE_ICON)
  private val noteText = context.text("", NOTE_SP, Palette.textSecondary).apply { setLineSpacing(0f, NOTE_LINE_HEIGHT) }
  private val noteRow = LinearLayout(context).apply {
    orientation = LinearLayout.HORIZONTAL
    visibility = View.GONE
    accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
    // The icon sits on the first line's centre, as the kit's does.
    addView(noteGlyph, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = context.dp(Space.S0_5) })
    addView(noteText, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginStart = context.dp(Space.S2) })
  }
  private val scroll = EndAwareScroll(context, ::scrollState)
  private val chipViews = mutableMapOf<String, TextView>()
  private val landings = mutableListOf<Runnable>()
  private var warningsExpanded = false
  private val disarm = Runnable {
    controller.disarm()
    renderControl()
  }
  private var armedShown = false
  private var holdRequired = false
  private val danger: Boolean
    get() = outcome == OutcomeKind.Caution || reverted || holdRequired

  // One view serves both two-step labels, so screen-reader focus stays on it when it is armed.
  private val twoStepButton: TextView by lazy {
    context.pillButton(Copy.SIGN, if (danger) ButtonKind.Danger else ButtonKind.Primary) { tapped() }.testId("sign-confirm")
  }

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
  }

  override fun onStart() {
    super.onStart()
    // Read again whenever a service starts or stops, so the control never keeps a stale setting.
    stopWatching = context.watchAssistiveTech {
      val before = controller.step
      controller.assistiveTechChanged(context.holdUnavailable())
      if (before != controller.step) renderControl()
    }
    if (pickOpen) eyes.setMood(GuardianMood.Idle) else if (controller.checksPending) scheduleChecks() else landAllChecks()
  }

  override fun onStop() {
    stopWatching()
    stopWatching = { }
    controlSlot.removeCallbacks(disarm)
    landings.forEach(controlSlot::removeCallbacks)
    landings.clear()
    super.onStop()
  }

  /**
   * The kit's timing: the first answer lands after 650 ms and each next one 480 ms later, each
   * with its own haptic. The control stays inactive until the last one has landed, so nobody
   * signs past a check they never saw.
   */
  private fun scheduleChecks() {
    eyes.setMood(GuardianMood.Scan)
    checkRows.forEachIndexed { index, row ->
      val land = Runnable {
        land(row, index)
        if (index == checkRows.lastIndex) checksLanded()
      }
      landings += land
      controlSlot.postDelayed(land, FIRST_CHECK_MILLIS + index * NEXT_CHECK_MILLIS)
    }
    if (checkRows.isEmpty()) checksLanded()
  }

  /** With reduced motion every answer is there at once, and only the worst one is felt. */
  private fun landAllChecks() {
    checkRows.forEachIndexed { index, row -> row.resolve(checks[index].mark.status(), checks[index].value) }
    worst()?.let { controlSlot.haptic(it) }
    checksLanded()
  }

  private fun land(row: CheckRowView, index: Int) {
    val check = checks[index]
    row.resolve(check.mark.status(), check.value)
    // A pass is a selection tick in the kit, which Android plays as a buzz, so it is left out.
    when (check.mark) {
      CheckMark.Pass -> Unit
      CheckMark.Warn -> row.haptic(Haptic.Warning)
      CheckMark.Fail -> row.haptic(Haptic.Error)
    }
  }

  private fun worst(): Haptic? =
    when {
      checks.any { it.mark == CheckMark.Fail } -> Haptic.Error
      checks.any { it.mark == CheckMark.Warn } -> Haptic.Warning
      else -> null
    }

  private fun checksLanded() {
    landings.clear()
    status.text = answer?.status(SheetChecks.status(outcome)) ?: SheetChecks.status(outcome)
    eyes.setMood(
      when {
        outcome == OutcomeKind.Blocked -> GuardianMood.Alarm
        danger || outcome == OutcomeKind.Guarded -> GuardianMood.Warn
        else -> GuardianMood.Happy
      },
    )
    controller.checksShown()
    renderControl()
    // The control that just arrived is the next thing to do, so it must not sit below the fold.
    if (controller.step is SheetStep.Control) controlSlot.post { bringIntoView(controlSlot, below = BOTTOM_PADDING) }
  }

  /** The checks as the sheet shows them now. The middle row is the core's "What it does" whenever a question is asked. */
  private fun currentChecks() =
    SheetChecks.checks(
      model,
      outcome,
      overlay = false,
      deviceWarning = IntegrityCache.warns,
      does = options?.takeIf { asking }?.let { IntentAnswer.doesCheck(it, answer?.row ?: AnswerCheck.Open) },
    )

  override fun onObscuredTouch() {
    if (controller.overlayDetected) return
    controller.overlayObscured()
    renderWarnings()
    renderControl()
    controlSlot.haptic(Haptic.Error)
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
    controlSlot.haptic(Haptic.Success)
  }

  /** Signing failed after confirmation. Nothing was signed; the user can try again or reject. */
  fun signingFailed(message: String = Copy.SIGN_FAILED) {
    controller.presenceCancelled()
    failure.text = message
    failure.visibility = View.VISIBLE
    failure.announceForAccessibility(message)
    controlSlot.shake()
    renderControl()
  }

  private fun layout(): View {
    val body = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(context.dp(Space.GUTTER), 0, context.dp(Space.GUTTER), context.dp(BOTTOM_PADDING))
      addView(context.text(SheetChecks.title(model), PAGE_TITLE_SP, tracking = PAGE_TITLE_TRACKING).asHeading().spaced(top = Space.S3, bottom = Space.S3_5))
      if (model.from.isNotEmpty()) addView(fromLine().spaced(bottom = Space.S3_5))
      addView(warningSlot)
      addBody(this)
      if (options != null && asking) addView(chipsSection(options).spaced(top = Space.S5))
      addView(noteRow.spaced(top = Space.S3))
      addView(statusRow().spaced(top = Space.S5, bottom = Space.S2))
      checkRows.forEach(checksList::addView)
      addView(checksList)
      addView(help.apply { visibility = View.GONE }.spaced(top = Space.S3))
      addView(failure.apply { visibility = View.GONE }.spaced(top = Space.S3))
      addView(controlSlot.spaced(top = Space.S4))
    }
    return LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      setBackgroundColor(Palette.canvas)
      addView(header)
      addView(
        scroll.apply { addView(body) },
        LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f),
      )
      testId("sign-sheet")
    }
  }

  /** The kit's quiet line under the title: which wallet signs. The whole address is in the details. */
  private fun fromLine(): View =
    context.text(Copy.fromLine(SheetFacts.fromRow(model)), FROM_SP, Palette.textSecondary).apply {
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
      testId("sign-from")
    }

  /** Who is asking, in the kit's domain chip, and the round close button. Both stay on screen. */
  private fun headerRow(): View {
    val verified = model.requester != null && DOMAIN_UNCONFIRMED !in model.codes
    val name = context.text(model.requester ?: Copy.YOU, CHIP_SP, bold = true).apply {
      // A look-alike domain differs by a letter, so the whole name is shown, never cut short.
      maxLines = CHIP_LINES
      ellipsize = null
      testId("sign-requester")
    }
    val chip = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      background = context.roundedBackground(Palette.surface1, Radius.FULL)
      minimumHeight = context.dp(CHIP_HEIGHT)
      setPadding(context.dp(Space.S1), context.dp(Space.S1), context.dp(Space.S3), context.dp(Space.S1))
      val fav = FrameLayout(context).apply {
        background = context.roundedBackground(Palette.surface2, Radius.XS)
        val logo = if (verified) model.requester?.let { DappLogo.forHost(it) } else null
        if (logo != null) {
          // The picture ships in the module and is picked by the checked domain; the app never supplies it.
          clipToOutline = true
          outlineProvider = object : ViewOutlineProvider() {
            override fun getOutline(view: View, outline: Outline) {
              outline.setRoundRect(0, 0, view.width, view.height, context.dp(Radius.XS).toFloat())
            }
          }
          addView(
            ImageView(context).apply {
              setImageResource(logoResource(logo))
              scaleType = ImageView.ScaleType.CENTER_CROP
              importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            },
            FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT),
          )
        } else {
          addView(GlyphView(context, Glyph.Link, Palette.textPrimary, FAV_ICON), FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER))
        }
      }
      addView(fav, LinearLayout.LayoutParams(context.dp(FAV_SIZE), context.dp(FAV_SIZE)))
      addView(name.apply { layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f) }.spaced(start = Space.S2))
      if (verified) {
        addView(GlyphView(context, Glyph.CheckCircle, Palette.safe, CHECK_ICON).spaced(start = Space.S2))
      }
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
      isFocusable = true
      contentDescription = listOfNotNull(model.requester ?: Copy.YOU, Copy.DOMAIN_VERIFIED.takeIf { verified }).joinToString(", ")
    }
    val close = context.iconButton(Glyph.Close, SheetChecks.closeLabel(outcome)) { events.trySend(SheetEvent.Reject) }
      .testId(SheetChecks.closeTestId(outcome))
    closeButton = close
    return LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(context.dp(Space.GUTTER), context.dp(Space.S2), context.dp(Space.S2), context.dp(Space.S1))
      addView(chip, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = context.dp(Space.S3) })
      addView(close)
    }
  }

  private fun logoResource(logo: DappLogo): Int =
    when (logo) {
      DappLogo.Uniswap -> R.drawable.dapp_uniswap
      DappLogo.Aave -> R.drawable.dapp_aave
      DappLogo.OpenSea -> R.drawable.dapp_opensea
      DappLogo.OneInch -> R.drawable.dapp_oneinch
      DappLogo.Curve -> R.drawable.dapp_curve
    }

  /** The eyes and one line that says how it came out, as the kit puts them above the checks. */
  private fun statusRow(): View =
    LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      eyes.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
      addView(eyes, LinearLayout.LayoutParams(context.dp(EYES_WIDTH), context.dp(EYES_HEIGHT)))
      addView(
        status.apply {
          asHeading()
          accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
          testId("sign-badge")
        }.apply { layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f) }.spaced(start = Space.S2_5),
      )
    }

  /** Red first, then Caution; three at most, and the rest one tap away, never hidden. */
  private fun renderWarnings() {
    warningSlot.removeAllViews()
    val rows = SheetFacts.warnings(model, blocked = outcome == OutcomeKind.Blocked, overlay = controller.overlayDetected, deviceWarning = IntegrityCache.warns)
    val shown = if (warningsExpanded) rows else rows.take(MAX_PINNED)
    shown.forEach { warningSlot.addView(warning(it).spaced(bottom = Space.S3_5)) }
    val hidden = rows.size - shown.size
    if (hidden > 0) {
      warningSlot.addView(
        context.pillButton(Copy.moreChecks(hidden), ButtonKind.Secondary, ButtonSize.Small) {
          warningsExpanded = true
          renderWarnings()
        }.apply { layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT) }
          .spaced(bottom = Space.S2),
      )
    }
  }

  /** A word and an icon accompany the colour, and a screen reader hears the word first. */
  private fun warning(line: SheetLine): View {
    val red = line.severity == LineSeverity.Red
    val text = reasonText(line)
    return context.banner(if (red) BannerKind.Danger else BannerKind.Warning, if (red) Copy.BLOCKED_WORD else Copy.CHECK_WORD, text)
  }

  private fun reasonText(line: SheetLine): String =
    line.text.ifEmpty { Copy.reason(line.code.orEmpty()) ?: Copy.GENERIC_CAUTION }

  private fun addBody(into: LinearLayout) {
    val grant = SheetFacts.grantCard(model)
    if (grant != null) into.addView(grantCard(grant)) else model.transaction?.let { into.addView(transactionCard(it)) }
    (model.simulation as? SimulationView.Success)?.approvals.orEmpty().filter { it.granted }.forEach { approval ->
      val amount = if (approval.unlimited) SheetFacts.unlimitedShown(approval.amount) else approval.amount?.let(SheetFacts::shown) ?: Copy.UNREADABLE_AMOUNT
      into.addView(
        context.card(
          context.listRow(Copy.APPROVES, sub = IntentText.short(approval.spender), value = amount, valueColor = Palette.danger, lead = context.rowMark(Glyph.Key)),
          fullAddress(approval.spender),
        ).spaced(top = Space.S2),
      )
    }
    (model.simulation as? SimulationView.Reverted)?.reason?.let {
      into.addView(context.banner(BannerKind.Warning, Copy.SIM_REVERTED, it).spaced(top = Space.S2))
    }
    model.message?.let { into.addView(messageCard(it).spaced(top = Space.S2)) }
    val sections = SheetFacts.sections(model)
    if (sections.isNotEmpty()) {
      if (model.typedData != null) into.addView(context.sectionHeading(Copy.SIGNING_WHAT))
      sections.forEach { into.addView(sectionCard(it).spaced(top = Space.S2)) }
      if (model.typedData != null) into.addView(context.text(Copy.TYPED_CAPTION, 13f, Palette.textSecondary).paragraph().spaced(top = Space.S2, start = Space.S1))
    }
    SheetFacts.summaryLines(model).forEach {
      into.addView(context.text(it.text, 14f, Palette.textSecondary).paragraph().spaced(top = Space.S2, start = Space.S1))
    }
    val details = SheetFacts.grantDetailRows(model).map { kv(it.path, it.value) } +
      model.transaction?.let(::transactionDetails).orEmpty() + SheetFacts.typedDetailRows(model).map { kv(it.path, it.value) }
    if (details.isNotEmpty()) into.addView(detailsToggle(details).spaced(top = Space.S2))
  }

  /**
   * What moves and where, as the kit's card rows. A verified simulation gives the amounts; with
   * none, the exact amount still comes from the transaction itself. The party that receives the
   * funds is a row of its own, in the short form; the whole address is in the details.
   */
  private fun transactionCard(transaction: TransactionView): View {
    val rows = mutableListOf<View>()
    val simulation = model.simulation
    if (simulation is SimulationView.Success) {
      if (simulation.deltas.isEmpty() && simulation.approvals.isEmpty()) rows += context.listRow(Copy.NOTHING_LEAVES)
      simulation.deltas.forEach { rows += deltaRow(it) }
    } else {
      val headline = SheetFacts.headline(model) ?: transaction.value
      rows += context.listRow(
        Copy.YOU_SEND,
        sub = SheetFacts.recipientShort(model)?.let(Copy::sendTo),
        value = SheetFacts.shown(headline),
        lead = context.rowMark(Glyph.Send),
      )
    }
    val recipient = SheetFacts.recipientShort(model)
    val callsContract = transaction.transfer == null && recipient != null && transaction.dataHex.isNotEmpty()
    rows += context.listRow(
      if (callsContract) Copy.CONTRACT else Copy.TO,
      sub = SheetFacts.contractNote(model),
      value = recipient ?: Copy.CONTRACT_CREATION,
      valueSub = model.chainName,
      lead = context.rowMark(Glyph.Link),
    ).also { it.testId("sign-recipient") }
    SheetFacts.cardAddresses(model).firstOrNull { it.role == AddressRole.Recipient }?.let { rows += fullAddress(it.address) }
    rows += context.listRow(
      Copy.NETWORK_FEE,
      sub = Copy.feePaidTo(model.chainName),
      value = SheetFacts.feeBrief(model) ?: transaction.feeCap.text,
      valueSub = Copy.FEE_AT_MOST,
      lead = context.rowMark(Glyph.Gas),
    )
    return context.card(*rows.toTypedArray())
  }

  /** Never behind a toggle: the whole address, in the kit's groups, under the row that names it. */
  private fun fullAddress(address: String): View =
    context.addressBlock(address, ADDRESS_SP, Gravity.START).spaced(bottom = Space.S2_5)

  /** The kit's operator card: who can move what, for how long, and that nothing leaves now. */
  private fun grantCard(card: GrantCard): View {
    val rows = mutableListOf<View>(
      context.listRow(card.title, sub = card.collection, value = card.scope, valueSub = card.lasts, lead = context.rowMark(Glyph.Image)),
    )
    if (card.leavesNothing) rows += context.listRow(Copy.LEAVES_NOW, value = Copy.NOTHING, lead = context.rowMark(Glyph.Send))
    card.verifiedOperator?.let {
      rows += context.listRow(Copy.CONTRACT, sub = Copy.verifiedName(it), value = card.operatorShort, valueSub = card.chainName, lead = context.rowMark(Glyph.Link))
    }
    SheetFacts.cardAddresses(model).firstOrNull { it.role == AddressRole.Operator }?.let { rows += fullAddress(it.address) }
    return context.card(*rows.toTypedArray()).also { it.testId("sign-grant") }
  }

  /** A sign and a word come with the colour, so nothing depends on seeing green. */
  private fun deltaRow(amount: SheetAmount): View {
    val leaves = amount.text.startsWith("−") || amount.text.startsWith("-")
    val shown = SheetFacts.shown(amount).let { if (leaves) it else "+" + it.removePrefix("+") }
    return context.listRow(if (leaves) Copy.YOU_SEND else Copy.YOU_GET, value = shown, valueColor = if (leaves) Palette.textPrimary else Palette.safe)
  }

  private fun sectionCard(section: SheetSection): View {
    val tint = when (section.tone) {
      Tone.Red -> Palette.danger
      Tone.Caution -> Palette.textPrimary
      Tone.Neutral -> Palette.textSecondary
    }
    val rows = mutableListOf<View>(context.text(section.title, SECTION_TITLE_SP, tint, bold = true).spaced(top = Space.S2_5))
    section.body?.let { rows += context.text(it, 14f, Palette.textSecondary).paragraph().spaced(top = Space.S1) }
    section.rows.forEach { rows += if (it.value.isEmpty()) context.text(it.path, 14f).spaced(top = Space.S2) else kv(it.path, it.value) }
    rows.last().spaced(bottom = Space.S2_5)
    val card = context.card(*rows.toTypedArray())
    if (section.tone == Tone.Red) card.background = context.roundedBackground(Palette.dangerBackground, Radius.TILE)
    return card
  }

  private fun messageCard(text: String): View {
    val capped = text.length > MESSAGE_LIMIT
    val body = context.text(if (capped) text.take(MESSAGE_LIMIT) else text, 15f).paragraph()
    val card = context.card(
      context.text(Copy.MESSAGE, 13f, Palette.textSecondary, bold = true).spaced(top = Space.S2_5),
      body.spaced(top = Space.S1, bottom = Space.S2_5),
    )
    if (capped) {
      card.addView(
        context.pillButton(Copy.SHOW_FULL_MESSAGE, ButtonKind.Ghost, ButtonSize.Small) { }.also { more ->
          more.setOnClickListener {
            body.text = text
            more.visibility = View.GONE
          }
        },
      )
    }
    return card
  }

  private fun transactionDetails(transaction: TransactionView): List<View> =
    SheetFacts.detailRows(model).map { (field, value) ->
      when (field) {
        DetailField.Network -> kv(Copy.NETWORK, value)
        DetailField.From -> kv(Copy.FROM, value)
        DetailField.To -> kv(if (transaction.transfer == null) Copy.TO else Copy.CONTRACT, value.ifEmpty { Copy.CONTRACT_CREATION })
        DetailField.Recipient -> kv(Copy.TO, value)
        DetailField.TransferAmount -> kv(Copy.AMOUNT, value)
        DetailField.Nonce -> kv(Copy.NONCE, Copy.nonceRead(value))
        DetailField.NetworkFee -> kv(Copy.NETWORK_FEE, value)
        DetailField.L1Fee -> kv(Copy.L1_FEE, value)
        DetailField.RawData -> kv(Copy.RAW_DATA, value)
      }
    } + kv(Copy.GAS_LIMIT, transaction.gasLimit.toString())

  /** The kit's details toggle: a grey label with a chevron that turns, and the rows below it. */
  private fun detailsToggle(rows: List<View>): View {
    val list = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      visibility = View.GONE
      rows.forEach(::addView)
    }
    val chevron = GlyphView(context, Glyph.ChevronDown, Palette.textSecondary, CHEVRON)
    val toggle = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      minimumHeight = context.dp(Sizes.TOUCH_MIN)
      setPadding(context.dp(Space.S1), 0, context.dp(Space.S1), 0)
      addView(context.text(Copy.DETAILS, DETAILS_SP, Palette.textSecondary, bold = true))
      addView(chevron.spaced(start = Space.S1))
      layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT)
      contentDescription = Copy.DETAILS
      isClickable = true
      isFocusable = true
      asToggleButton { list.visibility == View.VISIBLE }
      pressable(soft = true)
      setOnClickListener {
        val open = list.visibility == View.GONE
        list.visibility = if (open) View.VISIBLE else View.GONE
        chevron.spring(DynamicAnimation.ROTATION, if (open) HALF_TURN else 0f, Springs.smooth)
        if (open) {
          list.alpha = 0f
          list.spring(DynamicAnimation.ALPHA, 1f, Springs.smooth)
        }
        sendAccessibilityEvent(AccessibilityEvent.TYPE_VIEW_CLICKED)
      }
    }
    return context.column(toggle, list)
  }

  /** One line of the details: a grey label and the value on the right, wrapped and never cut. */
  private fun kv(label: String, value: String): View =
    if ('\n' in value) stackedKv(label, value) else LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      setPadding(context.dp(Space.S1), context.dp(Space.S2), context.dp(Space.S1), context.dp(Space.S2))
      // Both sides share the width, so a long label cannot squeeze an address into one
      // character per line.
      addView(context.text(label, KV_SP, Palette.textSecondary), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, KV_LABEL_WEIGHT))
      addView(
        context.text(value, KV_SP, gravity = Gravity.END, weight = WEIGHT_MEDIUM).tabular(),
        LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, KV_VALUE_WEIGHT).apply { marginStart = context.dp(Space.S3) },
      )
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
      isFocusable = true
      contentDescription = "$label, $value"
    }

  /** A value of several lines, such as a call's arguments, goes under its label at full width. */
  private fun stackedKv(label: String, value: String): View =
    LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(context.dp(Space.S1), context.dp(Space.S2), context.dp(Space.S1), context.dp(Space.S2))
      addView(context.text(label, KV_SP, Palette.textSecondary))
      addView(context.text(value, KV_SP, weight = WEIGHT_MEDIUM).tabular().spaced(top = Space.S1))
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
      isFocusable = true
      contentDescription = "$label, $value"
    }

  /**
   * The question, with the core's answers as full-width secondary buttons in the order the core
   * gave them. Every answer looks the same until one is picked, so the look never gives the true
   * one away.
   */
  private fun chipsSection(question: IntentOptions): View =
    LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      addView(context.text(Copy.INTENT_ASK, SECTION_TITLE_SP, bold = true).asHeading().spaced(bottom = Space.S1))
      question.chips.forEach { chip ->
        val view = chipView(chip)
        chipViews[chip.id] = view
        addView(view.spaced(top = Space.S2))
      }
    }

  private fun chipView(chip: IntentChip): TextView =
    context.pillButton(chip.label, ButtonKind.Secondary, ButtonSize.Medium) {
      events.trySend(SheetEvent.Pick(chip.id))
    }.apply {
      // A long answer wraps to a second line inside the pill instead of touching its edge.
      setPadding(paddingStart, context.dp(Space.S2), paddingEnd, context.dp(Space.S2))
      testId("intent-chip-${chip.id}")
      styleChip(this, ChipLook.Rest)
    }

  private enum class ChipLook { Rest, Selected, Refused, Locked }

  /**
   * An open answer is the kit's secondary button; the chosen one turns primary; a refused decoy is
   * dimmed and struck through. Once a pick is being checked or has cleared, the others are locked
   * and drawn as the kit's disabled button, so they do not look like something to tap.
   */
  private fun styleChip(view: TextView, look: ChipLook) {
    val kind = if (look == ChipLook.Selected) ButtonKind.Primary else ButtonKind.Secondary
    view.setTextColor(if (look == ChipLook.Refused || look == ChipLook.Locked) Palette.textDisabled else kind.ink())
    view.alpha = if (look == ChipLook.Locked) LOCKED_ALPHA else 1f
    view.paintFlags = if (look == ChipLook.Refused) view.paintFlags or Paint.STRIKE_THRU_TEXT_FLAG else view.paintFlags and Paint.STRIKE_THRU_TEXT_FLAG.inv()
    view.background = context.roundedBackground(kind.fill(), Radius.FULL)
  }

  /** The core is comparing a pick: the chips wait, so a second tap cannot race the first. */
  fun comparing(chipId: String) {
    chipViews.forEach { (id, view) ->
      view.isEnabled = false
      styleChip(view, if (id == chipId) ChipLook.Selected else ChipLook.Locked)
    }
    noteRow.visibility = View.GONE
    status.text = Copy.STATUS_CHECKING
  }

  /** The comparison could not run. Nothing was cleared and the question stays open. */
  fun comparisonFailed() {
    chipViews.forEach { (_, view) ->
      view.isEnabled = true
      styleChip(view, ChipLook.Rest)
    }
    status.text = Copy.STATUS_INTENT_ASK
    failure.text = Copy.SIGN_FAILED
    failure.visibility = View.VISIBLE
  }

  /**
   * The core's verdict on a pick, drawn in the same sheet. A decoy is struck and the question stays
   * open with nothing to sign. Any other pick locks the chips and runs the checks again, and the
   * control the core's outcome calls for arrives once the last one has landed, red when the core
   * asked for a hold or the user was not sure.
   */
  fun answered(chip: IntentChip, result: ChoiceResult) {
    val question = options ?: return
    failure.visibility = View.GONE
    val verdict = IntentAnswer.of(question, chip, result)
    answer = verdict
    showNote(verdict)
    if (verdict is IntentAnswer.Wrong) {
      askAgain(chip, verdict)
      return
    }
    pickOpen = false
    val prepared = result.prepared
    model = prepared.sheet.copy(intentResult = result.status)
    outcome = prepared.outcome
    reverted = model.simulation is SimulationView.Reverted
    // Not being sure never gets an easier control than the red hold.
    holdRequired = result.holdRequired || verdict is IntentAnswer.Unsure
    val before = controller
    controller = SheetController(outcome, reverted, twoStepInsteadOfHold = context.holdUnavailable(), checksPending = !reduced)
    if (before.overlayDetected) controller.overlayObscured()
    chipViews.forEach { (id, view) ->
      view.isEnabled = result.blocked
      styleChip(
        view,
        when {
          result.blocked -> ChipLook.Rest
          id == chip.id -> ChipLook.Selected
          else -> ChipLook.Locked
        },
      )
    }
    closeButton?.apply {
      contentDescription = SheetChecks.closeLabel(outcome)
      testId(SheetChecks.closeTestId(outcome))
    }
    renderWarnings()
    renderControl()
    restartChecks()
    status.announceForAccessibility(verdict.note?.text ?: status.text)
  }

  /** A refused decoy: the sheet goes back to the question it first asked, with the chip struck and nothing to sign. */
  private fun askAgain(chip: IntentChip, verdict: IntentAnswer.Wrong) {
    pickOpen = true
    model = firstModel
    outcome = firstOutcome
    reverted = model.simulation is SimulationView.Reverted
    holdRequired = false
    controller = SheetController(outcome, reverted, twoStepInsteadOfHold = context.holdUnavailable(), checksPending = false, intentPending = true)
    chipViews.forEach { (id, view) ->
      view.isEnabled = true
      styleChip(view, if (id == chip.id) ChipLook.Refused else ChipLook.Rest)
    }
    closeButton?.apply {
      contentDescription = SheetChecks.closeLabel(outcome)
      testId(SheetChecks.closeTestId(outcome))
    }
    checks = currentChecks()
    resetRows()
    status.text = verdict.status(fallback = Copy.STATUS_INTENT_ASK)
    eyes.setMood(GuardianMood.Warn)
    renderWarnings()
    renderControl()
    controlSlot.haptic(Haptic.Error)
    noteRow.announceForAccessibility(verdict.note?.text.orEmpty())
    // The red line is what the user must read next, with room left under it for the question to be seen again.
    noteRow.post { bringIntoView(noteRow, below = NOTE_ROOM) }
  }

  private fun showNote(verdict: IntentAnswer) {
    val line = verdict.note
    if (line == null) {
      noteRow.visibility = View.GONE
      return
    }
    val color = when (line.tone) {
      NoteTone.Neutral -> Palette.textSecondary
      NoteTone.Danger -> Palette.danger
      NoteTone.Warning -> Palette.warning
    }
    noteGlyph.glyph = if (line.tone == NoteTone.Neutral) Glyph.Check else Glyph.Alert
    noteGlyph.tint = color
    noteText.setTextColor(color)
    noteText.text = line.text
    noteRow.visibility = View.VISIBLE
  }

  /** Fresh rows for the current checks, each still scanning. */
  private fun resetRows() {
    landings.forEach(controlSlot::removeCallbacks)
    landings.clear()
    checkRows = checks.map { CheckRowView(context, it.title) }
    checksList.removeAllViews()
    checkRows.forEach(checksList::addView)
  }

  /** The kit runs the checks again after every accepted pick, so the new verdict is seen landing. */
  private fun restartChecks() {
    checks = currentChecks()
    resetRows()
    if (controller.checksPending) scheduleChecks() else landAllChecks()
  }

  /** Scrolls so that the bottom of [target] and [below] dp under it are on screen; never scrolls up. */
  private fun bringIntoView(target: View, below: Int) {
    val body = scroll.getChildAt(0) as? ViewGroup ?: return
    val rect = Rect(0, 0, target.width, target.height + context.dp(below))
    body.offsetDescendantRectToMyCoords(target, rect)
    scroll.requestChildRectangleOnScreen(body, rect, reduced)
  }

  private fun renderControl() {
    val step = controller.step
    val twoStep = step as? SheetStep.Control
    val reusable = !controller.overlayDetected && !controller.reviewPending && !controller.checksPending &&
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
      put(context.banner(BannerKind.Danger, Copy.OVERLAY_TITLE, Copy.OVERLAY_BODY))
      return
    }
    // The control waits, drawn but inactive, until the last check has landed.
    if (controller.checksPending) {
      if (step is SheetStep.Control) put(holdButton().apply { isEnabled = false })
      return
    }
    if (controller.reviewPending && step != SheetStep.Intent) {
      put(
        context.pillButton(Copy.SCROLL_TO_REVIEW, ButtonKind.Secondary, glyph = Glyph.Info) { }.apply {
          // Unavailable is a state the system announces, so the text stays readable at full strength.
          isEnabled = false
        },
      )
      return
    }
    val view: View? = when (step) {
      // Nothing is offered until a pick is accepted, but the room is kept so the sheet does not jump when it arrives.
      SheetStep.Intent -> View(context).apply { minimumHeight = context.dp(Sizes.BUTTON_LG) }
      SheetStep.Blocked -> context.banner(BannerKind.Danger, Copy.SIGNING_BLOCKED, blockedReason())
      SheetStep.RevertGate -> context.pillButton(Copy.SIGN_ANYWAY, ButtonKind.DangerSoft) {
        controller.signAnyway()
        renderControl()
      }.testId("sign-anyway")
      is SheetStep.Acknowledge -> CheckBox(context).apply {
        text = Copy.ACKNOWLEDGE_FAILURE
        setTextColor(Palette.textPrimary)
        typeface = context.face(WEIGHT_MEDIUM)
        buttonTintList = android.content.res.ColorStateList.valueOf(Palette.warning)
        isChecked = step.ticked
        minHeight = context.dp(Sizes.TOUCH_MIN)
        setOnCheckedChangeListener { _, ticked ->
          controller.acknowledge(ticked)
          renderControl()
        }
      }
      is SheetStep.Control -> when (step.gesture) {
        Gesture.TwoStepSign, Gesture.TwoStepConfirm -> twoStepButton.also { showTwoStepLabel(step.gesture == Gesture.TwoStepConfirm, announce = false) }
        Gesture.Hold -> holdButton()
      }
      SheetStep.Presence -> null
      SheetStep.Signing -> context.text(Copy.SIGNING, 16f, Palette.textSecondary, bold = true, gravity = Gravity.CENTER).apply { minHeight = context.dp(Sizes.BUTTON_LG) }
    }
    if (view != null) put(view)
  }

  private fun put(view: View) {
    controlSlot.addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
  }

  /** White for a clear request; red and "Hold to sign anyway" when the checks could not be sure. */
  private fun holdButton(): HoldButton {
    val label = when {
      controller.requiresPin -> Copy.GUARDED_HOLD
      danger -> Copy.HOLD_ANYWAY
      else -> Copy.HOLD_TO_SIGN
    }
    return HoldButton(
      context,
      label,
      outcome.holdMillis,
      onAssistiveSign = ::armedFromAction,
      kind = if (danger) HoldKind.Danger else HoldKind.Primary,
    ) { if (controller.holdCompleted()) events.trySend(SheetEvent.RequestPresence) }.testId("sign-hold")
  }

  /** The first red reason says why in the user's terms; the generic line covers the rest. */
  private fun blockedReason(): String =
    SheetFacts.warnings(model, blocked = true, overlay = false, deviceWarning = false)
      .firstOrNull { it.severity == LineSeverity.Red }
      ?.let(::reasonText)
      ?: Copy.BLOCKED_BODY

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

  private fun CheckMark.status(): CheckStatus =
    when (this) {
      CheckMark.Pass -> CheckStatus.Pass
      CheckMark.Warn -> CheckStatus.Warn
      CheckMark.Fail -> CheckStatus.Fail
    }

  private companion object {
    const val MESSAGE_LIMIT = 4096
    const val MAX_PINNED = 3
    const val FIRST_CHECK_MILLIS = 650L
    const val NEXT_CHECK_MILLIS = 480L
    const val DOMAIN_UNCONFIRMED = "dapp_domain_unconfirmed"
    const val PAGE_TITLE_SP = 30f
    const val PAGE_TITLE_TRACKING = -0.04f
    const val STATUS_SP = 14.5f
    const val EYES_WIDTH = 56
    const val EYES_HEIGHT = 32
    const val CHIP_SP = 14f
    const val CHIP_LINES = 2
    const val CHIP_HEIGHT = 36
    const val FAV_SIZE = 28
    const val FAV_ICON = 14
    const val CHECK_ICON = 16
    const val SECTION_TITLE_SP = 16.5f
    const val FROM_SP = 14.5f
    const val ADDRESS_SP = 14.5f
    const val DETAILS_SP = 14f
    const val KV_SP = 14f
    const val KV_LABEL_WEIGHT = 2f
    const val KV_VALUE_WEIGHT = 3f
    const val CHEVRON = 16
    const val HALF_TURN = 180f
    const val BOTTOM_PADDING = 30
    // The kit's disabled button.
    const val LOCKED_ALPHA = 0.35f
    const val NOTE_SP = 14f
    const val NOTE_LINE_HEIGHT = 1.45f
    const val NOTE_ICON = 16
    const val NOTE_ROOM = 64
  }
}
