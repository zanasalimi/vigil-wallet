package app.vigil.signer.logic

/**
 * The strength the backup file's password page shows, 0 to 4, as the design draws it: bars that
 * fill from "Too easy to guess" to "Very strong". Only this number leaves the field; the core's
 * own check still decides whether the password is accepted when it is saved.
 */
object BackupMeter {
  const val MAX = 4
  private const val MIN_LENGTH = 10
  private const val LONG_LENGTH = 18

  fun score(chars: CharArray, length: Int): Int {
    if (length == 0) return 0
    var lower = false
    var upperOrDigit = false
    var other = false
    for (index in 0 until length) {
      val char = chars[index]
      when {
        char in 'a'..'z' -> lower = true
        char in 'A'..'Z' || char in '0'..'9' -> upperOrDigit = true
        else -> other = true
      }
    }
    var score = 1
    if (length >= MIN_LENGTH) score += 1
    if (lower && upperOrDigit) score += 1
    if (other || length >= LONG_LENGTH) score += 1
    return if (length < MIN_LENGTH) minOf(score, 1) else score
  }
}
