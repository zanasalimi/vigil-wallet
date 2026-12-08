package app.vigil.signer.logic

/** Dates for expiries. UTC and written out, so a deadline reads the same on every device. */
object DateText {
  private val months = listOf("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
  private const val DAY = 86_400L
  private const val HOUR = 3_600L
  private const val MINUTE = 60L

  /** Core saturates a permit that never expires to the largest value; past year 9999 is "no expiry". */
  private const val LAST_SHOWN = 253_402_300_799L

  fun format(epochSeconds: ULong): String? {
    if (epochSeconds > LAST_SHOWN.toULong()) return null
    val seconds = epochSeconds.toLong()
    val days = seconds / DAY
    val rest = seconds % DAY
    // Civil date from a day count (Howard Hinnant's algorithm), valid for every date shown.
    val shifted = days + 719_468
    val era = shifted / 146_097
    val dayOfEra = shifted - era * 146_097
    val yearOfEra = (dayOfEra - dayOfEra / 1_460 + dayOfEra / 36_524 - dayOfEra / 146_096) / 365
    val dayOfYear = dayOfEra - (365 * yearOfEra + yearOfEra / 4 - yearOfEra / 100)
    val monthIndex = (5 * dayOfYear + 2) / 153
    val day = dayOfYear - (153 * monthIndex + 2) / 5 + 1
    val month = if (monthIndex < 10) monthIndex + 3 else monthIndex - 9
    val year = yearOfEra + era * 400 + if (month <= 2) 1 else 0
    val hour = rest / HOUR
    val minute = rest % HOUR / MINUTE
    return "$day ${months[(month - 1).toInt()]} $year, ${hour.toString().padStart(2, '0')}:${minute.toString().padStart(2, '0')} UTC"
  }
}
