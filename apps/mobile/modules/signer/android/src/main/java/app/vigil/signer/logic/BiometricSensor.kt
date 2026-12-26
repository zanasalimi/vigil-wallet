package app.vigil.signer.logic

/** Which biometric sensor the phone has, only so the app can name the button; the system prompt decides the rest. */
enum class BiometricSensor(val wire: String) {
  Face("face"),
  Fingerprint("fingerprint"),
  None("none"),
  ;

  companion object {
    /** A phone with both is named for the fingerprint, which every such phone's prompt accepts. */
    fun of(hasFingerprint: Boolean, hasFace: Boolean): BiometricSensor =
      when {
        hasFingerprint -> Fingerprint
        hasFace -> Face
        else -> None
      }
  }
}
