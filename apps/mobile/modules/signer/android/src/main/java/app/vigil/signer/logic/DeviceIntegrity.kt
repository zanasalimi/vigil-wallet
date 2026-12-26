package app.vigil.signer.logic

enum class DeviceState(val wire: String) {
  Clean("clean"),
  Compromised("compromised"),
  Unknown("unknown"),
}

enum class AppState(val wire: String) {
  Verified("verified"),
  UnverifiedBuild("unverified_build"),
  Tampered("tampered"),
  Unknown("unknown"),
}

/** The kind of evidence, never the path or package it came from. */
enum class IntegritySignal(val wire: String) {
  SuBinary("su_binary"),
  TestKeys("test_keys"),
  Magisk("magisk"),
  WritableSystem("writable_system"),
}

class IntegrityProbe(val signal: IntegritySignal, val run: () -> Boolean)

data class DeviceIntegrity(val device: DeviceState, val app: AppState, val signals: List<IntegritySignal>) {
  fun toWire(): Map<String, Any> =
    mapOf("device" to device.wire, "app" to app.wire, "signals" to signals.map { it.wire })

  companion object {
    val Unknown = DeviceIntegrity(DeviceState.Unknown, AppState.Unknown, emptyList())
  }
}

object IntegrityPolicy {
  /**
   * A probe that finds something outranks one that failed, and a failed probe with nothing found
   * is "unknown": a check that could not look must never read as a clean bill of health.
   */
  fun device(probes: List<IntegrityProbe>): Pair<DeviceState, List<IntegritySignal>> {
    val results = probes.map { it.signal to runCatching(it.run) }
    val found = results.filter { it.second.getOrNull() == true }.map { it.first }
    return when {
      found.isNotEmpty() -> DeviceState.Compromised to found
      results.isEmpty() || results.any { it.second.isFailure } -> DeviceState.Unknown to emptyList()
      else -> DeviceState.Clean to emptyList()
    }
  }
}
