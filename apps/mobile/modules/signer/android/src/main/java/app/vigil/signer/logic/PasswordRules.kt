package app.vigil.signer.logic

enum class PasswordStrength { TooShort, Weak, Okay, Strong }

/** The rule lines and the meter of a password being set. Nothing here leaves native code. */
data class PasswordCheck(val longEnough: Boolean, val notCommon: Boolean, val strength: PasswordStrength) {
  val acceptable: Boolean
    get() = longEnough && notCommon
}

/**
 * The rules shown while a password is typed. The core decides at submit, on the normalised
 * bytes; these only tell the user ahead of time. The common-password and repeated-character
 * checks are the core's, passed in as [check]'s `settable`.
 */
object PasswordRules {
  const val MIN_CHARS = 10
  const val MAX_CHARS = 64

  /** What opening accepts; the field caps input here. */
  const val MAX_BYTES = 256

  private const val WEAK_BELOW_BITS = 50.0
  private const val STRONG_FROM_BITS = 70.0
  private const val LOWER = 26
  private const val UPPER = 26
  private const val DIGITS = 10
  private const val SYMBOLS = 33

  // Letters of other scripts are counted as one wide alphabet, so a Persian password is not
  // judged by the Latin alphabet's size.
  private const val OTHER = 100

  fun characters(chars: CharArray, length: Int): Int = Character.codePointCount(chars, 0, length)

  fun lengthInRange(characters: Int): Boolean = characters in MIN_CHARS..MAX_CHARS

  fun check(chars: CharArray, length: Int, settable: Boolean): PasswordCheck {
    val count = characters(chars, length)
    val longEnough = lengthInRange(count)
    val strength = when {
      count < MIN_CHARS -> PasswordStrength.TooShort
      !settable || !longEnough -> PasswordStrength.Weak
      else -> grade(chars, length, count)
    }
    return PasswordCheck(longEnough, settable, strength)
  }

  // An estimate from length and the kinds of character used. It only ranks passwords the core
  // already accepts, and never refuses one.
  private fun grade(chars: CharArray, length: Int, count: Int): PasswordStrength {
    var lower = false
    var upper = false
    var digit = false
    var symbol = false
    var other = false
    var index = 0
    while (index < length) {
      val point = Character.codePointAt(chars, index, length)
      when (point) {
        in 'a'.code..'z'.code -> lower = true
        in 'A'.code..'Z'.code -> upper = true
        in '0'.code..'9'.code -> digit = true
        in 0x20..0x7e -> symbol = true
        else -> other = true
      }
      index += Character.charCount(point)
    }
    val pool = (if (lower) LOWER else 0) + (if (upper) UPPER else 0) + (if (digit) DIGITS else 0) +
      (if (symbol) SYMBOLS else 0) + (if (other) OTHER else 0)
    val bits = count * (Math.log(pool.toDouble()) / Math.log(2.0))
    return when {
      bits < WEAK_BELOW_BITS -> PasswordStrength.Weak
      bits < STRONG_FROM_BITS -> PasswordStrength.Okay
      else -> PasswordStrength.Strong
    }
  }
}
