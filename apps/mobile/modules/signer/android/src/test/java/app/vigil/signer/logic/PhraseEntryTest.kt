package app.vigil.signer.logic

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PhraseEntryTest {
  // Stand-ins with the structure the entry needs; the real list is bundled natively.
  private fun spell(n: Int) = "w" + (0 until 4).map { 'a' + (n / Math.pow(26.0, (3 - it).toDouble()).toInt() % 26) }.joinToString("")

  private val list = List(SeedWords.LIST_SIZE) { spell(it) }.toMutableList().also {
    it[0] = "abandon"
    it[1] = "ability"
    it[2] = "able"
    it[3] = "bar"
    it[4] = "barely"
  }
  private val lookup = WordLookup(list)

  private fun entry() = PhraseEntry(lookup)

  private fun PhraseEntry.words() = List(chipCount) { chipText(it) }

  private fun PhraseEntry.fill(count: Int) = (0 until count).forEach { onText("${spell(it + 10)} ") }

  @Test
  fun `a space commits the word as a chip and leaves an empty entry`() {
    val entry = entry()
    assertEquals("", entry.onText("able "))
    assertEquals(listOf("able"), entry.words())
    assertEquals("", entry.draft)
  }

  @Test
  fun `text after the space stays in the entry`() {
    val entry = entry()
    assertEquals("ab", entry.onText("able ab"))
    assertEquals(listOf("able"), entry.words())
    assertEquals("ab", entry.draft)
  }

  @Test
  fun `several words typed or pasted in one go become several chips`() {
    val entry = entry()
    entry.onText("abandon  ability\n able\tbar")
    assertEquals(listOf("abandon", "ability", "able"), entry.words())
    assertEquals("bar", entry.draft)
  }

  @Test
  fun `leading spaces and empty commits do nothing`() {
    val entry = entry()
    assertEquals("", entry.onText("   "))
    assertFalse(entry.commit())
    assertEquals(0, entry.chipCount)
  }

  @Test
  fun `return commits what is typed`() {
    val entry = entry()
    entry.onText("able")
    assertTrue(entry.commit())
    assertEquals(listOf("able"), entry.words())
  }

  @Test
  fun `letters are lowercased and anything else is dropped`() {
    val entry = entry()
    assertEquals("able", entry.onText("A1b-Le"))
  }

  @Test
  fun `a word longer than any in the list is cut`() {
    val entry = entry()
    assertEquals(PhraseEntry.MAX_WORD, entry.onText("a".repeat(40)).length)
  }

  @Test
  fun `backspace in an empty entry pulls the last chip back for editing`() {
    val entry = entry()
    entry.onText("abandon able ")
    assertTrue(entry.pullBack())
    assertEquals(listOf("abandon"), entry.words())
    assertEquals("able", entry.draft)
  }

  @Test
  fun `backspace with nothing to pull back does nothing`() {
    assertFalse(entry().pullBack())
  }

  @Test
  fun `an edited word goes back where it was`() {
    val entry = entry()
    entry.onText("abandon ability able ")
    entry.edit(1)
    assertEquals(listOf("abandon", "able"), entry.words())
    assertEquals("ability", entry.draft)
    assertEquals(1, entry.insertAt)
    entry.onText("bar ")
    assertEquals(listOf("abandon", "bar", "able"), entry.words())
    assertEquals(3, entry.insertAt)
  }

  @Test
  fun `editing a chip keeps a word that was half typed`() {
    val entry = entry()
    entry.onText("abandon able ab")
    entry.edit(0)
    assertEquals(listOf("able", "ab"), entry.words())
    assertEquals("abandon", entry.draft)
  }

  @Test
  fun `a suggestion replaces the entry with its word and commits it`() {
    val entry = entry()
    entry.onText("ab")
    entry.accept(2)
    assertEquals(listOf("able"), entry.words())
    assertEquals("", entry.draft)
  }

  @Test
  fun `suggestions are at most three words with the typed prefix`() {
    val entry = entry()
    entry.onText("ab")
    assertEquals(listOf(0, 1, 2), entry.suggestions())
    entry.onText("")
    entry.onText("waaa")
    assertEquals(3, entry.suggestions().size)
  }

  @Test
  fun `a word that is already complete and alone gets no suggestion`() {
    val entry = entry()
    entry.onText("able")
    assertTrue(entry.suggestions().isEmpty())
  }

  @Test
  fun `a complete word that others extend still offers them`() {
    val entry = entry()
    entry.onText("bar")
    assertEquals(listOf(3, 4), entry.suggestions())
  }

  @Test
  fun `no suggestions for text that is not the start of a word`() {
    val entry = entry()
    entry.onText("zzz")
    assertTrue(entry.suggestions().isEmpty())
  }

  @Test
  fun `a word outside the list is a chip in error`() {
    val entry = entry()
    entry.onText("able nope ")
    assertFalse(entry.isValid(1))
    assertTrue(entry.isValid(0))
    assertTrue(entry.hasUnknownWord)
  }

  @Test
  fun `the entry counts as a word only while it is a word from the list`() {
    val entry = entry()
    entry.onText("able")
    assertEquals(1, entry.filled)
    entry.onText("abl")
    assertEquals(0, entry.filled)
    assertFalse(entry.hasUnknownWord)
  }

  @Test
  fun `twelve listed words are a complete phrase and pack in order`() {
    val entry = entry()
    entry.onText((0..11).joinToString(" ") { list[it] })
    assertEquals(12, entry.size)
    assertTrue(entry.complete)
    assertArrayEquals(SeedWords.pack(IntArray(12) { it }), entry.packed())
  }

  @Test
  fun `twelve words with a word outside the list are not complete`() {
    val entry = entry()
    entry.onText((0..10).joinToString(" ") { list[it] } + " nope ")
    assertFalse(entry.complete)
    assertNull(entry.packed())
  }

  @Test
  fun `a thirteenth word makes it a twenty four word phrase`() {
    val entry = entry()
    entry.fill(12)
    assertEquals(12, entry.size)
    entry.onText("able ")
    assertEquals(24, entry.size)
    assertFalse(entry.complete)
  }

  @Test
  fun `words past twenty four are refused`() {
    val entry = entry()
    entry.fill(30)
    assertEquals(24, entry.chipCount)
    assertEquals("", entry.draft)
  }

  @Test
  fun `paste replaces everything with the words split on any whitespace`() {
    val entry = entry()
    entry.onText("bar ")
    val outcome = entry.paste((0..11).joinToString("\n ") { list[it] })
    assertEquals(PhraseEntry.Paste.Filled, outcome)
    assertEquals(12, entry.chipCount)
    assertTrue(entry.complete)
  }

  @Test
  fun `paste of an odd length fills the chips and says the length is not taken`() {
    val entry = entry()
    assertEquals(PhraseEntry.Paste.UnsupportedLength, entry.paste((0..14).joinToString(" ") { list[it] }))
    assertEquals(15, entry.chipCount)
  }

  @Test
  fun `paste keeps unknown words as chips in error`() {
    val entry = entry()
    entry.paste((0..10).joinToString(" ") { list[it] } + " nope")
    assertTrue(entry.hasUnknownWord)
    assertFalse(entry.complete)
  }

  @Test
  fun `empty or oversized paste changes nothing`() {
    val entry = entry()
    entry.onText("able ")
    assertEquals(PhraseEntry.Paste.NotAPhrase, entry.paste("  \n "))
    assertEquals(PhraseEntry.Paste.NotAPhrase, entry.paste(List(25) { "able" }.joinToString(" ")))
    assertEquals(listOf("able"), entry.words())
  }

  @Test
  fun `wipe forgets every word and the entry`() {
    val entry = entry()
    entry.onText("able abandon ab")
    entry.wipe()
    assertEquals(0, entry.chipCount)
    assertEquals("", entry.draft)
    assertEquals(12, entry.size)
    assertEquals(0, entry.insertAt)
  }
}
