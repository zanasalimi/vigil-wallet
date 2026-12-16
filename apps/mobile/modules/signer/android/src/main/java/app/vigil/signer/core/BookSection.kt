package app.vigil.signer.core

import app.vigil.signer.logic.Encoding
import org.json.JSONException
import org.json.JSONObject

/** The app handed over a store document that is not a JSON object. */
class UnreadableDocument : Exception("The store document is not a JSON object")

/**
 * The part of a persona's sealed document that only native code writes: the core's pairing book,
 * this persona's share of the install's alert filter and whether the guardian words passed their
 * check. The signing context is filled from here, never from anything JavaScript sends.
 *
 * The book is stored in a frame of one fixed size. The sealed store already hides the document's
 * length on disk, but the document is also parsed, copied and re-encoded on every write, and that
 * work grows with its length. With the book always the same size, both personas of an install do
 * the same work and hold documents of the same length whatever they own or guard, so neither the
 * second password's wallet nor the number of vaults shows through either.
 */
object BookSection {
  /** The core refuses to decode a book larger than this, so every book it can write fits. */
  const val MAX_BOOK_BYTES = 64 * 1024

  private const val LENGTH_BYTES = 4
  const val FRAME_BYTES = LENGTH_BYTES + MAX_BOOK_BYTES

  /** The words-check date is written at a fixed width, so marking it does not change the length. */
  private const val CHECKED_DIGITS = 20

  private const val KEY = "native"
  private const val BOOK = "book"
  private const val INSERTS = "filterInserts"
  private const val WORDS = "guardianWordsChecked"
  private const val WALLETS = "wallets"

  /** The wallet list has one size whatever it holds, which is what the core's encoding gives. */
  const val WALLET_LIST_BYTES = 1040

  /** What the native section of a document holds. */
  sealed interface Stored {
    data object Nothing : Stored

    class Book(val book: ByteArray) : Stored

    /** The pairing record native code kept before the book, as its JSON section. */
    class Record(val json: ByteArray) : Stored

    /** A section that exists but cannot be read. Writing over it would drop every pairing. */
    data object Unreadable : Stored
  }

  /** What the native section holds as the wallet list. */
  sealed interface StoredWallets {
    data object Absent : StoredWallets

    class List(val bytes: ByteArray) : StoredWallets

    /** Present but not a list of the fixed size. It is never overwritten: that could drop imported wallets. */
    data object Unreadable : StoredWallets
  }

  /** The book behind a four-byte length, padded with zeros to [FRAME_BYTES]. */
  fun frame(book: ByteArray): ByteArray {
    if (book.size > MAX_BOOK_BYTES) throw BookFailure(BookFailureCode.Unreadable)
    val out = ByteArray(FRAME_BYTES)
    val length = book.size
    out[0] = (length ushr 24).toByte()
    out[1] = (length ushr 16).toByte()
    out[2] = (length ushr 8).toByte()
    out[3] = length.toByte()
    book.copyInto(out, LENGTH_BYTES)
    return out
  }

  fun unframe(frame: ByteArray): ByteArray? {
    if (frame.size != FRAME_BYTES) return null
    val length = ((frame[0].toInt() and 0xff) shl 24) or ((frame[1].toInt() and 0xff) shl 16) or
      ((frame[2].toInt() and 0xff) shl 8) or (frame[3].toInt() and 0xff)
    if (length < 0 || length > MAX_BOOK_BYTES) return null
    return frame.copyOfRange(LENGTH_BYTES, LENGTH_BYTES + length)
  }

  fun read(document: ByteArray?): Stored {
    val root = parse(document) ?: return Stored.Nothing
    if (!root.has(KEY)) return Stored.Nothing
    val section = root.opt(KEY) as? JSONObject ?: return Stored.Unreadable
    if (!section.has(BOOK)) return Stored.Record(section.toString().toByteArray(Charsets.UTF_8))
    val text = section.opt(BOOK) as? String ?: return Stored.Unreadable
    val frame = Encoding.base64(text) ?: return Stored.Unreadable
    return unframe(frame)?.let { Stored.Book(it) } ?: Stored.Unreadable
  }

  fun wallets(document: ByteArray?): StoredWallets {
    val section = parse(document)?.opt(KEY) as? JSONObject ?: return StoredWallets.Absent
    if (!section.has(WALLETS)) return StoredWallets.Absent
    val text = section.opt(WALLETS) as? String ?: return StoredWallets.Unreadable
    val bytes = Encoding.base64(text) ?: return StoredWallets.Unreadable
    return if (bytes.size == WALLET_LIST_BYTES) StoredWallets.List(bytes) else StoredWallets.Unreadable
  }

  /**
   * [document] with its native section replaced by [book], the [inserts], the words check it had and the wallet
   * list. A null [wallets] keeps the list the document holds, so a write about something else never touches it.
   */
  fun write(document: ByteArray?, book: ByteArray, inserts: String, wallets: ByteArray? = null): ByteArray {
    // The store starts as an empty map; the app's own reader takes the version tag as its sign of a document it wrote.
    val root = parse(document) ?: JSONObject().put("v", 1)
    val previous = root.opt(KEY) as? JSONObject
    val checked = previous?.opt(WORDS) as? String
    if (wallets != null && wallets.size != WALLET_LIST_BYTES) throw BookFailure(BookFailureCode.Unreadable)
    val list = wallets?.let(Encoding::toBase64) ?: previous?.opt(WALLETS) as? String
    val section = JSONObject()
      .put(BOOK, Encoding.toBase64(frame(book)))
      .put(INSERTS, inserts)
      .put(WORDS, checked ?: "0".repeat(CHECKED_DIGITS))
    if (list != null) section.put(WALLETS, list)
    return root.put(KEY, section).toString().toByteArray(Charsets.UTF_8)
  }

  /** The base64 inserts to take out of the filter, from the sealed section only: the app's own fields never choose them. */
  fun inserts(document: ByteArray?): String {
    val section = parse(document)?.opt(KEY) as? JSONObject ?: return ""
    return section.opt(INSERTS) as? String ?: ""
  }

  fun guardianWordsChecked(document: ByteArray?): Boolean {
    val section = parse(document)?.opt(KEY) as? JSONObject ?: return false
    val value = (section.opt(WORDS) as? String)?.toLongOrNull() ?: return false
    return value > 0
  }

  /** Records that the guardian words passed their check at [unixSeconds]. Only a stored book carries it. */
  fun markGuardianWordsChecked(document: ByteArray, unixSeconds: Long): ByteArray {
    val root = parse(document) ?: throw UnreadableDocument()
    val section = root.opt(KEY) as? JSONObject ?: throw UnreadableDocument()
    section.put(WORDS, unixSeconds.toString().padStart(CHECKED_DIGITS, '0'))
    return root.toString().toByteArray(Charsets.UTF_8)
  }

  /**
   * The document the app wants to store, with its own claim to the native section replaced by what is stored.
   * Anything that is not a JSON object is refused: written as it is, it would leave the stored document
   * without a native section and the next read would see a phone that is paired with nobody.
   */
  fun carryOver(stored: ByteArray?, incoming: ByteArray): ByteArray {
    val root = parse(incoming) ?: throw UnreadableDocument()
    val section = parse(stored)?.opt(KEY)
    root.remove(KEY)
    if (section != null) root.put(KEY, section)
    return root.toString().toByteArray(Charsets.UTF_8)
  }

  private fun parse(document: ByteArray?): JSONObject? {
    if (document == null || document.isEmpty()) return null
    return try {
      JSONObject(document.toString(Charsets.UTF_8))
    } catch (invalid: JSONException) {
      null
    }
  }
}
