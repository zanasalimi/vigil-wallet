package app.vigil.signer

import android.app.Activity
import android.graphics.Color
import android.os.Build
import android.view.View
import android.view.ViewGroup
import app.vigil.signer.logic.RecentsCover
import app.vigil.signer.logic.RecentsCoverPolicy

/**
 * The plain black cover for the app switcher, on every screen. From API 33 the system leaves the
 * window out of the snapshot; before that a black view is drawn over it while the app is paused.
 * The window's secure flag is not used for this, because it would also block screenshots everywhere.
 */
internal object PrivacyCover {
  private var overlay: View? = null

  fun onForeground(activity: Activity) {
    when (RecentsCoverPolicy.forSdk(Build.VERSION.SDK_INT)) {
      RecentsCover.SystemOptOut -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) activity.setRecentsScreenshotEnabled(false)
      RecentsCover.BlackOverlay -> remove()
    }
  }

  fun onBackground(activity: Activity) {
    if (RecentsCoverPolicy.forSdk(Build.VERSION.SDK_INT) != RecentsCover.BlackOverlay || overlay != null) return
    val root = activity.window?.decorView as? ViewGroup ?: return
    val cover = View(activity).apply { setBackgroundColor(Color.BLACK) }
    root.addView(cover, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    overlay = cover
  }

  private fun remove() {
    overlay?.let { (it.parent as? ViewGroup)?.removeView(it) }
    overlay = null
  }
}
