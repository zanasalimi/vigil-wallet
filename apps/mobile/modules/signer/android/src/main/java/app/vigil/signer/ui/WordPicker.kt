package app.vigil.signer.ui

import android.app.Activity
import android.app.AlertDialog
import android.content.ClipData
import android.content.ClipboardManager
import android.os.Build
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.GridLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import app.vigil.signer.logic.PhraseParse
import app.vigil.signer.logic.PhraseParser
import app.vigil.signer.logic.PhrasePicker
import app.vigil.signer.logic.SeedWords
import app.vigil.signer.logic.WordLookup
import kotlinx.coroutines.channels.Channel

internal sealed interface PickerEvent {
  class Submit(val packed: ByteArray) : PickerEvent

  data object Cancel : PickerEvent
}

/**
 * Entering a recovery phrase to import it. Words are chosen from the shared BIP-39 list with
 * on-screen letters and suggestions, so the system keyboard, its dictionary and its clipboard
 * history never see them. The only text route in is Paste, which clears the clipboard.
 */
internal class WordPickerView(
  private val host: Activity,
  private val lookup: WordLookup,
) : SecureDialog(host, onBack = { }) {
  val events = Channel<PickerEvent>(Channel.UNLIMITED)

  private val picker = PhrasePicker(lookup)
  private val slots = ArrayList<TextView>()
  private val grid = GridLayout(context).apply { columnCount = COLUMNS }
  private val suggestionRow = LinearLayout(context).apply { orientation = LinearLayout.HORIZONTAL }
  private val message = context.text("", 14f, Palette.danger)
  private lateinit var importButton: View
  private lateinit var twelve: TextView
  private lateinit var twentyFour: TextView

  init {
    setScreen(layout(), Copy.PICKER_TITLE)
    rebuildSlots()
    refresh()
    onBackPressedDispatcher.addCallback(
      this,
      object : androidx.activity.OnBackPressedCallback(true) {
        override fun handleOnBackPressed() = leave()
      },
    )
  }

  /** A phrase whose checksum failed. No slot is highlighted: the checksum does not say which word is wrong. */
  fun showChecksumError() = showMessage(Copy.BAD_CHECKSUM)

  private fun showMessage(text: String) {
    message.text = text
    message.announceForAccessibility(text)
  }

  private fun leave() {
    if (picker.filled == 0) {
      finish()
      return
    }
    AlertDialog.Builder(host)
      .setTitle(Copy.CLEAR_WORDS_TITLE)
      .setMessage(Copy.CLEAR_WORDS_BODY)
      .setNegativeButton(Copy.KEEP_EDITING, null)
      .setPositiveButton(Copy.CLEAR) { _, _ -> finish() }
      .show()
  }

  private fun finish() {
    picker.wipe()
    events.trySend(PickerEvent.Cancel)
  }

  override fun dismiss() {
    picker.wipe()
    slots.forEach { it.text = "" }
    super.dismiss()
  }

  private fun layout(): View {
    val letters = listOf("qwertyuiop", "asdfghjkl", "zxcvbnm")
    val keyboard = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
    letters.forEachIndexed { rowIndex, row ->
      val line = LinearLayout(context).apply { gravity = Gravity.CENTER }
      row.forEach { line.addView(letterKey(it.toString()) { picker.type(it); message.text = ""; refresh() }, keyParams()) }
      if (rowIndex == letters.lastIndex) line.addView(deleteKey { picker.backspace(); refresh() }, keyParams(wide = true))
      keyboard.addView(line)
    }
    twelve = segment(Copy.WORDS_12) { switchTo(12) }
    twentyFour = segment(Copy.WORDS_24) { switchTo(24) }
    importButton = context.pillButton(Copy.IMPORT) { submit() }
    val paste = context.pillButton(Copy.PASTE, ButtonKind.Secondary, ButtonSize.Medium) { paste() }
    val toggle = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      addView(twelve, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
      addView(twentyFour, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
    }
    val content = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(context.dp(Space.GUTTER), context.dp(Space.S4), context.dp(Space.GUTTER), context.dp(Space.S4))
      addView(context.title(Copy.PICKER_TITLE).asHeading())
      addView(context.text(Copy.PICKER_BODY, 15f, Palette.textSecondary).spaced(top = Space.S2, bottom = Space.S3))
      addView(toggle)
      addView(grid.spaced(top = Space.S3))
      addView(HorizontalScrollView(context).apply { addView(suggestionRow) }.spaced(top = Space.S2))
      addView(keyboard.spaced(top = Space.S2))
      addView(message.spaced(top = Space.S2))
      addView(paste.spaced(top = Space.S2))
      addView(importButton.spaced(top = Space.S2))
    }
    return ScrollView(context).apply {
      addView(content, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    }
  }

  private fun keyParams(wide: Boolean = false) =
    LinearLayout.LayoutParams(context.dp(if (wide) WIDE_KEY else KEY), context.dp(Sizes.TOUCH_MIN)).apply {
      setMargins(context.dp(1), context.dp(2), context.dp(1), context.dp(2))
    }

  private fun letterKey(label: String, description: String = label, onTap: () -> Unit): View =
    context.text(label, 18f, gravity = Gravity.CENTER).apply {
      background = context.roundedBackground(Palette.surface1, Radius.XS)
      contentDescription = description
      isClickable = true
      isFocusable = true
      asButton()
      testId("word-key-$description")
      setOnClickListener { onTap() }
    }

  private fun deleteKey(onTap: () -> Unit): View =
    FrameLayout(context).apply {
      background = context.roundedBackground(Palette.surface1, Radius.XS)
      addView(GlyphView(context, Glyph.Backspace, Palette.textPrimary, Sizes.ICON_MD), FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER))
      contentDescription = Copy.DELETE
      isClickable = true
      isFocusable = true
      asButton()
      testId("word-key-${Copy.DELETE}")
      setOnClickListener { onTap() }
    }

  private fun segment(label: String, onTap: () -> Unit): TextView =
    context.text(label, 15f, gravity = Gravity.CENTER).apply {
      minHeight = context.dp(Sizes.TOUCH_MIN)
      isClickable = true
      isFocusable = true
      asButton()
      setOnClickListener { onTap() }
    }

  private fun switchTo(count: Int) {
    picker.setWordCount(count)
    rebuildSlots()
    refresh()
  }

  private fun rebuildSlots() {
    grid.removeAllViews()
    slots.clear()
    for (position in 0 until picker.wordCount) {
      val cell = context.text("", 15f).apply {
        setPadding(context.dp(Space.S2), context.dp(Space.S2), context.dp(Space.S2), context.dp(Space.S2))
        minHeight = context.dp(Sizes.TOUCH_MIN)
        gravity = Gravity.CENTER_VERTICAL
        isClickable = true
        isFocusable = true
        asButton()
        setOnClickListener {
          picker.select(position)
          refresh()
        }
        testId("word-slot-${position + 1}")
      }
      slots += cell
      val params = GridLayout.LayoutParams(GridLayout.spec(GridLayout.UNDEFINED, 1f), GridLayout.spec(GridLayout.UNDEFINED, 1f))
      params.width = 0
      params.setMargins(context.dp(Space.S1), context.dp(Space.S1), context.dp(Space.S1), context.dp(Space.S1))
      grid.addView(cell, params)
    }
  }

  private fun refresh() {
    slots.forEachIndexed { position, cell ->
      val word = picker.slot(position)
      val selected = position == picker.selected
      cell.text = when {
        word != PhrasePicker.EMPTY -> "${position + 1}  ${lookup.word(word)}"
        selected && picker.prefix.isNotEmpty() -> "${position + 1}  ${picker.prefix}"
        else -> "${position + 1}"
      }
      cell.contentDescription = if (word != PhrasePicker.EMPTY) Copy.wordSlot(position + 1) + ", " + lookup.word(word) else Copy.wordSlot(position + 1) + ", " + Copy.EMPTY_SLOT
      cell.background = context.roundedBackground(
        if (selected) Palette.surface3 else Palette.surface1,
        Radius.CELL,
        if (selected) Palette.textSecondary else null,
      )
    }
    suggestionRow.removeAllViews()
    picker.suggestions.forEach { word ->
      suggestionRow.addView(
        context.text(lookup.word(word), 16f, gravity = Gravity.CENTER).apply {
          background = context.roundedBackground(Palette.surface2, Radius.FULL)
          setPadding(context.dp(Space.S4), 0, context.dp(Space.S4), 0)
          minHeight = context.dp(Sizes.TOUCH_MIN)
          isClickable = true
          isFocusable = true
          asButton()
          testId("word-suggestion-${lookup.word(word)}")
          setOnClickListener {
            picker.choose(word)
            refresh()
          }
        },
        LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginEnd = context.dp(Space.S2) },
      )
    }
    twelve.setTextColor(if (picker.wordCount == 12) Palette.textPrimary else Palette.textSecondary)
    twentyFour.setTextColor(if (picker.wordCount == 24) Palette.textPrimary else Palette.textSecondary)
    importButton.isEnabled = picker.complete
    importButton.alpha = if (picker.complete) 1f else Sizes.DISABLED_ALPHA
  }

  private fun submit() {
    val packed = picker.packed() ?: return
    events.trySend(PickerEvent.Submit(packed))
  }

  private fun paste() {
    val clipboard = context.getSystemService(ClipboardManager::class.java) ?: return
    val text = clipboard.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(context)?.toString().orEmpty()
    // Whatever it was, it leaves the clipboard; only recognised words reach the screen.
    when (val parsed = PhraseParser.parse(text, lookup)) {
      is PhraseParse.Parsed -> {
        picker.fill(parsed.indices)
        rebuildSlots()
        message.text = ""
        clearClipboard(clipboard)
        refresh()
        message.setTextColor(Palette.textSecondary)
        message.text = Copy.PASTED
      }
      PhraseParse.UnsupportedLength -> showError(Copy.UNSUPPORTED_LENGTH)
      PhraseParse.NotAPhrase -> showError(Copy.PASTE_NOT_PHRASE)
    }
  }

  private fun showError(text: String) {
    message.setTextColor(Palette.danger)
    showMessage(text)
  }

  private fun clearClipboard(clipboard: ClipboardManager) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      clipboard.clearPrimaryClip()
    } else {
      clipboard.setPrimaryClip(ClipData.newPlainText("", ""))
    }
  }

  private companion object {
    const val COLUMNS = 2
    const val KEY = 34
    const val WIDE_KEY = 48
  }
}

internal fun List<String>.toLookup(): WordLookup {
  require(size == SeedWords.LIST_SIZE) { "the word list must have ${SeedWords.LIST_SIZE} entries" }
  return WordLookup(this)
}
