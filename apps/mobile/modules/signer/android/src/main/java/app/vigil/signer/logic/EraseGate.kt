package app.vigil.signer.logic

enum class EraseRoute { AskPassword, AskDeviceCredential, Refused }

/**
 * Which proof an erase needs. The in-app dialog is only a question, never a gate, so every route
 * that is allowed to erase has a native check behind it, and anything else is refused.
 */
object EraseGate {
  fun route(auth: String, sessionOpen: Boolean, hasScreenLock: Boolean): EraseRoute =
    when (auth) {
      "password" -> if (sessionOpen) EraseRoute.AskPassword else EraseRoute.Refused
      // The device path is for a locked wallet whose password is forgotten. With a session open the
      // password is known, and without a screen lock there is nothing native to ask.
      "device" -> if (!sessionOpen && hasScreenLock) EraseRoute.AskDeviceCredential else EraseRoute.Refused
      else -> EraseRoute.Refused
    }
}
