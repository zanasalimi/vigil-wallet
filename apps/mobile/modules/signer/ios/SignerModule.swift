import CoreFfi
import ExpoModulesCore

/// What JavaScript is told when a call cannot be served. It carries no secret.
private func exception(_ error: SignerError) -> Exception {
  let detail: String
  switch error {
  case .keysUnavailable: detail = "Key functions are not available in this build."
  case .locked: detail = "The wallet is locked."
  case .notProvisioned: detail = "No wallet has been set up on this phone."
  case .unknownSeed: detail = "That seed handle is not valid."
  case .invalid: detail = "A value passed to the signer was not valid."
  }
  return Exception(name: "SignerError", description: detail)
}

public class SignerModule: Module {
  private let unlocked = UnlockFlag()
  private var built: SignerController?
  private var shared: SharedStores?
  private let sharedLock = NSLock()
  private let privacyCover = PrivacyCover()

  /// What the controller and the plain status reads share. Built once, from any thread.
  private struct SharedStores {
    let crypto: EnclaveCrypto
    let storage: VaultStorage
    let attempts: AttemptCounter
  }

  private func stores() throws -> SharedStores {
    sharedLock.lock()
    defer { sharedLock.unlock() }
    if let shared { return shared }
    let crypto = EnclaveCrypto()
    let made = SharedStores(
      crypto: crypto,
      storage: VaultStorage(crypto: crypto, directory: try VaultStorage.standardDirectory()),
      attempts: AttemptCounter(store: KeychainAttemptStore(), clock: DeviceBootClock()))
    shared = made
    return made
  }

  /// Built on first use, on the main actor, because it owns screens.
  @MainActor
  private func controller() throws -> SignerController {
    if let built { return built }
    do {
      let parts = try stores()
      let made = SignerController(
        core: CoreKeysProvider.make(), crypto: parts.crypto, storage: parts.storage,
        attempts: parts.attempts, unlocked: unlocked)
      built = made
      return made
    } catch {
      throw exception(.notProvisioned)
    }
  }

  private func call<T>(_ body: @MainActor (SignerController) async throws -> T) async throws -> T {
    do {
      return try await body(try await controller())
    } catch let error as SignerError {
      throw exception(error)
    }
  }

  public func definition() -> ModuleDefinition {
    Name("VigilSigner")

    // The trust anchor is set here, below JavaScript, before any response is verified.
    // Bundled keys cannot fail to install; if they somehow did, verification reports
    // NoTrustAnchor and every response is treated as unavailable.
    OnCreate {
      try? installTrustAnchor(anchor: .bundled)
      DispatchQueue.main.async { self.privacyCover.install() }
    }

    Function("devFixtures") { () -> [[String: String?]] in
      devFixtures().map { fixture in
        var chainId: String?
        var minBlock: String?
        if case let .chain(chain, block) = fixture.binding {
          chainId = String(chain)
          minBlock = String(block)
        }
        return [
          "name": fixture.name,
          "envelope": String(decoding: fixture.envelope, as: UTF8.self),
          "requestHash": fixture.requestHash.map { String(format: "%02x", $0) }.joined(),
          "chainId": chainId,
          "minBlock": minBlock,
        ]
      }
    }

    Function("capabilities") { () -> [String: Any] in DeviceCapabilities.snapshot() }

    Function("isUnlocked") { () -> Bool in self.unlocked.get() }

    Function("biometricsEnrolled") { () -> Bool in DeviceCapabilities.biometricsEnrolled() }

    Function("walletExists") { () -> Bool in
      (try? self.stores().storage.isProvisioned) ?? false
    }

    // A device with no wallet has no counter record, which the counter reads as the longest
    // lock-out, so "no wallet" is answered first.
    Function("lockoutRemainingMs") { () -> Int in
      guard let parts = try? self.stores(), parts.storage.isProvisioned else { return 0 }
      if case let .lockedOut(remaining) = parts.attempts.gate() { return Int(remaining) }
      return 0
    }

    AsyncFunction("generateSeed") { (wordCount: Int) -> String in
      try await self.call { try $0.generateSeed(wordCount: wordCount) }
    }

    AsyncFunction("revealSeed") { (handle: String) -> String in
      try await self.call { try await $0.revealSeed(handle: handle) }
    }

    AsyncFunction("checkSeed") { (handle: String) -> String in
      try await self.call { try await $0.checkSeed(handle: handle) }
    }

    AsyncFunction("pickSeed") { () -> [String: Any] in
      try await self.call { try await $0.pickSeed() }
    }

    AsyncFunction("discardSeed") { (handle: String) in
      try await self.call { $0.discardSeed(handle: handle) }
    }

    AsyncFunction("provision") { (handle: String) -> [String: Any] in
      try await self.call { try await $0.provision(handle: handle) }
    }

    AsyncFunction("unlock") { () -> [String: Any] in
      try await self.call { try await $0.unlock() }
    }

    AsyncFunction("lock") { () in
      try await self.call { $0.lock() }
    }

    AsyncFunction("enrolBiometrics") { () -> String in
      try await self.call { try await $0.enrolBiometrics() }
    }

    AsyncFunction("disableBiometrics") { () in
      try await self.call { $0.disableBiometrics() }
    }

    AsyncFunction("changePin") { () -> String in
      try await self.call { try await $0.changePin() }
    }

    AsyncFunction("showRecoveryPhrase") { () -> String in
      try await self.call { try await $0.showRecoveryPhrase() }
    }

    AsyncFunction("address") { (index: Int) -> String in
      try await self.call { try $0.address(index: index) }
    }

    AsyncFunction("openStore") { () -> [String: String] in
      try await self.call { try $0.openStore() }
    }

    AsyncFunction("sealStore") { (token: String, document: String) in
      try await self.call { try $0.sealStore(token: token, document: document) }
    }

    AsyncFunction("sign") { (request: [String: Any], verdicts: [[String: Any]], context: [String: Any]) -> [String: Any] in
      // Everything JavaScript sent is checked here, before the core sees any of it.
      guard let input = try? SignInputParser.parse(request: request, verdicts: verdicts, context: context)
      else { return ["status": "error"] }
      return try await self.call { await $0.sign(input) }
    }

    AsyncFunction("setDuress") { () -> String in
      try await self.call { try await $0.setDuress() }
    }

    AsyncFunction("sealBackup") { () -> [String: Any] in
      try await self.call { try await $0.sealBackup() }
    }

    AsyncFunction("exportBackup") { () -> String in
      try await self.call { try await $0.exportBackup() }
    }

    AsyncFunction("restoreBackup") { () -> [String: Any] in
      try await self.call { try await $0.restoreBackup() }
    }

    AsyncFunction("erase") { (auth: String) -> String in
      try await self.call { try await $0.erase(auth: auth) }
    }
  }
}
