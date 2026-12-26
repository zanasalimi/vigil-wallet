package app.vigil.signer.core

import app.vigil.signer.logic.wipe

/**
 * Puts the wallet list of a backup into the sealed store a restore is about to write, so the names
 * are stored in the same write as the keys and never wait in memory for a later one. Anything that
 * goes wrong throws: a restore that cannot keep the list does not happen at all.
 */
object RestoredWallets {
  /**
   * [sealedStore] with [restored] as its list. [createList] is the core's reconcile of the restored list against
   * the book; [emptyBook] stands in when the store holds no book yet, as it does straight after a restore.
   */
  fun seal(
    sealedStore: ByteArray,
    restored: ByteArray,
    emptyBook: ByteArray,
    open: (ByteArray) -> ByteArray,
    createList: (book: ByteArray, restored: ByteArray) -> ByteArray,
    seal: (ByteArray) -> ByteArray,
  ): ByteArray {
    val document = open(sealedStore)
    try {
      val book = when (val stored = BookSection.read(document)) {
        is BookSection.Stored.Book -> stored.book
        BookSection.Stored.Nothing -> emptyBook
        // A section that is not a book cannot be written over without dropping what it holds.
        else -> throw BookFailure(BookFailureCode.Unreadable)
      }
      val next = BookSection.write(document, book, BookSection.inserts(document), createList(book, restored))
      try {
        return seal(next)
      } finally {
        next.wipe()
      }
    } finally {
      document.wipe()
    }
  }
}
