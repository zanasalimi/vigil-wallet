package app.vigil.signer.logic

import java.util.Random

/**
 * Recovery words as BIP-39 word indices packed as big-endian u16, the only form in which they
 * cross into the Rust core. A word is a number here until a view needs to draw it.
 */
object SeedWords {
  const val LIST_SIZE = 2048
  private const val GUARDIAN_WORDS = 12
  private const val SPACE = ' '.code.toByte()
  val validCounts = intArrayOf(12, 24)

  fun pack(indices: IntArray): ByteArray {
    val bytes = ByteArray(indices.size * 2)
    indices.forEachIndexed { position, index ->
      require(index in 0 until LIST_SIZE) { "word index out of range" }
      bytes[position * 2] = (index shr 8).toByte()
      bytes[position * 2 + 1] = index.toByte()
    }
    return bytes
  }

  /**
   * The core's words, UTF-8 separated by single spaces, as indices into [lookup]. Null for anything that is not 12
   * words from the list. Each word passes through a short-lived string, which cannot be wiped.
   */
  fun fromText(text: ByteArray, lookup: WordLookup): IntArray? {
    val indices = ArrayList<Int>(validCounts.last())
    var start = 0
    for (end in 0..text.size) {
      if (end < text.size && text[end] != SPACE) continue
      if (end == start) return null
      indices += lookup.indexOf(String(text, start, end - start, Charsets.UTF_8)) ?: return null
      start = end + 1
    }
    return if (indices.size == GUARDIAN_WORDS) indices.toIntArray() else null
  }

  fun unpack(bytes: ByteArray): IntArray {
    require(bytes.size % 2 == 0) { "packed indices have an odd length" }
    return IntArray(bytes.size / 2) { position ->
      (bytes[position * 2].toInt() and 0xff shl 8) or (bytes[position * 2 + 1].toInt() and 0xff)
    }
  }
}

/** Prefix completion over the BIP-39 English list, which the core shares with the views. */
class WordLookup(private val words: List<String>) {
  fun suggestions(prefix: String, limit: Int = 8): List<Int> {
    if (prefix.isEmpty()) return emptyList()
    val wanted = prefix.lowercase()
    val found = ArrayList<Int>(limit)
    for (index in words.indices) {
      if (words[index].startsWith(wanted)) {
        found += index
        if (found.size == limit) break
      }
    }
    return found
  }

  fun indexOf(word: String): Int? = words.indexOf(word.trim().lowercase()).takeIf { it >= 0 }

  fun word(index: Int): String = words[index]
}

sealed interface PhraseParse {
  data class Parsed(val indices: IntArray) : PhraseParse

  /** 15, 18 or 21 words: a real phrase length that Vigil does not take. */
  data object UnsupportedLength : PhraseParse

  data object NotAPhrase : PhraseParse
}

/** Reads a pasted phrase. Anything that is not words from the list is refused unseen. */
object PhraseParser {
  private val separators = Regex("\\s+")
  private val otherLengths = setOf(15, 18, 21)

  fun parse(text: String, lookup: WordLookup): PhraseParse {
    val tokens = text.trim().split(separators).filter { it.isNotEmpty() }
    val indices = tokens.map { lookup.indexOf(it) ?: return PhraseParse.NotAPhrase }
    return when {
      indices.size in SeedWords.validCounts.toList() -> PhraseParse.Parsed(indices.toIntArray())
      indices.size in otherLengths -> PhraseParse.UnsupportedLength
      else -> PhraseParse.NotAPhrase
    }
  }
}

/** Three positions to prove the paper copy, in ascending order, and nine words to choose from. */
data class WordCheck(val positions: List<Int>, val candidates: List<Int>)

object WordCheckFactory {
  const val POSITIONS = 3
  const val CANDIDATES = 9

  /** Fresh randomness on every attempt, so a retry never shows the same question. */
  fun create(phrase: IntArray, random: Random): WordCheck {
    val positions = phrase.indices.shuffled(random).take(POSITIONS).sorted()
    val candidates = positions.map { phrase[it] }.distinct().toMutableList()
    val others = phrase.distinct().filter { it !in candidates }.shuffled(random)
    for (word in others) {
      if (candidates.size == CANDIDATES) break
      candidates += word
    }
    // A phrase with many repeated words can run short; the list tops it up.
    while (candidates.size < CANDIDATES) {
      val extra = random.nextInt(SeedWords.LIST_SIZE)
      if (extra !in candidates) candidates += extra
    }
    return WordCheck(positions, candidates.shuffled(random))
  }
}
