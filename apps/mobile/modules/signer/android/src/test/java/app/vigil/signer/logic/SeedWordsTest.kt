package app.vigil.signer.logic

import java.util.Random
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class SeedWordsTest {
  // Not the real BIP-39 list: 2,048 stand-ins with the same prefix structure the lookup needs.
  private val list = List(SeedWords.LIST_SIZE) { "w" + it.toString().padStart(4, '0') }.toMutableList().also {
    it[0] = "abandon"
    it[1] = "ability"
    it[2] = "able"
  }
  private val lookup = WordLookup(list)

  @Test
  fun `the core's twelve guardian words read as indices`() {
    val text = (List(11) { "abandon" } + "able").joinToString(" ").toByteArray()
    assertArrayEquals(IntArray(11) { 0 } + 2, SeedWords.fromText(text, lookup))
  }

  @Test
  fun `anything but twelve listed words separated by one space reads as nothing`() {
    assertNull(SeedWords.fromText(List(11) { "abandon" }.joinToString(" ").toByteArray(), lookup))
    assertNull(SeedWords.fromText((List(11) { "abandon" } + "nope").joinToString(" ").toByteArray(), lookup))
    assertNull(SeedWords.fromText(List(12) { "abandon" }.joinToString("  ").toByteArray(), lookup))
    assertNull(SeedWords.fromText(ByteArray(0), lookup))
  }

  @Test
  fun `indices pack as big endian u16 and unpack unchanged`() {
    val indices = intArrayOf(0, 1, 255, 256, 2047)
    val packed = SeedWords.pack(indices)
    assertArrayEquals(byteArrayOf(0, 0, 0, 1, 0, -1, 1, 0, 7, -1), packed)
    assertArrayEquals(indices, SeedWords.unpack(packed))
  }

  @Test
  fun `an index outside the list cannot be packed`() {
    assertThrows(IllegalArgumentException::class.java) { SeedWords.pack(intArrayOf(2048)) }
    assertThrows(IllegalArgumentException::class.java) { SeedWords.pack(intArrayOf(-1)) }
  }

  @Test
  fun `autocomplete matches by prefix and caps the list`() {
    assertEquals(listOf(0, 1, 2), lookup.suggestions("ab"))
    assertEquals(listOf(1), lookup.suggestions("abi"))
    assertEquals(emptyList<Int>(), lookup.suggestions(""))
    assertEquals(3, lookup.suggestions("w00", limit = 3).size)
  }

  @Test
  fun `a pasted phrase of twelve words is parsed`() {
    val text = " abandon  ability\nable " + "abandon ".repeat(9)
    val parsed = PhraseParser.parse(text, lookup) as PhraseParse.Parsed
    assertEquals(12, parsed.indices.size)
    assertEquals(listOf(0, 1, 2, 0), parsed.indices.take(4))
  }

  @Test
  fun `other real lengths are named, anything else is not a phrase`() {
    assertEquals(PhraseParse.UnsupportedLength, PhraseParser.parse("abandon ".repeat(15), lookup))
    assertEquals(PhraseParse.NotAPhrase, PhraseParser.parse("abandon ".repeat(11), lookup))
    assertEquals(PhraseParse.NotAPhrase, PhraseParser.parse("hello world", lookup))
    assertEquals(PhraseParse.NotAPhrase, PhraseParser.parse("", lookup))
    assertEquals(PhraseParse.NotAPhrase, PhraseParser.parse("abandon ".repeat(11) + "zzz", lookup))
  }

  @Test
  fun `the three word check asks for ascending distinct positions among nine candidates`() {
    val phrase = IntArray(12) { it * 10 }
    repeat(50) { seed ->
      val check = WordCheckFactory.create(phrase, Random(seed.toLong()))
      assertEquals(3, check.positions.size)
      assertEquals(check.positions.sorted(), check.positions)
      assertEquals(3, check.positions.toSet().size)
      assertEquals(9, check.candidates.size)
      assertEquals(9, check.candidates.toSet().size)
      check.positions.forEach { assertTrue(phrase[it] in check.candidates) }
    }
  }

  @Test
  fun `a phrase with repeated words still yields nine distinct candidates`() {
    val phrase = IntArray(12) { 5 }
    val check = WordCheckFactory.create(phrase, Random(1))
    assertEquals(9, check.candidates.toSet().size)
    assertTrue(5 in check.candidates)
  }

  @Test
  fun `positions change between attempts`() {
    val phrase = IntArray(12) { it }
    val seen = (0 until 20).map { WordCheckFactory.create(phrase, Random(it.toLong())).positions }.toSet()
    assertTrue(seen.size > 1)
  }
}
