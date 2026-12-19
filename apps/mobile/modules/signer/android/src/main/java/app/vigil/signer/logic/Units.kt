package app.vigil.signer.logic

import java.math.BigInteger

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

  /**
   * An amount for a glance: [text] is the core's formatted amount rounded to four decimals as the kit
   * does. [below] is set when the value is smaller than the last digit shown, so the caller can say
   * "less than" instead of letting a real cost read as nothing. The exact figure stays in the details.
   */
  data class Brief(val text: String, val below: Boolean)

  private val SHOWN = Regex("""^(\d[\d,]*)\.(\d{5,})( .+)$""")
  private const val BRIEF_DECIMALS = 4
  private const val ROUND_UP_FROM = '5'

  fun brief(formatted: String): Brief {
    val match = SHOWN.matchEntire(formatted) ?: return Brief(formatted, below = false)
    val (whole, fraction, rest) = match.destructured
    val plain = whole.replace(",", "")
    val kept = fraction.take(BRIEF_DECIMALS)
    if (plain.trimStart('0').isEmpty() && kept.all { it == '0' }) return Brief("0.${"0".repeat(BRIEF_DECIMALS - 1)}1$rest", below = true)
    val scaled = BigInteger(plain + kept) + if (fraction[BRIEF_DECIMALS] >= ROUND_UP_FROM) BigInteger.ONE else BigInteger.ZERO
    val digits = scaled.toString().padStart(BRIEF_DECIMALS + 1, '0')
    val integer = digits.dropLast(BRIEF_DECIMALS)
    val decimals = digits.takeLast(BRIEF_DECIMALS).trimEnd('0')
    val grouped = integer.reversed().chunked(GROUP).joinToString(",").reversed()
    return Brief(if (decimals.isEmpty()) "$grouped$rest" else "$grouped.$decimals$rest", below = false)
  }
}
