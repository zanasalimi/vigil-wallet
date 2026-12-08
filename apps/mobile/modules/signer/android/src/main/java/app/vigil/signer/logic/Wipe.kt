package app.vigil.signer.logic

/** Overwrites secret bytes in place. Callers do this in `finally`, never on the happy path only. */
fun ByteArray.wipe() {
  fill(0)
}

/** Runs [block] and wipes [secret] afterwards, whether it returns or throws. */
inline fun <T> withWiped(secret: ByteArray, block: (ByteArray) -> T): T =
  try {
    block(secret)
  } finally {
    secret.wipe()
  }
