package app.vigil.signer.logic

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SeedFlowsTest {
  private val phrase = IntArray(12) { it * 7 }
  private val check = WordCheck(listOf(3, 7, 11), listOf(21, 49, 77, 1, 2, 4, 5, 6, 8))

  @Test
  fun `three right taps in order pass and the positions are shown one based`() {
    val session = WordCheckSession(phrase, check)
    assertEquals(4, session.askedPosition)
    assertEquals(CheckResult.Correct, session.tap(21))
    assertEquals(8, session.askedPosition)
    assertEquals(CheckResult.Correct, session.tap(49))
    assertEquals(CheckResult.Passed, session.tap(77))
    assertTrue(session.finished)
  }

  @Test
  fun `a right word for the wrong position is wrong`() {
    val session = WordCheckSession(phrase, check)
    assertEquals(CheckResult.Wrong, session.tap(49))
    assertEquals(1, session.wrongTaps)
    assertEquals(4, session.askedPosition)
  }

  @Test
  fun `three wrong taps fail the check`() {
    val session = WordCheckSession(phrase, check)
    assertEquals(CheckResult.Wrong, session.tap(1))
    assertEquals(CheckResult.Wrong, session.tap(2))
    assertEquals(CheckResult.Failed, session.tap(4))
    assertTrue(session.finished)
    assertEquals(CheckResult.Failed, session.tap(21))
  }

  private val words = List(SeedWords.LIST_SIZE) { "w" + it.toString().padStart(4, '0') }.toMutableList().also {
    it[0] = "abandon"
    it[1] = "ability"
  }
  private val lookup = WordLookup(words)

  @Test
  fun `typing narrows suggestions and choosing fills the slot and advances`() {
    val picker = PhrasePicker(lookup)
    "ab".forEach(picker::type)
    assertEquals(listOf(0, 1), picker.suggestions)
    picker.choose(1)
    assertEquals(1, picker.slot(0))
    assertEquals(1, picker.selected)
    assertEquals("", picker.prefix)
    assertEquals(1, picker.filled)
  }

  @Test
  fun `typing on past twelve words starts a twenty-four word phrase`() {
    val picker = PhrasePicker(lookup)
    picker.fill(IntArray(12) { 1 })
    assertTrue(picker.extendIfComplete())
    assertEquals(24, picker.wordCount)
    assertEquals(12, picker.selected)
    assertEquals(12, picker.filled)
  }

  @Test
  fun `an unfinished or twenty-four word phrase is not extended`() {
    val picker = PhrasePicker(lookup)
    picker.choose(1)
    assertFalse(picker.extendIfComplete())
    picker.fill(IntArray(24) { 1 })
    assertFalse(picker.extendIfComplete())
    assertEquals(24, picker.wordCount)
  }

  @Test
  fun `backspace deletes the prefix first and then the word`() {
    val picker = PhrasePicker(lookup)
    picker.choose(0)
    picker.select(0)
    picker.type('a')
    assertEquals(PhrasePicker.EMPTY, picker.slot(0))
    picker.backspace()
    assertEquals("", picker.prefix)
    picker.choose(0)
    picker.select(0)
    picker.backspace()
    assertEquals(PhrasePicker.EMPTY, picker.slot(0))
  }

  @Test
  fun `only lower case letters are typed`() {
    val picker = PhrasePicker(lookup)
    "A1 -".forEach(picker::type)
    assertEquals("", picker.prefix)
  }

  @Test
  fun `packed words come out only when every slot is filled`() {
    val picker = PhrasePicker(lookup)
    assertNull(picker.packed())
    picker.fill(IntArray(12) { it })
    assertFalse(picker.filled != 12)
    assertArrayEquals(SeedWords.pack(IntArray(12) { it }), picker.packed())
  }

  @Test
  fun `switching to 24 words keeps what was chosen and adds empty slots`() {
    val picker = PhrasePicker(lookup)
    picker.choose(5)
    picker.setWordCount(24)
    assertEquals(24, picker.wordCount)
    assertEquals(5, picker.slot(0))
    assertEquals(PhrasePicker.EMPTY, picker.slot(23))
    picker.setWordCount(12)
    assertEquals(12, picker.wordCount)
  }

  @Test
  fun `wiping forgets every word`() {
    val picker = PhrasePicker(lookup)
    picker.fill(IntArray(12) { it })
    picker.wipe()
    assertEquals(0, picker.filled)
    assertNull(picker.packed())
  }
}
