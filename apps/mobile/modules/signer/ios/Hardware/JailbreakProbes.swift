import Foundation
import MachO
import UIKit

/// Names of libraries that tweak or instrument a running app and are not part of iOS.
enum JailbreakNames {
  private static let injected = [
    "MobileSubstrate", "SubstrateLoader", "substrate", "libhooker", "ellekit", "TweakInject",
    "FridaGadget", "frida", "cycript", "SSLKillSwitch",
  ]

  static func isInjected(_ imagePath: String) -> Bool {
    let name = imagePath.lowercased()
    return injected.contains { name.contains($0.lowercased()) }
  }
}

/// Local heuristics only. A determined jailbreak can hide from all of them, so the answer is a
/// warning and signing is never blocked by it.
enum JailbreakProbes {
  private static let paths = [
    "/Applications/Cydia.app", "/Applications/Sileo.app", "/Applications/Zebra.app",
    "/Applications/Filza.app", "/Library/MobileSubstrate/MobileSubstrate.dylib",
    "/Library/MobileSubstrate/DynamicLibraries", "/var/jb", "/var/lib/cydia", "/etc/apt",
    "/private/var/lib/apt", "/usr/sbin/sshd", "/usr/bin/ssh", "/bin/bash", "/usr/libexec/sftp-server",
    "/private/var/stash",
  ]
  /// Each needs an entry under `LSApplicationQueriesSchemes`, or the system answers "no" to all.
  private static let schemes = ["cydia", "sileo", "zbra", "filza"]

  static func all() -> [IntegrityProbe] {
    #if targetEnvironment(simulator)
      // The simulator runs on a Mac, where these paths and writes mean nothing about the phone.
      return []
    #else
      return [
        IntegrityProbe(.jailbreakFiles) { paths.contains { FileManager.default.fileExists(atPath: $0) } },
        IntegrityProbe(.jailbreakSchemes, run: schemeInstalled),
        IntegrityProbe(.sandboxWrite, run: canWriteOutsideSandbox),
        IntegrityProbe(.injectedLibraries, run: hasInjectedLibrary),
      ]
    #endif
  }

  private static func schemeInstalled() -> Bool {
    let ask = {
      schemes.contains { scheme in
        URL(string: "\(scheme)://").map { UIApplication.shared.canOpenURL($0) } ?? false
      }
    }
    return Thread.isMainThread ? ask() : DispatchQueue.main.sync(execute: ask)
  }

  // A sandboxed app cannot create a file here; one that can has lost its sandbox.
  private static func canWriteOutsideSandbox() throws -> Bool {
    let path = "/private/vigil-\(UUID().uuidString)"
    do {
      try Data([0]).write(to: URL(fileURLWithPath: path))
    } catch {
      return false
    }
    try? FileManager.default.removeItem(atPath: path)
    return true
  }

  private static func hasInjectedLibrary() -> Bool {
    (0..<_dyld_image_count()).contains { index in
      _dyld_get_image_name(index).map { JailbreakNames.isInjected(String(cString: $0)) } ?? false
    }
  }
}
