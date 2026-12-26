package app.vigil.signer.logic

/** How the app switcher is kept from showing a snapshot of the app. */
enum class RecentsCover {
  /** The window is left out of the recents snapshot by the system. */
  SystemOptOut,

  /** A black view is drawn over the window while the app is paused. */
  BlackOverlay,
}

object RecentsCoverPolicy {
  /** `setRecentsScreenshotEnabled` exists from API 33; before that only an overlay hides the screen. */
  private const val OPT_OUT_FROM_API = 33

  fun forSdk(sdk: Int): RecentsCover = if (sdk >= OPT_OUT_FROM_API) RecentsCover.SystemOptOut else RecentsCover.BlackOverlay
}
