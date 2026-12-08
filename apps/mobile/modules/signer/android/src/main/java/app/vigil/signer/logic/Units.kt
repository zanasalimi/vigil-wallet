package app.vigil.signer.logic

/**
 * Display formatting for integer amounts. Everything works on the decimal digits as text, so
 * no amount ever passes through a floating-point type or a fixed-width integer.
 */
object Units {
  private const val GROUP = 3

  /** "1,234.5 USDC" from base units, or null when [raw] is not a decimal integer. */
  fun format(raw: String, decimals: Int, symbol: String): String? {
    val negative = raw.startsWith("-") || raw.startsWith("−")
    val digits = raw.removePrefix("-").removePrefix("−")
    if (digits.isEmpty() || digits.any { it !in '0'..'9' } || decimals < 0) return null
    val trimmed = digits.trimStart('0').ifEmpty { "0" }
    val padded = trimmed.padStart(decimals + 1, '0')
    val whole = padded.substring(0, padded.length - decimals)
    val fraction = padded.substring(padded.length - decimals).trimEnd('0')
    val grouped = whole.reversed().chunked(GROUP).joinToString(",").reversed()
    val number = if (fraction.isEmpty()) grouped else "$grouped.$fraction"
    val sign = if (negative && trimmed != "0") "−" else ""
    return "$sign$number $symbol"
  }

  /** The symbol an already formatted amount ends with, such as "ETH" for "0.001 ETH". */
  fun symbolOf(formatted: String): String? =
    formatted.substringAfterLast(' ', "").takeIf { it.isNotEmpty() && it.any(Char::isLetter) }
}
