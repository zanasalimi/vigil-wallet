package app.vigil.signer.core

import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class BookSectionTest {
  private fun document(section: JSONObject?): ByteArray =
    JSONObject().put("v", 1).put("app", "kept").apply { if (section != null) put("native", section) }.toString().toByteArray()

  private val legacyRecord =
    JSONObject().put("vaults", org.json.JSONArray()).put("filterInserts", "AAAA")

  @Test
  fun `a frame has the same length whatever the book holds`() {
    val small = BookSection.frame(ByteArray(3) { 7 })
    val largest = BookSection.frame(ByteArray(BookSection.MAX_BOOK_BYTES) { 9 })
    assertEquals(BookSection.FRAME_BYTES, small.size)
    assertEquals(BookSection.FRAME_BYTES, largest.size)
  }

  @Test
  fun `a frame gives back exactly the book`() {
    val book = ByteArray(33_000) { (it % 251).toByte() }
    assertArrayEquals(book, BookSection.unframe(BookSection.frame(book)))
  }

  @Test
  fun `a book larger than the core can decode is refused`() {
    assertThrows(BookFailure::class.java) { BookSection.frame(ByteArray(BookSection.MAX_BOOK_BYTES + 1)) }
  }

  @Test
  fun `a frame of the wrong size or with a length past its end reads as nothing`() {
    assertNull(BookSection.unframe(ByteArray(BookSection.FRAME_BYTES - 1)))
    val lying = BookSection.frame(ByteArray(4)).also { it[0] = 0x7f }
    assertNull(BookSection.unframe(lying))
  }

  @Test
  fun `documents of two personas with different books have the same length`() {
    val empty = BookSection.write(document(null), ByteArray(12), inserts = "")
    val full = BookSection.write(document(null), ByteArray(BookSection.MAX_BOOK_BYTES) { 1 }, inserts = "")
    assertEquals(empty.size, full.size)
  }

  @Test
  fun `writing keeps the app's own fields and the filter inserts`() {
    val written = BookSection.write(document(legacyRecord), byteArrayOf(1, 2, 3), inserts = "QUJD")
    val root = JSONObject(String(written))
    assertEquals("kept", root.getString("app"))
    val read = BookSection.read(written)
    assertTrue(read is BookSection.Stored.Book)
    assertArrayEquals(byteArrayOf(1, 2, 3), (read as BookSection.Stored.Book).book)
    assertEquals("QUJD", BookSection.inserts(written))
  }

  @Test
  fun `a document with no native section holds no book yet`() {
    assertTrue(BookSection.read(document(null)) is BookSection.Stored.Nothing)
    assertTrue(BookSection.read(null) is BookSection.Stored.Nothing)
  }

  @Test
  fun `a section from before the book is handed over as the record's JSON`() {
    val read = BookSection.read(document(legacyRecord))
    assertTrue(read is BookSection.Stored.Record)
    val json = JSONObject(String((read as BookSection.Stored.Record).json))
    assertEquals("AAAA", json.getString("filterInserts"))
  }

  @Test
  fun `a section that cannot be read is never taken for an empty book`() {
    val broken = JSONObject().put("v", 1).put("native", JSONObject().put("book", "not base64!")).toString().toByteArray()
    assertTrue(BookSection.read(broken) is BookSection.Stored.Unreadable)
    val wrongType = JSONObject().put("v", 1).put("native", "text").toString().toByteArray()
    assertTrue(BookSection.read(wrongType) is BookSection.Stored.Unreadable)
  }

  @Test
  fun `the app cannot replace the native section`() {
    val stored = BookSection.write(document(null), byteArrayOf(5), inserts = "QUJD")
    val forged = JSONObject().put("v", 1).put("native", JSONObject().put("book", "AA==")).put("mine", 2).toString().toByteArray()
    val carried = BookSection.carryOver(stored, forged)
    val root = JSONObject(String(carried))
    assertEquals(2, root.getInt("mine"))
    assertArrayEquals(byteArrayOf(5), (BookSection.read(carried) as BookSection.Stored.Book).book)
  }

  @Test
  fun `a document that is not a JSON object is refused`() {
    assertThrows(UnreadableDocument::class.java) { BookSection.carryOver(null, "[1]".toByteArray()) }
  }

  @Test
  fun `the guardian words check is kept in the section`() {
    val stored = BookSection.write(document(null), byteArrayOf(5), inserts = "")
    assertFalse(BookSection.guardianWordsChecked(stored))
    val checked = BookSection.markGuardianWordsChecked(stored, 1_700_000_000)
    assertTrue(BookSection.guardianWordsChecked(checked))
    assertEquals(stored.size, checked.size)
  }

  private val list = ByteArray(BookSection.WALLET_LIST_BYTES) { (it % 251).toByte() }

  @Test
  fun `a section with no wallet list reads as absent`() {
    assertTrue(BookSection.wallets(null) is BookSection.StoredWallets.Absent)
    assertTrue(BookSection.wallets(document(null)) is BookSection.StoredWallets.Absent)
    assertTrue(BookSection.wallets(BookSection.write(document(null), byteArrayOf(1), inserts = "")) is BookSection.StoredWallets.Absent)
  }

  @Test
  fun `the wallet list is written with the book and read back`() {
    val written = BookSection.write(document(null), byteArrayOf(1), inserts = "", wallets = list)
    assertArrayEquals(list, (BookSection.wallets(written) as BookSection.StoredWallets.List).bytes)
    assertArrayEquals(byteArrayOf(1), (BookSection.read(written) as BookSection.Stored.Book).book)
  }

  @Test
  fun `a write about something else keeps the stored wallet list`() {
    val first = BookSection.write(document(null), byteArrayOf(1), inserts = "", wallets = list)
    val second = BookSection.write(first, byteArrayOf(2, 2), inserts = "QUJD")
    assertArrayEquals(list, (BookSection.wallets(second) as BookSection.StoredWallets.List).bytes)
    assertEquals(first.size, BookSection.write(first, byteArrayOf(9), inserts = "").size)
  }

  @Test
  fun `a list of the wrong size or text that is not base64 is unreadable`() {
    val short = JSONObject().put("book", "AA==").put("wallets", "AAAA")
    assertTrue(BookSection.wallets(document(short)) is BookSection.StoredWallets.Unreadable)
    val text = JSONObject().put("book", "AA==").put("wallets", "not base64!")
    assertTrue(BookSection.wallets(document(text)) is BookSection.StoredWallets.Unreadable)
    val number = JSONObject().put("book", "AA==").put("wallets", 5)
    assertTrue(BookSection.wallets(document(number)) is BookSection.StoredWallets.Unreadable)
  }

  @Test
  fun `a list of the wrong size is never written`() {
    assertThrows(BookFailure::class.java) { BookSection.write(document(null), byteArrayOf(1), inserts = "", wallets = ByteArray(3)) }
  }

  @Test
  fun `the app cannot replace or drop the wallet list`() {
    val stored = BookSection.write(document(null), byteArrayOf(5), inserts = "", wallets = list)
    val forged = JSONObject().put("v", 1).put("native", JSONObject().put("book", "AA==").put("wallets", "AAAA")).toString().toByteArray()
    assertArrayEquals(list, (BookSection.wallets(BookSection.carryOver(stored, forged)) as BookSection.StoredWallets.List).bytes)
    val bare = JSONObject().put("v", 1).toString().toByteArray()
    assertArrayEquals(list, (BookSection.wallets(BookSection.carryOver(stored, bare)) as BookSection.StoredWallets.List).bytes)
  }
}
