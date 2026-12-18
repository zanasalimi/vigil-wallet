package app.vigil.signer.logic

enum class CheckResult { Correct, Wrong, Passed, Failed }

/**
 * The three-word check. The user taps the right word for each asked position in order; a
 * wrong tap costs one of [MAX_WRONG] chances and three wrong taps send them back to the
 * recovery phrase.
 */
class WordCheckSession(private val phrase: IntArray, private val check: WordCheck) {
  var step: Int = 0
    private set

  var wrongTaps: Int = 0
    private set

  val askedPosition: Int
    get() = check.positions[step] + 1

  val finished: Boolean
    get() = step >= check.positions.size || wrongTaps >= MAX_WRONG

  fun tap(word: Int): CheckResult {
    if (finished) return if (wrongTaps >= MAX_WRONG) CheckResult.Failed else CheckResult.Passed
    if (word != phrase[check.positions[step]]) {
      wrongTaps += 1
      return if (wrongTaps >= MAX_WRONG) CheckResult.Failed else CheckResult.Wrong
    }
    step += 1
    return if (step == check.positions.size) CheckResult.Passed else CheckResult.Correct
  }

  companion object {
    const val MAX_WRONG = 3
  }
}

/**
 * State of the word picker used to import a phrase: numbered slots, a typed prefix and
 * suggestions from the shared word list. The system keyboard is never involved, so no
 * keyboard learns a word.
 */
class PhrasePicker(private val lookup: WordLookup) {
  var wordCount: Int = 12
    private set

  private var slots = IntArray(wordCount) { EMPTY }

  var selected: Int = 0
    private set

  var prefix: String = ""
    private set

  fun slot(position: Int): Int = slots[position]

  val filled: Int
    get() = slots.count { it != EMPTY }

  val complete: Boolean
    get() = filled == wordCount

  val suggestions: List<Int>
    get() = lookup.suggestions(prefix)

  fun setWordCount(count: Int) {
    require(count in SeedWords.validCounts.toList()) { "unsupported word count" }
    // Words already chosen stay where they are; only the tail is added or dropped.
    slots = slots.copyOf(count).also { grown -> for (i in wordCount until count) grown[i] = EMPTY }
    wordCount = count
    selected = selected.coerceAtMost(count - 1)
    prefix = ""
  }

  fun select(position: Int) {
    selected = position
    prefix = ""
  }

  fun type(letter: Char) {
    if (letter in 'a'..'z' && prefix.length < MAX_PREFIX) {
      prefix += letter
      slots[selected] = EMPTY
    }
  }

  fun backspace() {
    when {
      prefix.isNotEmpty() -> prefix = prefix.dropLast(1)
      slots[selected] != EMPTY -> slots[selected] = EMPTY
    }
  }

  /** Fills the selected slot and moves to the next empty one. */
  fun choose(word: Int) {
    slots[selected] = word
    prefix = ""
    selected = (1..wordCount).map { (selected + it) % wordCount }.firstOrNull { slots[it] == EMPTY } ?: selected
  }

  fun fill(indices: IntArray) {
    require(indices.size in SeedWords.validCounts.toList()) { "unsupported word count" }
    wordCount = indices.size
    slots = indices.copyOf()
    selected = 0
    prefix = ""
  }

  /**
   * After a full twelve words, typing on starts a twenty-four word phrase. The design's page says
   * "12 or 24 words" and has no switch, so the length follows what the person does.
   */
  fun extendIfComplete(): Boolean {
    if (!complete || wordCount != SeedWords.validCounts.first()) return false
    setWordCount(SeedWords.validCounts.last())
    select(SeedWords.validCounts.first())
    return true
  }

  /** Packed indices for the core, or null while any slot is empty. */
  fun packed(): ByteArray? = if (complete) SeedWords.pack(slots) else null

  fun wipe() {
    slots.fill(EMPTY)
    prefix = ""
  }

  companion object {
    const val EMPTY = -1
    private const val MAX_PREFIX = 8
  }
}
