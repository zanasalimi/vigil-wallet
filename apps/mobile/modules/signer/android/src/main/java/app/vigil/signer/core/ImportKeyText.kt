package app.vigil.signer.core

/** Reads a private key as people write it: 64 hex digits, with or without a 0x prefix and stray spaces around it. */
object ImportKeyText {
  private const val KEY_BYTES = 32
  private const val HEX_DIGITS = KEY_BYTES * 2

  /** The 32 key bytes, or null when [typed] is not exactly one key. The caller wipes both arrays. */
  fun parse(typed: ByteArray): ByteArray? {
    var start = 0
    var end = typed.size
    while (start < end && isSpace(typed[start])) start++
    while (end > start && isSpace(typed[end - 1])) end--
    if (end - start >= 2 && typed[start] == ZERO && (typed[start + 1] == LOWER_X || typed[start + 1] == UPPER_X)) start += 2
    if (end - start != HEX_DIGITS) return null
    val key = ByteArray(KEY_BYTES)
    for (i in 0 until KEY_BYTES) {
      val high = digit(typed[start + 2 * i])
      val low = digit(typed[start + 2 * i + 1])
      if (high < 0 || low < 0) {
        key.fill(0)
        return null
      }
      key[i] = ((high shl 4) or low).toByte()
    }
    return key
  }

  /**
   * Whether [typed] already holds a character no key can have, so the window can say so while it is typed.
   * A key that is merely short or long is incomplete, not malformed.
   */
  fun hasNonHex(typed: ByteArray): Boolean {
    var start = 0
    var end = typed.size
    while (start < end && isSpace(typed[start])) start++
    while (end > start && isSpace(typed[end - 1])) end--
    if (end - start >= 2 && typed[start] == ZERO && (typed[start + 1] == LOWER_X || typed[start + 1] == UPPER_X)) start += 2
    for (index in start until end) if (digit(typed[index]) < 0) return true
    return false
  }

  private fun isSpace(byte: Byte): Boolean = byte == SPACE || byte == NEWLINE || byte == RETURN || byte == TAB

  private fun digit(byte: Byte): Int =
    when (byte.toInt().toChar()) {
      in '0'..'9' -> byte - ZERO
      in 'a'..'f' -> byte - LOWER_A + 10
      in 'A'..'F' -> byte - UPPER_A + 10
      else -> -1
    }

  private const val ZERO: Byte = '0'.code.toByte()
  private const val LOWER_A: Byte = 'a'.code.toByte()
  private const val UPPER_A: Byte = 'A'.code.toByte()
  private const val LOWER_X: Byte = 'x'.code.toByte()
  private const val UPPER_X: Byte = 'X'.code.toByte()
  private const val SPACE: Byte = ' '.code.toByte()
  private const val NEWLINE: Byte = '\n'.code.toByte()
  private const val RETURN: Byte = '\r'.code.toByte()
  private const val TAB: Byte = '\t'.code.toByte()
}
