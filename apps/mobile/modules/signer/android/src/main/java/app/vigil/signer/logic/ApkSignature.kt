package app.vigil.signer.logic

object ApkSignature {
  private val digest = Regex("^[0-9a-f]{64}$")

  /** Null when any entry is not a SHA-256 digest, so a typo in the build never reads as "no check". */
  private fun parse(configured: String): Set<String>? {
    val entries = configured.split(',', ';').map { it.trim().replace(":", "").lowercase() }.filter { it.isNotEmpty() }
    return if (entries.isNotEmpty() && entries.all(digest::matches)) entries.toSet() else null
  }

  /**
   * `configured` is the release certificate fingerprint chosen at build time, one or several
   * separated by commas so a rotation can ship in two steps. A build with none, such as a
   * debug build, has nothing to compare with and says so; it is not accused of tampering.
   * Every signer of the installed app must be a configured one.
   */
  fun assess(configured: String, installedDigests: () -> List<String>): AppState {
    if (configured.isBlank()) return AppState.UnverifiedBuild
    val expected = parse(configured) ?: return AppState.Unknown
    val installed = runCatching(installedDigests).getOrNull()?.map { it.lowercase() }
    return when {
      installed.isNullOrEmpty() -> AppState.Unknown
      expected.containsAll(installed) -> AppState.Verified
      else -> AppState.Tampered
    }
  }
}
