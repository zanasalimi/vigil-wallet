package app.vigil.signer.logic

/** Who holds something switched on, so it goes off only when the last one lets go. */
class Holds {
  var count = 0
    private set

  /** True when this is the first hold, so the thing has to be switched on now. */
  fun take(): Boolean {
    count += 1
    return count == 1
  }

  /** True when the last hold went, so the thing has to be switched off now. A release with none held is ignored. */
  fun release(): Boolean {
    if (count == 0) return false
    count -= 1
    return count == 0
  }
}
