package app.vigil.signer.logic

/**
 * The digits or characters typed so far, in one array that is wiped when it is handed over,
 * cleared or abandoned. Nothing here is ever a String.
 */
class PinBuffer(private val capacity: Int = PinRules.PASSCODE_MAX) {
  private val bytes = ByteArray(capacity)

  var length: Int = 0
    private set

  fun append(char: Byte): Boolean {
    if (length == capacity) return false
    bytes[length++] = char
    return true
  }

  fun backspace() {
    if (length > 0) bytes[--length] = 0
  }

  /** A copy for the caller to own and wipe; the buffer itself is cleared. */
  fun take(): ByteArray {
    val copy = bytes.copyOf(length)
    clear()
    return copy
  }

  fun clear() {
    bytes.wipe()
    length = 0
  }
}
