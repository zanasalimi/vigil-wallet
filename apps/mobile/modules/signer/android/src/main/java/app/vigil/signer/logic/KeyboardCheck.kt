package app.vigil.signer.logic

import android.content.pm.ApplicationInfo

/** An enabled keyboard as the input method manager lists it: its id and its app's flags. */
data class InputMethod(val id: String, val appFlags: Int)

/**
 * Whether the default keyboard shipped with the system. Any other keyboard sees every character
 * of a password, so the field warns about it. A default that cannot be matched to an enabled
 * keyboard is treated as one that is not the system's.
 */
object KeyboardCheck {
  private const val SYSTEM = ApplicationInfo.FLAG_SYSTEM or ApplicationInfo.FLAG_UPDATED_SYSTEM_APP

  fun isSystem(defaultId: String?, enabled: List<InputMethod>): Boolean {
    val current = enabled.firstOrNull { it.id == defaultId } ?: return false
    return current.appFlags and SYSTEM != 0
  }
}
