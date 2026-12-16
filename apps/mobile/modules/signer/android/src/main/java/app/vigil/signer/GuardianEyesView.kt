package app.vigil.signer

import android.content.Context
import android.view.ViewGroup
import app.vigil.signer.ui.GuardianMood
import app.vigil.signer.ui.GuardianView
import app.vigil.signer.ui.unlockGaze
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView

/**
 * `VigilGuardianEyes`: the guardian's eyes as a native view, for the lock screen. JavaScript
 * chooses the mood by key and the size by layout. The eyes also follow the password being typed
 * into the lock field, and that link stays inside the app's native code: the view has no events,
 * and no prop that carries a length, a position or a direction.
 */
class GuardianEyesView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val eyes = GuardianView(context)

  override val shouldUseAndroidLayout = true

  init {
    // Decorative: the screen's text says what the eyes show.
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
    addView(eyes, LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
  }

  internal fun showMood(key: String) {
    eyes.setMood(GuardianMood.fromWire(key))
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    unlockGaze.attach(eyes)
  }

  override fun onDetachedFromWindow() {
    unlockGaze.detach(eyes)
    super.onDetachedFromWindow()
  }
}
