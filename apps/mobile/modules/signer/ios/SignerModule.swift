import CoreFfi
import ExpoModulesCore
import UIKit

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

private func pairingSettings(_ raw: [String: Any]?) throws -> PairingSettings? {
  guard let raw else { return nil }
  guard let chain = try (raw["chainId"] as? String).map(releaseChain),
    let cooldown = (raw["cooldownSecs"] as? Int).flatMap(UInt32.init(exactly:)), cooldown > 0,
    let expiration = (raw["expirationSecs"] as? Int).flatMap(UInt32.init(exactly:)), expiration > 0
  else { throw PairFailure(code: .badParams) }
  return PairingSettings(chainId: chain, cooldownSecs: cooldown, expirationSecs: expiration)
}

private func peerMap(_ peer: PairedPeer) -> [String: Any] {
  [
    "role": peer.role.rawValue, "own": peer.own, "peer": peer.peer, "peerLabel": peer.peerLabel,
    "chainId": String(peer.chainId), "cooldownSecs": Int(peer.cooldownSecs),
    "expirationSecs": Int(peer.expirationSecs), "createdAt": String(peer.createdAt),
  ]
}

private func vaultMap(_ pin: VaultPin) -> [String: Any] {
  [
    "chainId": String(pin.chainId), "safe": pin.safe, "delay": pin.delay, "canceller": pin.canceller,
    "guardian": pin.guardian, "owner": pin.owner,
  ]
}

// ASCII digits only: `UInt64(String)` also takes a leading sign, which the Android side refuses.
private func releaseChain(_ chainId: String) throws -> UInt64 {
  guard Hex.isDecimal(chainId), let id = UInt64(chainId) else { throw PairFailure(code: .badParams) }
  return id
}

/// `vault_read_calls` asks for 16 reads; a list past this is not one of them.
private let maxSnapshotReads = 16
private let maxSnapshotReadBytes = 32 * 1024

/// The reads as bytes. A list that is long, has an odd or non-hex entry, or is too big is not a snapshot.
private func snapshotOf(_ entries: [String]) throws -> [Data] {
  guard entries.count <= maxSnapshotReads else { throw PairFailure(code: .badParams) }
  return try entries.map { entry in
    let hex = entry.hasPrefix("0x") ? String(entry.dropFirst(2)) : entry
    guard hex.utf8.count <= maxSnapshotReadBytes * 2, let bytes = Hex.decode(hex) else {
      throw PairFailure(code: .badParams)
    }
    return bytes
  }
}

private func releaseTx(_ raw: [String: Any]) throws -> SafeTxData {
  do { return try SignInputParser.parseSafe(raw) } catch { throw PairFailure(code: .badParams) }
}

private func releaseSignature(_ text: String) throws -> Data {
  let hex = text.hasPrefix("0x") ? String(text.dropFirst(2)) : text
  guard let bytes = try? SignInputParser.hex(hex, "signature"), bytes.count == 65 else {
    throw PairFailure(code: .badParams)
  }
  return bytes
}

private func safeTxMap(_ tx: SafeTxData) -> [String: Any] {
  [
    "safe": tx.safe, "to": tx.to, "value": tx.value, "data": tx.data.hexString,
    "operation": tx.operation == .call ? "call" : "delegate_call", "nonce": tx.nonce,
  ]
}

private func pairedMap(_ record: PairedRecord) -> [String: Any?] {
  [
    "peer": record.peer.map(peerMap), "successor": record.successor.map(peerMap),
    "vaults": record.vaults.map(vaultMap),
  ]
}

public class SignerModule: Module {
  private let unlocked = UnlockFlag()
  private var built: SignerController?
  private var shared: SharedStores?
  private let sharedLock = NSLock()
  private let privacyCover = PrivacyCover()
  private var lifecycle: [NSObjectProtocol] = []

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

  /// Plain status reads are synchronous, but the controller belongs to the main actor.
  private func onMain<T>(_ body: @MainActor (SignerController?) throws -> T) rethrows -> T {
    if Thread.isMainThread { return try MainActor.assumeIsolated { try body(self.built) } }
    return try DispatchQueue.main.sync { try MainActor.assumeIsolated { try body(self.built) } }
  }

  /// Pairing failures are outcomes for the app to show, not exceptions.
  private func pairCall(_ body: @MainActor (SignerController) async throws -> [String: Any]) async throws
    -> [String: Any]
  {
    do {
      return try await call(body)
    } catch let failure as PairFailure {
      return ["status": "failed", "reason": failure.code.wire]
    }
  }

