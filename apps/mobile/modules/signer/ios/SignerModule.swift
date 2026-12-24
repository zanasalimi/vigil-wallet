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

private let planSaltBytes = 32
private let pairingIdBytes = 32
private let guardianKeys = 64
private let delayReadCount = 2

private func pairingSettings(_ raw: [String: Any]) throws -> PairingSettings {
  guard let chain = try (raw["chainId"] as? String).map(releaseChain),
    let cooldown = (raw["cooldownSecs"] as? Int).flatMap(UInt32.init(exactly:)), cooldown > 0,
    let expiration = (raw["expirationSecs"] as? Int).flatMap(UInt32.init(exactly:)), expiration > 0
  else { throw PairFailure(code: .badParams) }
  return PairingSettings(chainId: chain, cooldownSecs: cooldown, expirationSecs: expiration)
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

/// `walletOf` names the wallet behind an owner account, so the app can sign for the vault without account indexes.
private func pairingMap(_ pairing: BookPairing, _ walletOf: (UInt32) -> UInt32?) -> [String: Any] {
  let key: [String: Any]
  switch pairing.key {
  case let .account(index):
    var map: [String: Any] = ["kind": "account", "index": Int(index)]
    if let id = walletOf(index) { map["walletId"] = Int(id) }
    key = map
  case let .guardian(guardianKey, address):
    var map: [String: Any] = ["kind": "guardian", "address": address]
    if case let .tree(index) = guardianKey { map["index"] = index }
    key = map
  }
  return [
    "id": pairing.id.hexString, "role": pairing.role.wire, "key": key, "own": pairing.own, "peer": pairing.peer,
    "peerLabel": pairing.peerLabel, "ownerName": pairing.ownerName, "chainId": String(pairing.settings.chainId),
    "cooldownSecs": Int(pairing.settings.cooldownSecs), "expirationSecs": Int(pairing.settings.expirationSecs),
    "createdAt": String(pairing.createdAt), "restored": pairing.restored,
  ]
}

private func bookMap(_ view: BookView, _ walletOf: (UInt32) -> UInt32?) -> [String: Any] {
  [
    "pairings": view.pairings.map { pairingMap($0, walletOf) },
    "vaults": view.vaults.map { held -> [String: Any] in
      let state: [String: Any]
      switch held.state {
      case .provisional: state = ["kind": "provisional"]
      case .checked: state = ["kind": "checked"]
      case let .inactive(successor): state = ["kind": "inactive", "successor": successor]
      }
      return [
        "pairingId": held.pairing.hexString, "role": held.role.wire, "state": state, "vault": vaultMap(held.pin),
        "legacyKey": held.legacyKey,
      ]
    },
    "successors": view.successors.map { successor -> [String: Any] in
      [
        "chainId": String(successor.vault.chainId), "safe": successor.vault.safe,
        "pairing": pairingMap(successor.pairing, walletOf),
      ]
    },
  ]
}

private func guardianMap(_ outcome: GuardianSigning) -> [String: Any] {
  switch outcome {
  case let .signed(signature): return ["status": "signed", "signedTx": signature.hexString]
  case let .answered(parts): return ["status": "approved", "parts": parts]
  case .rejected: return ["status": "rejected"]
  case let .blocked(reasons): return ["status": "blocked", "reasons": reasons]
  case .stale: return ["status": "stale"]
  case .failed: return ["status": "failed", "reason": "internal"]
  }
}

private func pairingIdOf(_ text: String) throws -> Data {
  let hex = text.hasPrefix("0x") ? String(text.dropFirst(2)) : text
  guard let bytes = try? SignInputParser.hex(hex, "pairingId"), bytes.count == pairingIdBytes else {
    throw PairFailure(code: .badParams)
  }
  return bytes
}

/// Input the parser refuses is a bad parameter, not an internal error.
private func parsed<T>(_ body: () throws -> T) throws -> T {
  do {
    return try body()
  } catch is SignInputError {
    throw PairFailure(code: .badParams)
  }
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
      attempts: AttemptCounter(
        store: KeychainAttemptStore(), core: CoreKeysProvider.makeAttempts(), clock: DeviceBootClock()))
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
      made.onWalletsChanged = { [weak self] dropped in self?.sendEvent("onWalletsChanged", WalletWire.dropped(dropped)) }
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
  /// A wallet call's refusals are statuses for the app to show, not exceptions.
  private func walletCall(_ body: @MainActor (SignerController) async throws -> [String: Any]) async throws
    -> [String: Any]
  {
    do {
      return try await call(body)
    } catch let failure as WalletFailure {
      return ["status": WalletWire.status(failure.code)]
    } catch is SignInputError {
      return ["status": "unknown"]
    } catch let failure as KeyFailure {
      return ["status": failure.code == .locked ? "locked" : "failed"]
    } catch {
      return ["status": "failed"]
    }
  }

  private func pairCall(_ body: @MainActor (SignerController) async throws -> [String: Any]) async throws
    -> [String: Any]
  {
    do {
      return try await call(body)
    } catch let failure as PairFailure {
      return ["status": "failed", "reason": failure.code.wire]
    } catch let failure as KeyFailure {
      return ["status": "failed", "reason": failure.code == .locked ? "locked" : "internal"]
    }
  }

  public func definition() -> ModuleDefinition {
    Name("VigilSigner")

    // The trust anchor is set here, below JavaScript, before any response is verified.
    // Bundled keys cannot fail to install; if they somehow did, verification reports
    // NoTrustAnchor and every response is treated as unavailable.
    Events("onDeviceLock", "onWalletsChanged")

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

    Function("biometricKind") { () -> String in DeviceCapabilities.biometricKind().rawValue }

    Function("biometricsChanged") { () -> Bool in DeviceCapabilities.biometricsChanged() }

    Function("biometricsOffByChange") { () -> Bool in DeviceCapabilities.biometricsOffByChange() }

    // A device with no wallet has no record, which reads as no free tries to warn about.
    Function("triesLeft") { () -> Int? in
      guard let parts = try? self.stores() else { return nil }
      return AttemptSchedule.triesLeftBeforeWait(parts.attempts.failedAttempts)
    }

    // Read from the install-level record, which erasing the wallet does not touch.
    AsyncFunction("deviceFactsLoad") { () -> Int? in
      InstallFacts(directory: try InstallFacts.standardDirectory()).warningSeen()
    }

    AsyncFunction("deviceFactsSave") { (signalSet: Int) in
      try InstallFacts(directory: try InstallFacts.standardDirectory()).saveWarningSeen(signalSet)
    }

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

    AsyncFunction("importPhrase") { () -> [String: Any] in
      try await self.call { try await $0.importPhrase() }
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

    // A device with no wallet has no record, which reads as needing the password.
    Function("passwordRequired") { () -> Bool in
      ((try? self.stores().attempts.passwordRequired()) ?? true) || DeviceCapabilities.biometricsChanged()
    }

    AsyncFunction("lock") { () in
      try await self.call { $0.lock() }
    }

    AsyncFunction("enrolBiometrics") { () -> String in
      try await self.call { try await $0.enrolBiometrics() }
    }

    AsyncFunction("disableBiometrics") { () -> String in
      try await self.call { try await $0.disableBiometrics() }
    }

    AsyncFunction("changePassword") { () -> String in
      try await self.call { try await $0.changePassword() }
    }

    AsyncFunction("showRecoveryPhrase") { () -> String in
      try await self.call { try await $0.showRecoveryPhrase() }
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

    // The book: what this persona is paired with and which vaults it pins. Public data only.
    AsyncFunction("pairings") { () -> [String: Any] in
      try await self.pairCall { ["status": "ok", "book": bookMap(try $0.pairings(), $0.walletOfAccount)] }
    }

    AsyncFunction("bookHealth") { () -> [String: Any] in
      try await self.pairCall { ["status": try $0.bookHealth()] }
    }

    AsyncFunction("reservedAccounts") { () -> [Int] in
      try await self.call { try $0.reservedAccounts() }
    }

    // Wallets. JavaScript sees ids, names, addresses and kinds; the list itself and every key stay in native code.
    AsyncFunction("wallets") { () -> [String: Any] in
      try await self.call { WalletWire.result($0.walletsResult()) }
    }

    AsyncFunction("checkWalletName") { (name: String, renaming: Double?) -> [String: Any] in
      try await self.walletCall { controller in
        let id = try renaming.map { try SignInputParser.walletId($0) }
        return ["status": "ok", "name": try controller.checkWalletName(name, renaming: id)]
      }
    }

    AsyncFunction("addWallet") { (name: String) -> [String: Any] in
      try await self.walletCall { ["status": "added", "wallet": WalletWire.wallet(try $0.addWallet(name))] }
    }

    AsyncFunction("addWatchWallet") { (address: String, name: String) -> [String: Any] in
      try await self.walletCall {
        ["status": "added", "wallet": WalletWire.wallet(try $0.addWatchWallet(address: address, name: name))]
      }
    }

    AsyncFunction("renameWallet") { (id: Double, name: String) -> [String: Any] in
      try await self.walletCall { controller in
        try controller.renameWallet(try SignInputParser.walletId(id), name: name)
        return ["status": "renamed"]
      }
    }

    AsyncFunction("removeWallet") { (id: Double, pending: Bool) -> String in
      guard let wallet = try? SignInputParser.walletId(id) else { return "unknown" }
      return try await self.call { await $0.removeWallet(wallet, pending: pending) }
    }

    AsyncFunction("walletAddressesForRefresh") { () -> [String] in
      try await self.call { (try? $0.walletAddressesForRefresh()) ?? [] }
    }

    AsyncFunction("walletDiscoveryAddresses") { () -> [String]? in
      try await self.call { (try? $0.walletDiscoveryAddresses()) ?? nil }
    }

    AsyncFunction("discoverWallets") { (addresses: [String], activity: [Bool]) -> [String: Any] in
      try await self.walletCall { controller in
        ["status": "done", "added": try controller.discoverWallets(addresses: addresses, activity: activity).map(WalletWire.wallet)]
      }
    }

    // The key is typed or pasted into a native window and held until the name arrives. The handle is all JavaScript gets.
    AsyncFunction("importKeyBegin") { () -> [String: Any] in
      try await self.call { controller in
        let begun = await controller.importKeyBegin()
        guard begun.status == "ready", let handle = begun.handle, let address = begun.address else {
          return ["status": begun.status]
        }
        return ["status": "ready", "handle": handle, "address": address]
      }
    }

    AsyncFunction("importKeyCommit") { (handle: String, name: String) -> [String: Any] in
      try await self.walletCall { controller in
        guard let row = try controller.importKeyCommit(handle: handle, name: name) else { return ["status": "expired"] }
        return ["status": "added", "wallet": WalletWire.wallet(row)]
      }
    }

    AsyncFunction("importKeyDiscard") { (handle: String) in
      try await self.call { $0.importKeyDiscard(handle: handle) }
    }

    Function("vaultLimits") { () throws -> [String: Int] in
      try self.onMain { _ in
        let limits = try self.controller().vaultLimits()
        return ["owned": limits.owned, "guarded": limits.guarded]
      }
    }

    AsyncFunction("bookSlotPlan") { (chainId: String) -> [String: Any] in
      try await self.pairCall { controller in
        let plan = try controller.slotPlan(chainId: try releaseChain(chainId))
        return [
          "status": "ok",
          "slots": plan.slots.map { slot -> [String: Any] in
            ["chainId": String(slot.chainId), "safe": slot.safe, "delay": slot.delay, "real": slot.real]
          },
          "reserves": plan.reserves,
        ]
      }
    }

    AsyncFunction("guardianKeyAddresses") { () -> [String] in
      try await self.call { try $0.guardianKeyAddresses() }
    }

    // Only this phone's label, the account and the terms come from the app; the core checks each.
    AsyncFunction("pairBeginMain") {
      (label: String, walletId: Double, settings: [String: Any], ownerName: String) -> [String: Any] in
      try await self.pairCall { controller in
        let wallet = try parsed { try SignInputParser.walletId(walletId) }
        try controller.pairBeginMain(
          wallet: wallet, label: label, ownerName: ownerName, settings: try pairingSettings(settings))
        return ["status": "ok"]
      }
    }

    // `usedOnChain` says which of the 64 guardian keys already have a nonce or a balance, so a fresh key is picked.
    AsyncFunction("pairBeginGuardian") { (label: String, usedOnChain: [Bool]) -> [String: Any] in
      try await self.pairCall { controller in
        guard usedOnChain.count == guardianKeys else { throw PairFailure(code: .badParams) }
        let begun = try await controller.pairBeginGuardian(label: label, usedOnChain: usedOnChain)
        return ["status": begun ? "ok" : "cancelled"]
      }
    }

    AsyncFunction("pairBeginReplacement") { (chainId: String, safe: String, label: String) -> [String: Any] in
      try await self.pairCall { controller in
        try controller.pairBeginReplacement(vault: VaultKey(chainId: try releaseChain(chainId), safe: safe), label: label)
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
        guard let pairing = try await controller.pairCompare() else { return ["status": "discarded"] }
        return ["status": "paired", "pairingId": pairing.hexString]
      }
    }

    // Only the salt comes from the app; owner, guardian, network and delay come from the stored pairing.
    AsyncFunction("pairPlan") { (pairingId: String, salt: String) -> [String: Any] in
      try await self.pairCall { controller in
        let hex = salt.hasPrefix("0x") ? String(salt.dropFirst(2)) : salt
        guard let bytes = try? SignInputParser.hex(hex, "salt"), bytes.count == planSaltBytes else {
          throw PairFailure(code: .badParams)
        }
        return ["status": "ok", "parts": try controller.pairPlan(pairing: try pairingIdOf(pairingId), salt: bytes)]
      }
    }

    AsyncFunction("pairJoin") { (pairingId: String, parts: [String]) -> [String: Any] in
      try await self.pairCall {
        ["status": "joined", "vault": vaultMap(try $0.pairJoin(pairing: try pairingIdOf(pairingId), parts: parts))]
      }
    }

    // A vault handed over by its owner after a replacement. The reads must show it with this phone as guardian.
    AsyncFunction("pairJoinMoved") { (pairingId: String, parts: [String], snapshot: [String]) -> [String: Any] in
      try await self.pairCall { controller in
        let pin = try controller.pairJoinMoved(
          pairing: try pairingIdOf(pairingId), parts: parts, snapshot: try snapshotOf(snapshot))
        return ["status": "joined", "vault": vaultMap(pin)]
      }
    }

    // The vault comes from the stored pin; the app only says which one.
    AsyncFunction("pairMove") { (chainId: String, safe: String) -> [String: Any] in
      try await self.pairCall { controller in
        ["status": "ok", "parts": try controller.pairMove(vault: VaultKey(chainId: try releaseChain(chainId), safe: safe))]
      }
    }

    AsyncFunction("pairVaultCode") { (chainId: String, safe: String) -> [String: Any] in
      try await self.pairCall { controller in
        ["status": "ok", "parts": try controller.pairVaultCode(vault: VaultKey(chainId: try releaseChain(chainId), safe: safe))]
      }
    }

    AsyncFunction("pairCancel") { () in
      try await self.call { $0.pairCancel() }
    }

    // A transaction both keys sign. Each step is checked against the book, so the fields below are only what the
    // frames are built from, never who or what to trust.
    AsyncFunction("pairRelease") { (chainId: String, tx: [String: Any], ownerSignature: String) -> [String: Any] in
      try await self.pairCall { controller in
        let parts = try controller.pairRelease(
          chainId: try releaseChain(chainId), tx: try releaseTx(tx), ownerSignature: try releaseSignature(ownerSignature))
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

    // The ticket the core issues for a request stays native; the app sees what the request asks for.
    AsyncFunction("pairReleaseRead") { (parts: [String]) -> [String: Any] in
      try await self.pairCall { controller in
        let ticket = try controller.pairReleaseRead(parts)
        let request = ticket.request
        return [
          "status": "read", "chainId": String(request.chainId), "safeTx": safeTxMap(request.tx),
          "hash": request.hash.hexString, "expiresAt": String(ticket.expiresAt),
        ]
      }
    }

    // Signs the request read last after the signing sheet, and returns the frame that carries the signature back.
    AsyncFunction("pairReleaseApprove") {
      (chainId: String, safe: String, replacement: [String: Any]?) -> [String: Any] in
      try await self.pairCall { controller in
        let replace = try replacement.map { raw in
          guard case let .replaceGuardian(data) = try parsed({ try SignInputParser.parseReplace(raw) }) else {
            throw PairFailure(code: .badParams)
          }
          return data
        }
        return guardianMap(
          await controller.pairReleaseApprove(vault: VaultKey(chainId: try releaseChain(chainId), safe: safe), replace: replace))
      }
    }

    AsyncFunction("guardianCancelReads") { (chainId: String, safe: String) -> [String: Any] in
      try await self.pairCall { controller in
        let reads = try controller.guardianCancelReads(vault: VaultKey(chainId: try releaseChain(chainId), safe: safe))
        return ["status": "ok", "reads": reads.map { ["to": $0.to, "data": $0.data.hexString] }]
      }
    }

    // The core checks the nonce against the Delay's own counters in the reads and builds the call from the pin.
    AsyncFunction("guardianCancel") {
      (chainId: String, safe: String, newTxNonce: String, delayReads: [String], fee: [String: Any]) -> [String: Any] in
      try await self.pairCall { controller in
        let reads = try snapshotOf(delayReads)
        guard reads.count == delayReadCount else { throw PairFailure(code: .badParams) }
        let outcome = await controller.guardianCancel(
          vault: VaultKey(chainId: try releaseChain(chainId), safe: safe),
          newTxNonce: try parsed { try SignInputParser.amountOf(newTxNonce, "newTxNonce") },
          reads: DelayReadsData(txNonce: reads[0], queueNonce: reads[1]),
          fee: try parsed { try SignInputParser.parseFee(fee) })
        return guardianMap(outcome)
      }
    }

    AsyncFunction("guardianSweep") {
      (chainId: String, safe: String, toWalletId: Double, balance: String, fee: [String: Any]) -> [String: Any] in
      try await self.pairCall { controller in
        let wallet = try parsed { try SignInputParser.walletId(toWalletId) }
        let outcome = await controller.guardianSweep(
          vault: VaultKey(chainId: try releaseChain(chainId), safe: safe), toWallet: wallet,
          balance: try parsed { try SignInputParser.amountOf(balance, "balance") },
          fee: try parsed { try SignInputParser.parseFee(fee) })
        return guardianMap(outcome)
      }
    }

    // The app's reads of the vault, as raw bytes: the core decides whether they show the vault as pinned.
    AsyncFunction("pairVerified") { (chainId: String, safe: String, snapshot: [String]) -> [String: Any] in
      try await self.pairCall { controller in
        try controller.pairVerified(
          vault: VaultKey(chainId: try releaseChain(chainId), safe: safe), snapshot: try snapshotOf(snapshot))
        return ["status": "ok"]
      }
    }

    // The staged replacement takes over only if the core agrees the reads show it.
    AsyncFunction("pairReplaced") { (chainId: String, safe: String, snapshot: [String]) -> [String: Any] in
      try await self.pairCall { controller in
        try controller.pairReplaced(
          vault: VaultKey(chainId: try releaseChain(chainId), safe: safe), snapshot: try snapshotOf(snapshot))
        return ["status": "ok"]
      }
    }

    // A vault found again from the seed or the guardian words. The key is the one the core derives, never the app's,
    // and the user vouches for the other key in a native window unless the book already does.
    AsyncFunction("pairRecover") { (vault: [String: Any], snapshot: [String]) -> [String: Any] in
      try await self.pairCall { controller in
        let recovered = try parsed { try SignInputParser.parseRecovered(vault) }
        let pinned = try await controller.pairRecover(vault: recovered, snapshot: try snapshotOf(snapshot))
        return ["status": pinned ? "pinned" : "declined"]
      }
    }

    // Drops a pin after the dialog and, while this phone is still the vault's guardian, the password.
    AsyncFunction("pairForget") { (chainId: String, safe: String) -> [String: Any] in
      try await self.pairCall { controller in
        let forgotten = try await controller.pairForget(vault: VaultKey(chainId: try releaseChain(chainId), safe: safe))
        return ["status": forgotten ? "forgotten" : "declined"]
      }
    }

    // The creation failed or the chain holds something else: the plan salt and the unchecked pin are dropped.
    AsyncFunction("pairAbandon") { () -> [String: Any] in
      try await self.pairCall { controller in
        try await controller.pairAbandon()
        return ["status": "ok"]
      }
    }

    AsyncFunction("guardianWordsChecked") { () -> Bool in
      try await self.call { try $0.guardianWordsChecked() }
    }

    // The words are shown and checked in native windows; JavaScript gets the outcome only.
    AsyncFunction("showGuardianWords") { () -> String in
      try await self.call { try await $0.showGuardianWords() }
    }

    AsyncFunction("checkGuardianWords") { () -> String in
      try await self.call { try await $0.checkGuardianWords() }
    }

    AsyncFunction("restoreGuardianWords") { () -> String in
      try await self.call { try await $0.restoreGuardianWords() }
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

    AsyncFunction("restoreBackup") { () -> [String: Any] in
      try await self.call { try await $0.restoreBackup() }
    }

    AsyncFunction("erase") { (auth: String) -> String in
      try await self.call { try await $0.erase(auth: auth) }
    }

    View(SecretFieldView.self) {
      Events("onState", "onResult", "onSubmitting")

      // Anything that is not a known key leaves the field unbuilt, so nothing JavaScript sends
      // can name a purpose of its own.
      Prop("purpose") { (view: SecretFieldView, value: String) in
        view.purpose = SecretPurpose(rawValue: value)
      }

      Prop("submitLabel") { (view: SecretFieldView, value: String) in
        view.submitLabel = SubmitLabel(rawValue: value)
      }

      Prop("repeat") { (view: SecretFieldView, value: Bool) in
        view.repeatsPassword = value
      }

      Prop("different") { (view: SecretFieldView, value: Bool) in
        view.differentRule = value
      }

      // Anything but a known key reads as the default words.
      Prop("submitSignal") { (view: SecretFieldView, value: Int) in
        view.submitSignal = value
      }

      Prop("placeholder") { (view: SecretFieldView, value: String) in
        view.placeholderKey = Placeholder(rawValue: value) ?? .new
      }

      OnViewDidUpdateProps { (view: SecretFieldView) in
        view.host = try? self.controller()
        view.build()
      }
    }

    View(PhraseFieldView.self) {
      Events("onState")

      OnViewDidUpdateProps { (view: PhraseFieldView) in
        view.host = try? self.controller()
        view.build()
      }
    }

    // No events and one prop, the mood's key: what the eyes follow is not something a script sees.
    View(GuardianEyesView.self) {
      Prop("mood") { (view: GuardianEyesView, value: String) in
        view.moodKey = value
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
