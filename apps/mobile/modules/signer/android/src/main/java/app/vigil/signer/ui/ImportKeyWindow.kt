package app.vigil.signer.ui

import android.app.Activity
import android.content.ClipboardManager
import android.graphics.Typeface
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.text.style.StyleSpan
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.dynamicanimation.animation.DynamicAnimation
import app.vigil.signer.core.AddressGroups
import app.vigil.signer.core.ImportKeyText
import app.vigil.signer.logic.SecretPurpose
import kotlinx.coroutines.channels.Channel

/** What the key window reports. Every byte array belongs to the receiver, who wipes it. */
internal sealed interface ImportKeyEvent {
  /** The typed text, once it is long enough to be a key; [generation] says which edit it came from. */
  class Typed(val text: ByteArray, val generation: Int) : ImportKeyEvent

  class Submit(val text: ByteArray) : ImportKeyEvent

  data object Cancel : ImportKeyEvent
}

/**
 * The window a private key is typed or pasted into, as the kit draws it: a close button and the
 * "screenshots blocked" chip on top, the field, a paste button, and under them the wallet the key
 * would add, in the same window, so what is imported is what was read. Nothing about the key leaves
 * this window except as the bytes of an event. Back and Cancel close it.
 */
internal class ImportKeyWindow(host: Activity, rules: SecretRules) : SecureDialog(host, onBack = { }) {
  val events = Channel<ImportKeyEvent>(Channel.UNLIMITED)

  private var generation = 0
  private var submitting = false
  private val field = SecretField(
    context,
    SecretPurpose.ImportKey,
    Copy.IMPORT_KEY_LABEL,
    submitLabel = null,
    rules,
    SecretEncoding.Ascii,
    onSubmit = { events.trySend(ImportKeyEvent.Submit(it)) },
    onKeyTyped = ::typed,
  )
  private val error = errorLine()
  private val wallet = walletCard()
  private val walletRows = LinearLayout(context).apply {
    orientation = LinearLayout.VERTICAL
    gravity = Gravity.CENTER_HORIZONTAL
  }
  private val importButton = context.pillButton(Copy.IMPORT_CONFIRM) { submit() }

