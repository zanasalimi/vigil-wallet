package app.vigil.signer.logic

/**
 * How one signature is confirmed. Kept apart from the controller so the reason the password pad
 * gives is always the true one: a phone with a screen lock is never told it has none.
 */
enum class ConfirmRoute {
  /** The key that signs only after the system prompt. */
  Prompt,

  /** The phone has no screen lock, so no such key can exist. */
  PasswordNoScreenLock,

  /** The phone has a screen lock but the key is gone, for example after a keystore reset. The password stands in and the key is made again. */
  PasswordRepair,

  /** The phone has a screen lock but cannot show the prompt for this key. */
  PasswordNoPrompt,
  ;

  companion object {
    fun of(presenceAvailable: Boolean, hasScreenLock: Boolean, hasPresenceKey: Boolean): ConfirmRoute =
      when {
        !hasScreenLock -> PasswordNoScreenLock
        !presenceAvailable -> PasswordNoPrompt
        hasPresenceKey -> Prompt
        else -> PasswordRepair
      }
  }
}
