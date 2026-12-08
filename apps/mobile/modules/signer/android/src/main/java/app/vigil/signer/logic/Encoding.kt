package app.vigil.signer.logic

/** Strict decoders for what crosses the bridge. Anything that is not exactly canonical is refused. */
object Encoding {
  private const val BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

  /** Lowercase hex without a prefix and with an even length, or null. */
  fun hex(text: String): ByteArray? {
    if (text.length % 2 != 0) return null
    val bytes = ByteArray(text.length / 2)
    for (position in bytes.indices) {
      val high = nibble(text[position * 2])
      val low = nibble(text[position * 2 + 1])
      if (high < 0 || low < 0) return null
      bytes[position] = (high shl 4 or low).toByte()
    }
    return bytes
  }

  fun toHex(bytes: ByteArray): String =
    buildString(bytes.size * 2) {
      bytes.forEach {
        append(HEX_DIGITS[it.toInt() shr 4 and 0xf])
        append(HEX_DIGITS[it.toInt() and 0xf])
      }
    }

  fun toBase64(bytes: ByteArray): String =
    buildString((bytes.size + 2) / 3 * 4) {
      var position = 0
      while (position < bytes.size) {
        val chunk = minOf(3, bytes.size - position)
        var bits = 0
        for (k in 0 until 3) bits = bits shl 8 or (if (k < chunk) bytes[position + k].toInt() and 0xff else 0)
        for (k in 0 until 4) append(if (k <= chunk) BASE64_ALPHABET[bits shr (18 - 6 * k) and 0x3f] else '=')
        position += chunk
      }
    }

  /** Standard alphabet with padding and no line breaks, or null. */
  fun base64(text: String): ByteArray? {
    if (text.length % 4 != 0) return null
    val padding = text.takeLastWhile { it == '=' }.length
    if (padding > 2) return null
    val body = text.dropLast(padding)
    val values = IntArray(body.length) { BASE64_ALPHABET.indexOf(body[it]) }
    if (values.any { it < 0 }) return null
    val out = ByteArray(text.length / 4 * 3 - padding)
    var written = 0
    var position = 0
    while (position < values.size) {
      val chunk = minOf(4, values.size - position)
      var bits = 0
      for (k in 0 until 4) bits = bits shl 6 or (if (k < chunk) values[position + k] else 0)
      for (k in 0 until chunk - 1) out[written++] = (bits shr (16 - 8 * k)).toByte()
      position += chunk
    }
    return out
  }

  /** Unsigned decimal without sign, separators or leading zeros, or null. */
  fun u64(text: String): ULong? {
    if (text.isEmpty() || text.any { it !in '0'..'9' } || (text.length > 1 && text[0] == '0')) return null
    return text.toULongOrNull()
  }

  private fun nibble(char: Char): Int =
    when (char) {
      in '0'..'9' -> char - '0'
      in 'a'..'f' -> char - 'a' + 10
      else -> -1
    }

  private const val HEX_DIGITS = "0123456789abcdef"
}
