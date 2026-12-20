package app.vigil.signer.logic

/**
 * The recovery phrase typed on the import page: committed words shown as chips, and one entry
 * that sits among them like a tag input. A space, return or a tapped suggestion commits the
 * entry; backspace on an empty entry takes the previous chip back for editing. Words are kept as
 * character arrays so they can be overwritten; nothing here leaves the device or reaches script.
 */
class PhraseEntry(private val lookup: WordLookup) {
  enum class Paste { Filled, UnsupportedLength, NotAPhrase }

  private val words = ArrayList<CharArray>(MAX_WORDS)
  private var typed = CharArray(0)

  /** Where the entry sits among the chips; the end unless a chip is being edited. */
  var insertAt: Int = 0
    private set

  val chipCount: Int
    get() = words.size

  val draft: String
    get() = String(typed)

  fun chipText(position: Int): String = String(words[position])

  fun isValid(position: Int): Boolean = lookup.indexOf(chipText(position)) != null

  val hasUnknownWord: Boolean
    get() = words.indices.any { !isValid(it) }

  private val draftIsWord: Boolean
    get() = typed.isNotEmpty() && lookup.indexOf(draft) != null

  /** Chips plus the entry while it holds something. */
  private val total: Int
    get() = words.size + if (typed.isEmpty()) 0 else 1

  /** Words from the list, counting the entry while it is one. */
  val filled: Int
    get() = words.indices.count { isValid(it) } + if (draftIsWord) 1 else 0

  /** 12, or 24 once a thirteenth word is in. */
  val size: Int
    get() = if (total > SeedWords.validCounts.first()) SeedWords.validCounts.last() else SeedWords.validCounts.first()

  val complete: Boolean
    get() = total == size && filled == size

  /** Up to [LIMIT] completions of the entry, none when it is already the one word it could be. */
  fun suggestions(): List<Int> {
    val found = lookup.suggestions(draft, LIMIT)
    return if (found.size == 1 && lookup.word(found[0]) == draft) emptyList() else found
  }

  /** Takes the whole text of the field; returns what the field should hold from now on. */
  fun onText(text: CharSequence): String {
    var at = insertAt
    var committed = false
    val current = StringBuilder()
    for (character in text) {
      val letter = character.lowercaseChar()
      if (character.isWhitespace()) {
        if (current.isNotEmpty() && words.size < MAX_WORDS) {
          words.add(at++, current.toString().toCharArray())
          committed = true
        }
        current.setLength(0)
      } else if (letter in 'a'..'z' && current.length < MAX_WORD) {
        current.append(letter)
      }
    }
    typed.fill(' ')
    typed = if (words.size >= MAX_WORDS) CharArray(0) else current.toString().toCharArray()
    // After committing, the entry goes back to the end of the phrase.
    if (committed) insertAt = words.size
    return draft
  }

  /** Commits the entry as a chip; false when it is empty or the phrase is full. */
  fun commit(): Boolean {
    if (typed.isEmpty() || words.size >= MAX_WORDS) return false
    words.add(insertAt, typed)
    typed = CharArray(0)
    insertAt = words.size
    return true
  }

  /** Puts a suggested word in the entry and commits it. */
  fun accept(index: Int) {
    typed.fill(' ')
    typed = lookup.word(index).toCharArray()
    commit()
  }

  /** Backspace in an empty entry: the chip before it becomes the entry. */
  fun pullBack(): Boolean {
    if (typed.isNotEmpty() || insertAt == 0) return false
    insertAt -= 1
    typed = words.removeAt(insertAt)
    return true
  }

  /** Tapping a chip: its word moves to the entry, which sits where the chip was. */
  fun edit(position: Int) {
    var target = position
    val at = insertAt
    if (commit() && at <= target) target += 1
    typed.fill(' ')
    typed = words.removeAt(target)
    insertAt = target
  }

  /** Replaces everything with the words of [text], split on any whitespace. */
  fun paste(text: String): Paste {
    val tokens = text.trim().split(SEPARATORS).filter { it.isNotEmpty() }
    if (tokens.isEmpty() || tokens.size > MAX_WORDS || tokens.any { it.length > MAX_WORD }) return Paste.NotAPhrase
    wipe()
    tokens.forEach { words.add(it.lowercase().toCharArray()) }
    insertAt = words.size
    return if (tokens.size in SeedWords.validCounts.toList()) Paste.Filled else Paste.UnsupportedLength
  }

  /** Packed indices for the core, or null while the phrase is not complete. */
  fun packed(): ByteArray? {
    if (!complete) return null
    val ordered = words.map { String(it) }.toMutableList()
    if (typed.isNotEmpty()) ordered.add(insertAt, draft)
    val indices = IntArray(ordered.size)
    ordered.forEachIndexed { position, word -> indices[position] = lookup.indexOf(word) ?: return null }
    return SeedWords.pack(indices).also { indices.fill(0) }
  }

  fun wipe() {
    words.forEach { it.fill(' ') }
    words.clear()
    typed.fill(' ')
    typed = CharArray(0)
    insertAt = 0
  }

  companion object {
    const val MAX_WORDS = 24
    const val MAX_WORD = 16
    const val LIMIT = 3
    private val SEPARATORS = Regex("\\s+")
  }
}
