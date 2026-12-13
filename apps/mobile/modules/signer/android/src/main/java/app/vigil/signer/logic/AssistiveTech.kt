package app.vigil.signer.logic

/**
 * Which assistive technologies cannot perform a press-and-hold. A screen reader's touch
 * exploration is reported by the system; Switch Access and Voice Access are only visible as
 * enabled accessibility services, so they are recognised by package.
 */
object AssistiveTech {
  private val noHoldServices = setOf(
    "com.google.android.accessibility.switchaccess",
    "com.google.android.apps.accessibility.voiceaccess",
  )

  fun needsTwoStep(touchExploration: Boolean, enabledServicePackages: Collection<String>): Boolean =
    touchExploration || enabledServicePackages.any { it in noHoldServices }
}