  init {
    val header = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      addView(context.iconButton(Glyph.Close, Copy.CANCEL) { closeWindow() })
      addView(View(context), LinearLayout.LayoutParams(0, 0, 1f))
      addView(context.badge(Copy.IMPORT_KEY_CHIP, BadgeTone.Neutral, Glyph.EyeOff))
    }
    val content = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(context.dp(Space.GUTTER), context.dp(Space.S2), context.dp(Space.GUTTER), 0)
      addView(header)
      addView(context.text(Copy.IMPORT_KEY_TITLE, Typography.title2.size, bold = true).asHeading().spaced(top = Space.S2_5, start = Space.S1))
      addView(context.text(Copy.IMPORT_KEY_BODY, Typography.sub.size, Palette.textSecondary).paragraph().spaced(top = Space.S2, start = Space.S1, end = Space.S1))
      addView(field.spaced(top = Space.S5))
      addView(pasteRow().spaced(top = Space.S2_5))
      addView(error.spaced(top = Space.S2_5))
      addView(wallet.spaced(top = Space.S3_5))
    }
    val footer = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(context.dp(Space.GUTTER), context.dp(Space.S4), context.dp(Space.GUTTER), context.dp(Space.S4))
      addView(importButton)
      addView(context.pillButton(Copy.CANCEL, ButtonKind.Ghost) { closeWindow() }.spaced(top = Space.S2_5))
    }
    setImportable(false)
    setScreen(
      LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        addView(ScrollView(context).apply { addView(content, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT) }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        addView(footer)
      },
      Copy.IMPORT_KEY_TITLE,
    )
    onBackPressedDispatcher.addCallback(
      this,
      object : androidx.activity.OnBackPressedCallback(true) {
        override fun handleOnBackPressed() = closeWindow()
      },
    )
    setOnShowListener { field.focus() }
  }

  /** The wallet [address] belongs to, for an edit that is still the latest; the Import button wakes. */
  fun showWallet(forGeneration: Int, address: String) {
    if (forGeneration != generation) return
    fill(address)
    wallet.contentDescription = "${Copy.IMPORT_CONFIRM_TITLE}. $address"
    reveal(wallet)
    setImportable(true)
    wallet.announceForAccessibility(Copy.IMPORT_CONFIRM_TITLE)
  }

  /** A refusal that belongs under the field, for an edit that is still the latest. */
  fun showRefusal(forGeneration: Int, line: String) {
    if (forGeneration != generation) return
    showError(line)
  }

  /** Lets the person try again after the key was refused at the last step. */
  fun reset() {
    submitting = false
    field.render(FieldState.Idle)
    setImportable(false)
    wallet.visibility = View.GONE
    field.focus()
  }

  override fun dismiss() {
    field.clear()
    super.dismiss()
  }

  private fun typed(text: ByteArray) {
    if (submitting) {
      text.fill(0)
      return
    }
    generation += 1
    setImportable(false)
    wallet.visibility = View.GONE
    val malformed = ImportKeyText.hasNonHex(text)
    showError(if (malformed) Copy.IMPORT_KEY_INVALID else null)
    // A key needs 64 digits, so anything shorter is still being typed and is not worth checking.
    if (malformed || text.size < KEY_DIGITS) {
      text.fill(0)
      return
    }
    events.trySend(ImportKeyEvent.Typed(text, generation))
  }

  private fun submit() {
    if (!importButton.isEnabled) return
    submitting = true
    setImportable(false)
    importButton.text = Copy.IMPORT_KEY_BUSY
    field.setSubmitReady(true)
    field.submit()
  }

  private fun closeWindow() {
    field.clear()
    events.trySend(ImportKeyEvent.Cancel)
  }

  private fun setImportable(on: Boolean) {
    importButton.isEnabled = on
    importButton.alpha = if (on) 1f else Sizes.DISABLED_ALPHA
    if (!submitting) importButton.text = Copy.IMPORT_CONFIRM
    field.setSubmitReady(on)
  }

  private fun showError(line: String?) {
    error.visibility = if (line == null) View.GONE else View.VISIBLE
    (error.getChildAt(1) as TextView).text = line.orEmpty()
    if (line != null) error.announceForAccessibility(line)
  }

  private fun errorLine(): LinearLayout =
    LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      visibility = View.GONE
      addView(GlyphView(context, Glyph.Alert, Palette.danger, Sizes.ICON_SM).apply { importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO })
      addView(context.text("", Typography.footnote.size, Palette.danger).paragraph().spaced(start = Space.S1_5), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
    }

  private fun pasteRow(): View =
    LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      addView(context.pillButton(Copy.IMPORT_KEY_PASTE, ButtonKind.Secondary, ButtonSize.Small, Glyph.Clipboard) { paste() }.also {
        it.layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT)
      })
      addView(View(context), LinearLayout.LayoutParams(0, 0, 1f))
      addView(context.text(Copy.IMPORT_KEY_PASTE_NOTE, Typography.footnote.size - 0.5f, Palette.textTertiary, gravity = Gravity.END), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.4f))
    }

  // The text goes straight from the clipboard into the field and the clipboard is emptied at once.
  private fun paste() {
    val clipboard = context.getSystemService(android.content.Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return
    val item = clipboard.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)
    val pasted = item?.coerceToText(context)
    if (!pasted.isNullOrEmpty()) field.insert(pasted)
    ClipboardWipe.run(context)
    field.focus()
  }

  private fun walletCard(): LinearLayout =
    LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      visibility = View.GONE
      isFocusable = true
      background = context.roundedBackground(Palette.surface1, Radius.TILE)
      setPadding(context.dp(Space.S4), context.dp(Space.S4), context.dp(Space.S4), context.dp(Space.S4))
      addView(context.text(Copy.IMPORT_CONFIRM_TITLE, Typography.footnote.size - 0.5f, Palette.textTertiary, gravity = Gravity.CENTER).also { it.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO })
      addView(walletRows.spaced(top = Space.S2_5))
    }

  private fun fill(address: String) {
    walletRows.removeAllViews()
    AddressGroups.rows(address).forEach { row ->
      val line = SpannableStringBuilder()
      row.forEachIndexed { index, group ->
        if (index > 0) line.append(' ')
        val start = line.length
        line.append(group.text)
        val ink = if (group.emphasised) Palette.textPrimary else Palette.textSecondary
        line.setSpan(ForegroundColorSpan(ink), start, line.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        if (group.emphasised) line.setSpan(StyleSpan(Typeface.BOLD), start, line.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
      }
      val view = context.text(line, ADDRESS_SP, Palette.textSecondary, gravity = Gravity.CENTER).tabular().apply {
        typeface = Typeface.MONOSPACE
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
      }
      walletRows.addView(view.spaced(top = if (walletRows.childCount == 0) 0 else Space.S1))
    }
  }

  // The card drops in from just above on the smooth spring, as the kit's slot does.
  private fun reveal(view: View) {
    view.visibility = View.VISIBLE
    view.alpha = 0f
    view.translationY = -context.dp(Space.S1_5).toFloat()
    view.spring(DynamicAnimation.ALPHA, 1f, Springs.smooth)
    view.spring(DynamicAnimation.TRANSLATION_Y, 0f, Springs.smooth)
  }

  private companion object {
    const val KEY_DIGITS = 64
    const val ADDRESS_SP = 17f
  }
}
