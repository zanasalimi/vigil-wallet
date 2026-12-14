import Foundation

enum DeviceState: String {
  case clean, compromised, unknown
}

enum AppState: String {
  case verified
  case unverifiedBuild = "unverified_build"
  case tampered
  case notChecked = "not_checked"
  case unknown
}

/// The kind of evidence, never the path or scheme it came from.
enum IntegritySignal: String {
  case jailbreakFiles = "jailbreak_files"
  case jailbreakSchemes = "jailbreak_schemes"
  case sandboxWrite = "sandbox_write"
  case injectedLibraries = "injected_libraries"
}

struct IntegrityProbe {
  let signal: IntegritySignal
  let run: () throws -> Bool

  init(_ signal: IntegritySignal, run: @escaping () throws -> Bool) {
    self.signal = signal
    self.run = run
  }
}

struct DeviceIntegrity: Equatable {
  let device: DeviceState
  let app: AppState
  let signals: [IntegritySignal]

  static let unknown = DeviceIntegrity(device: .unknown, app: .unknown, signals: [])

  var wire: [String: Any] {
    ["device": device.rawValue, "app": app.rawValue, "signals": signals.map(\.rawValue)]
  }
}

enum IntegrityPolicy {
  /// A probe that finds something outranks one that failed, and a failed probe with nothing found
  /// is "unknown": a check that could not look must never read as a clean bill of health.
  static func device(_ probes: [IntegrityProbe]) -> (state: DeviceState, signals: [IntegritySignal]) {
    let results = probes.map { probe in (probe.signal, Result { try probe.run() }) }
    let found = results.compactMap { signal, result -> IntegritySignal? in
      if case .success(true) = result { return signal }
      return nil
    }
    if !found.isEmpty { return (.compromised, found) }
    let anyFailed = results.contains { if case .failure = $0.1 { return true } else { return false } }
    return results.isEmpty || anyFailed ? (.unknown, []) : (.clean, [])
  }
}
