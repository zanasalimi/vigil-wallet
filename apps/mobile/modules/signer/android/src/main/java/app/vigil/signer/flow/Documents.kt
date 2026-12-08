package app.vigil.signer.flow

sealed interface Picked {
  data object Cancelled : Picked

  /** Nothing readable came back: the provider failed or the file is far too large to be a backup. */
  data object Unreadable : Picked

  class Bytes(val bytes: ByteArray) : Picked
}

enum class Saved { Done, Cancelled, Failed }

/** The platform's document picker, so the app needs no storage permission. */
interface Documents {
  suspend fun pick(): Picked

  suspend fun save(name: String, bytes: ByteArray): Saved
}
