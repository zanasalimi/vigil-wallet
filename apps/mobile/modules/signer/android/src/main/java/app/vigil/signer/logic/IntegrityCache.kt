package app.vigil.signer.logic

/**
 * The last answer of the device check, kept in native memory so the confirmation sheet can show
 * its warning without asking JavaScript, which a compromised phone could make say anything.
 */
object IntegrityCache {
  @Volatile
  private var last: DeviceIntegrity? = null

  fun record(result: DeviceIntegrity) {
    last = result
  }

  fun clear() {
    last = null
  }

  /** Only evidence warns here; "unknown" and an unverified build are shown quietly elsewhere. */
  val warns: Boolean
    get() = last?.let { it.device == DeviceState.Compromised || it.app == AppState.Tampered } == true
}
