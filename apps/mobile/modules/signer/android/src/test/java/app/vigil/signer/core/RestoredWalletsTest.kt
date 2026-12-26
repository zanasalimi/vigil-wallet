package app.vigil.signer.core

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class RestoredWalletsTest {
  private val book = byteArrayOf(1, 2, 3)
  private val restored = ByteArray(BookSection.WALLET_LIST_BYTES) { 5 }
  private val created = ByteArray(BookSection.WALLET_LIST_BYTES) { 6 }

  // The fake "seal" is a reversible prefix so a test can read what would be written.
  private fun open(sealed: ByteArray) = sealed.copyOfRange(1, sealed.size)

  private fun sealIt(document: ByteArray) = byteArrayOf(9) + document

  private fun run(sealed: ByteArray, createList: (ByteArray, ByteArray) -> ByteArray = { _, _ -> created }) =
    RestoredWallets.seal(sealed, restored, book, ::open, createList, ::sealIt)

  private val empty = byteArrayOf(0) + "{\"v\":1}".toByteArray()

  @Test
  fun `the list the core returns is stored beside an empty book in the one sealed store`() {
    val sealed = run(empty)
    val document = open(sealed)
    assertTrue(BookSection.wallets(document).let { it is BookSection.StoredWallets.List && it.bytes.contentEquals(created) })
    assertArrayEquals(book, (BookSection.read(document) as BookSection.Stored.Book).book)
  }

  @Test
  fun `the core is asked to reconcile the restored list against the book it will be stored with`() {
    var seen: Pair<List<Byte>, List<Byte>>? = null
    run(empty) { b, r ->
      seen = b.toList() to r.toList()
      created
    }
    assertEquals(book.toList() to restored.toList(), seen)
  }

  @Test
  fun `an existing book is kept`() {
    val own = byteArrayOf(7, 7)
    val existing = byteArrayOf(0) + BookSection.write(null, own, "")
    val document = open(run(existing))
    assertArrayEquals(own, (BookSection.read(document) as BookSection.Stored.Book).book)
  }

  @Test
  fun `a core that refuses the list fails the restore`() {
    val failure = assertThrows(WalletFailure::class.java) {
      run(empty) { _, _ -> throw WalletFailure(WalletFailureCode.Unreadable) }
    }
    assertEquals(WalletFailureCode.Unreadable, failure.code)
  }

  @Test
  fun `a section that is not a book is never written over`() {
    val record = byteArrayOf(0) + "{\"v\":1,\"native\":{\"x\":1}}".toByteArray()
    assertThrows(BookFailure::class.java) { run(record) }
  }

  @Test
  fun `the plain document is wiped after sealing`() {
    var plain: ByteArray? = null
    RestoredWallets.seal(
      empty, restored, book,
      open = { sealed -> open(sealed).also { plain = it } },
      createList = { _, _ -> created },
      seal = ::sealIt,
    )
    assertTrue(checkNotNull(plain).all { it == 0.toByte() })
  }
}
