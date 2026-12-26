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
 * checks are the core's, passed in as [check]'s `settable`, and so is the zxcvbn `score`, which
 * sees dictionary words, keyboard runs and sequences that counting character kinds misses.
 */
object PasswordRules {
  const val MIN_CHARS = 10
  const val MAX_CHARS = 64

  /** What opening accepts; the field caps input here. */
  const val MAX_BYTES = 256

  // zxcvbn's own bands: below 3 is guessable, 3 is safely unguessable, 4 very unguessable.
  private const val OKAY_SCORE = 3
  private const val STRONG_SCORE = 4

  fun characters(chars: CharArray, length: Int): Int = Character.codePointCount(chars, 0, length)

  fun lengthInRange(characters: Int): Boolean = characters in MIN_CHARS..MAX_CHARS

  fun check(chars: CharArray, length: Int, settable: Boolean, score: Int): PasswordCheck {
    val count = characters(chars, length)
    val longEnough = lengthInRange(count)
    val strength = when {
      count < MIN_CHARS -> PasswordStrength.TooShort
      !settable || !longEnough -> PasswordStrength.Weak
      score >= STRONG_SCORE -> PasswordStrength.Strong
      score >= OKAY_SCORE -> PasswordStrength.Okay
      else -> PasswordStrength.Weak
    }
    return PasswordCheck(longEnough, settable, strength)
  }
}
