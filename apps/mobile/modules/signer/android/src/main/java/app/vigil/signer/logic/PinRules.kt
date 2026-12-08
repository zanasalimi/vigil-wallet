package app.vigil.signer.logic

enum class PinKind { Digits, Passcode }

sealed interface PinCheck {
  data object Valid : PinCheck

  data object TooShort : PinCheck

  data object BadCharacters : PinCheck

  data object Weak : PinCheck
}

/** What a PIN or passcode may be, applied to the bytes the pad collected. */
object PinRules {
  const val DIGITS = 6
  const val PASSCODE_MIN = 8
  const val PASSCODE_MAX = 64

  fun check(kind: PinKind, pin: ByteArray): PinCheck =
    when (kind) {
      PinKind.Digits -> checkDigits(pin)
      PinKind.Passcode -> checkPasscode(pin)
    }

  private fun checkDigits(pin: ByteArray): PinCheck {
    if (pin.size != DIGITS || pin.any { it !in ZERO..NINE }) return PinCheck.BadCharacters
    return if (isWeak(pin)) PinCheck.Weak else PinCheck.Valid
  }

  private fun checkPasscode(pin: ByteArray): PinCheck {
    if (pin.size < PASSCODE_MIN) return PinCheck.TooShort
    if (pin.size > PASSCODE_MAX || pin.any { it !in PRINTABLE_ASCII }) return PinCheck.BadCharacters
    return PinCheck.Valid
  }

  // The same refusal text is used when a new PIN opens the other slot, so the two read alike.
  private fun isWeak(pin: ByteArray): Boolean {
    val allSame = pin.all { it == pin[0] }
    val ascending = (1 until pin.size).all { pin[it] - pin[it - 1] == 1 }
    val descending = (1 until pin.size).all { pin[it - 1] - pin[it] == 1 }
    val repeatedBlock = (2..3).any { size ->
      pin.size % size == 0 && (size until pin.size).all { pin[it] == pin[it - size] }
    }
    val pairs = pin[0] == pin[1] && pin[2] == pin[3] && pin[4] == pin[5]
    return allSame || ascending || descending || repeatedBlock || pairs
  }

  private val ZERO = '0'.code.toByte()
  private val NINE = '9'.code.toByte()
  private val PRINTABLE_ASCII = 0x20.toByte()..0x7e.toByte()
}