  public func definition() -> ModuleDefinition {
    Name("VigilSigner")

    // The trust anchor is set here, below JavaScript, before any response is verified.
    // Bundled keys cannot fail to install; if they somehow did, verification reports
    // NoTrustAnchor and every response is treated as unavailable.
    Events("onDeviceLock")

    OnCreate {
      try? installTrustAnchor(anchor: .bundled)
      DispatchQueue.main.async {
        self.privacyCover.install()
        self.watchLifecycle()
      }
    }

    OnDestroy {
      self.lifecycle.forEach(NotificationCenter.default.removeObserver)
      self.lifecycle = []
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

    // The probes read files and ask the system, so they run off the JavaScript thread. A result
    // that cannot be produced is "unknown", never "clean".
    AsyncFunction("deviceIntegrity") { () -> [String: Any] in
      let device = IntegrityPolicy.device(JailbreakProbes.all())
      let result = DeviceIntegrity(device: device.state, app: .notChecked, signals: device.signals)
      IntegrityCache.record(result)
      return result.wire
    }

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

    AsyncFunction("provision") { (handle: String, mode: String) -> [String: Any] in
      guard let installMode = InstallMode(rawValue: mode) else { return ["status": "failed", "reason": "internal"] }
      return try await self.call { try await $0.provision(handle: handle, mode: installMode) }
    }

    AsyncFunction("unlock") { () -> [String: Any] in
      try await self.call { try await $0.unlock() }
    }

    // A device with no wallet has no record, which reads as needing the password.
    Function("passwordRequired") { () -> Bool in
      (try? self.stores().attempts.passwordRequired()) ?? true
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

    AsyncFunction("changePassword") { () -> String in
      try await self.call { try await $0.changePassword() }
    }

    AsyncFunction("showRecoveryPhrase") { () -> String in
      try await self.call { try await $0.showRecoveryPhrase() }
    }

    AsyncFunction("address") { (index: Int) -> String in
      try await self.call { try $0.address(index: index) }
    }

    Function("installMode") { () throws -> String in
      try self.onMain { controller in
        guard let controller else { throw exception(.locked) }
        return try controller.installMode()
      }
    }

    Function("paired") { () -> [String: Any?] in
      self.onMain { controller in pairedMap(controller?.paired() ?? .empty) }
    }

    // Screens that show a pairing code or a request to approve. The app switcher is covered for
    // every screen already.
    Function("setScreenSecure") { (secure: Bool) in
      DispatchQueue.main.async { self.privacyCover.setSecure(secure) }
    }

    Function("markOwnPrompt") { () in
      self.onMain { _ in (try? self.controller())?.markOwnPrompt() }
    }

    Function("ownPromptAgeMs") { () -> Double? in
      self.onMain { _ in (try? self.controller())?.ownPromptAgeMs().map(Double.init) }
    }

    AsyncFunction("pairBegin") {
      (role: String, label: String, account: Int, settings: [String: Any]?) -> [String: Any] in
      try await self.pairCall { controller in
        guard let pairRole = PairedRole(rawValue: role), account >= 0, account < 0x8000_0000 else {
          throw PairFailure(code: .notAvailable)
        }
        try controller.pairBegin(
          role: pairRole, label: label, account: UInt32(account), settings: try pairingSettings(settings))
        return ["status": "ok"]
      }
    }

    AsyncFunction("pairBeginReplacement") { (label: String) -> [String: Any] in
      try await self.pairCall { controller in
        try controller.pairBeginReplacement(label: label)
        return ["status": "ok"]
      }
    }

    AsyncFunction("pairFrames") { () -> [String: Any] in
      try await self.pairCall { ["status": "ok", "parts": try $0.pairFrames()] }
    }

    AsyncFunction("pairAccept") { (parts: [String]) -> [String: Any] in
      try await self.pairCall {
        try $0.pairAccept(parts)
        return ["status": "ok"]
      }
    }

    // The digits are shown and confirmed in a native window; JavaScript only starts it and gets the outcome.
    AsyncFunction("pairCompare") { () -> [String: Any] in
      try await self.pairCall { controller in
        guard let peer = try await controller.pairCompare() else { return ["status": "discarded"] }
        return ["status": "paired", "peer": peerMap(peer)]
      }
    }

    // Only the salt comes from the app; owner, guardian, network and delay come from the stored pairing.
    AsyncFunction("pairPlan") { (salt: String) -> [String: Any] in
      try await self.pairCall { controller in
        let hex = salt.hasPrefix("0x") ? String(salt.dropFirst(2)) : salt
        guard let bytes = try? SignInputParser.hex(hex, "salt"), bytes.count == 32 else {
          throw PairFailure(code: .badParams)
        }
        return ["status": "ok", "parts": try controller.pairPlan(salt: bytes)]
      }
    }

    // The vault comes from the stored pin; the app only says which one, and it must name the paired guardian.
    AsyncFunction("pairMove") { (chainId: String, safe: String) -> [String: Any] in
      try await self.pairCall { controller in
        return ["status": "ok", "parts": try controller.pairMove(chainId: try releaseChain(chainId), safe: safe)]
      }
    }

    AsyncFunction("pairJoin") { (parts: [String]) -> [String: Any] in
      try await self.pairCall { ["status": "joined", "vault": vaultMap(try $0.pairJoin(parts))] }
    }

    // The four steps of a transaction both owners sign. Each is checked against the stored pairing and
    // pins, so the fields below are only what the frames are built from, never who or what to trust.
    AsyncFunction("pairRelease") { (chainId: String, tx: [String: Any], ownerSignature: String) -> [String: Any] in
      try await self.pairCall { controller in
        let parts = try controller.pairRelease(
          chainId: try releaseChain(chainId), tx: try releaseTx(tx), ownerSignature: try releaseSignature(ownerSignature))
        return ["status": "ok", "parts": parts]
      }
    }

    AsyncFunction("pairReleaseRead") { (parts: [String]) -> [String: Any] in
      try await self.pairCall { controller in
        let request = try controller.pairReleaseRead(parts)
        return [
          "status": "read", "chainId": String(request.chainId), "safeTx": safeTxMap(request.tx),
          "hash": request.hash.hexString,
        ]
      }
    }

    AsyncFunction("pairReleaseAnswer") { (chainId: String, tx: [String: Any], signature: String) -> [String: Any] in
      try await self.pairCall { controller in
        let parts = try controller.pairReleaseAnswer(
          chainId: try releaseChain(chainId), tx: try releaseTx(tx), signature: try releaseSignature(signature))
        return ["status": "ok", "parts": parts]
      }
    }

    AsyncFunction("pairReleaseAccept") { (chainId: String, tx: [String: Any], parts: [String]) -> [String: Any] in
      try await self.pairCall { controller in
        let signature = try controller.pairReleaseAccept(
          chainId: try releaseChain(chainId), tx: try releaseTx(tx), parts)
        return ["status": "accepted", "signature": signature.hexString]
      }
    }

    AsyncFunction("pairCancel") { () in
      try await self.call { $0.pairCancel() }
    }

    // The app's reads of the vault go to the core, which checks them against the pin this phone stored; only then
    // does the pin of that vault stop being provisional.
    AsyncFunction("pairVerified") { (chainId: String, safe: String, snapshot: [String]) -> [String: Any] in
      try await self.pairCall { controller in
        try controller.pairVerified(chainId: try releaseChain(chainId), safe: safe, snapshot: try snapshotOf(snapshot))
        return ["status": "ok"]
      }
    }

    // The reads show the vault with its new guardian; the pin this phone staged when it signed the replacement takes
    // over only if the core agrees they match it.
    AsyncFunction("pairReplaced") { (chainId: String, safe: String, snapshot: [String]) -> [String: Any] in
      try await self.pairCall { controller in
        try controller.pairReplaced(chainId: try releaseChain(chainId), safe: safe, snapshot: try snapshotOf(snapshot))
        return ["status": "ok"]
      }
    }

    // A vault found again from the seed. The owner comes from the derived account, never from the app, and the user
    // vouches for the guardian in a native window unless this phone is paired with it already.
    AsyncFunction("pairRecover") {
      (chainId: String, account: Int, vault: [String: Any], snapshot: [String]) -> [String: Any] in
      try await self.pairCall { controller in
        let chain = try releaseChain(chainId)
        guard let index = UInt32(exactly: account) else { throw PairFailure(code: .badParams) }
        guard let cooldown = (vault["cooldownSecs"] as? Int).flatMap(UInt32.init(exactly:)), cooldown > 0 else {
          throw PairFailure(code: .badParams)
        }
        func field(_ name: String) throws -> String {
          guard let text = vault[name] as? String else { throw PairFailure(code: .badParams) }
          return text
        }
        let pin = try await controller.pairRecover(
          chainId: chain, account: index, safe: try field("safe"), delay: try field("delay"),
          canceller: try field("canceller"), guardian: try field("guardian"), cooldownSecs: cooldown,
          snapshot: try snapshotOf(snapshot))
        guard let pin else { return ["status": "declined"] }
        return ["status": "pinned", "vault": vaultMap(pin)]
      }
    }

    // A guardian restored from its words. The guardian is this phone's own account; the app names only the other key,
    // and the user vouches for it in a native window.
    AsyncFunction("pairRecoverGuardian") { (chainId: String, vault: [String: Any], snapshot: [String]) -> [String: Any] in
      try await self.pairCall { controller in
        let chain = try releaseChain(chainId)
        guard let cooldown = (vault["cooldownSecs"] as? Int).flatMap(UInt32.init(exactly:)), cooldown > 0 else {
          throw PairFailure(code: .badParams)
        }
        func field(_ name: String) throws -> String {
          guard let text = vault[name] as? String else { throw PairFailure(code: .badParams) }
          return text
        }
        let pin = try await controller.pairRecoverGuardian(
          chainId: chain, safe: try field("safe"), delay: try field("delay"), canceller: try field("canceller"),
          owner: try field("owner"), cooldownSecs: cooldown, snapshot: try snapshotOf(snapshot))
        guard let pin else { return ["status": "declined"] }
        return ["status": "pinned", "vault": vaultMap(pin)]
      }
    }

    // Drops a pin after the dialog and, while this phone is still the vault's guardian, the PIN.
    AsyncFunction("pairForget") { (chainId: String, safe: String) -> [String: Any] in
      try await self.pairCall { controller in
        let forgotten = try await controller.pairForget(chainId: try releaseChain(chainId), safe: safe)
        return ["status": forgotten ? "forgotten" : "declined"]
      }
    }

    // The creation failed or the chain holds something else: the plan salt and the unchecked pin are dropped.
    AsyncFunction("pairAbandon") { () -> [String: Any] in
      try await self.pairCall { controller in
        try controller.pairAbandon()
        return ["status": "ok"]
      }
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

    AsyncFunction("installFlagsLoad") { () -> String? in
      try await self.call { try $0.installFlagsLoad() }
    }

    AsyncFunction("installFlagsSave") { (text: String) in
      try await self.call { try $0.installFlagsSave(text) }
    }

    AsyncFunction("wakeMatches") { (pages: [[String: Any]]) -> Bool in
      try await self.call { try $0.wakeMatches(pages) }
    }

    AsyncFunction("updateFilter") { (entries: [[String: Any]]) in
      try await self.call { try $0.updateFilter(entries: entries) }
    }

    AsyncFunction("decoyAddress") { (index: Int) -> String in
      try await self.call { try $0.decoyAddress(index: index) }
    }

    AsyncFunction("setSecondPassword") { () -> String in
      try await self.call { try await $0.setSecondPassword() }
    }

    AsyncFunction("removeSecondPassword") { () -> String in
      try await self.call { try await $0.removeSecondPassword() }
    }

    AsyncFunction("sealBackup") { () -> [String: Any] in
      try await self.call { try await $0.sealBackup() }
    }

    AsyncFunction("exportBackup") { () -> String in
      try await self.call { try await $0.exportBackup() }
    }

    AsyncFunction("restoreBackup") { (mode: String) -> [String: Any] in
      guard let installMode = InstallMode(rawValue: mode) else { return ["status": "failed", "reason": "internal"] }
      return try await self.call { try await $0.restoreBackup(mode: installMode) }
    }

    AsyncFunction("erase") { (auth: String) -> String in
      try await self.call { try await $0.erase(auth: auth) }
    }

    View(SecretFieldView.self) {
      Events("onState", "onResult")

      // Anything that is not a known key leaves the field unbuilt, so nothing JavaScript sends
      // can name a purpose of its own.
      Prop("purpose") { (view: SecretFieldView, value: String) in
        view.purpose = SecretPurpose(rawValue: value)
      }

      Prop("submitLabel") { (view: SecretFieldView, value: String) in
        view.submitLabel = SubmitLabel(rawValue: value)
      }

      OnViewDidUpdateProps { (view: SecretFieldView) in
        view.host = try? self.controller()
        view.build()
      }
    }
  }

  /// Auto-lock timing, and a lock the moment the device locks, whatever was marked.
  @MainActor
  private func watchLifecycle() {
    let center = NotificationCenter.default
    lifecycle = [
      center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) {
        [weak self] _ in MainActor.assumeIsolated { self?.built?.onBackground() }
      },
      center.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) {
        [weak self] _ in MainActor.assumeIsolated { self?.built?.onForeground() }
      },
      center.addObserver(
        forName: UIApplication.protectedDataWillBecomeUnavailableNotification, object: nil, queue: .main
      ) { [weak self] _ in
        MainActor.assumeIsolated {
          guard let self else { return }
          self.built?.onDeviceLocked()
          self.sendEvent("onDeviceLock", [:])
        }
      },
    ]
  }
}
