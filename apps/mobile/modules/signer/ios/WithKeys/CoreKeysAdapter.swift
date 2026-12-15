import CoreFfi
import Foundation

// The only file that touches the generated uniffi Swift types. Generated names are written with
// the `CoreFfi.` prefix because this module declares plain types of the same names. The mapping
// follows docs/api/contracts.md: records become structs with camelCase fields, enums with data
// become enums with labelled associated values, u64 is UInt64, Vec<u8> is Data and the foreign
// trait is a protocol.

final class CoreKeysAdapter: KeyCore {
  func bip39Words() -> [String] { CoreFfi.bip39Words() }

  func generateSeed(_ wordCount: WordCount) throws -> CoreSeed {
    do {
      let seed = try CoreFfi.Seed.generate(wordCount: wordCount == .twelve ? .twelve : .twentyFour)
      return AdapterSeed(seed)
    } catch { throw keyFailure(error) }
  }

  func seedFromWordIndices(_ packed: Data) throws -> CoreSeed {
    do { return AdapterSeed(try CoreFfi.Seed.fromWordIndices(indices: packed)) } catch { throw keyFailure(error) }
  }

  func calibrateKdf() throws -> KdfParams {
    do {
      let params = try CoreFfi.calibrateKdf()
      return KdfParams(memoryKib: params.memoryKib, iterations: params.iterations, parallelism: params.parallelism)
    } catch { throw keyFailure(error) }
  }

  func provision(
    seed: CoreSeed, mode: InstallMode, password: Data, params: KdfParams, presenceKeyA: Data?,
    presenceKeyB: Data?, hardware: HardwareDevice
  ) throws -> Provisioned {
    guard let adapterSeed = seed as? AdapterSeed, let inner = adapterSeed.seed else {
      throw KeyFailure(code: .internal)
    }
    do {
      let blobs = try CoreFfi.provision(
        seed: inner, mode: mode == .guardian ? .guardian : .wallet, pin: password,
        params: CoreFfi.KdfParams(
          memoryKib: params.memoryKib, iterations: params.iterations, parallelism: params.parallelism),
        presenceKeyA: presenceKeyA, presenceKeyB: presenceKeyB, hardware: HardwareBridge(hardware))
      return Provisioned(
        slotA: blobs.slotA, slotB: blobs.slotB, storeA: blobs.storeA, storeB: blobs.storeB,
        installSalt: blobs.installSalt, filter: blobs.filter)
    } catch { throw keyFailure(error) }
  }

  func wakeMatches(_ page: FeedPage, installSalt: Data, filter: Data) throws -> Bool {
    do {
      return try CoreFfi.wakeMatches(
        envelope: page.envelope, requestHash: page.requestHash, installSalt: installSalt, filter: filter)
    } catch { throw KeyFailure(code: .internal) }
  }

  func unlock(password: Data, slotA: Data, slotB: Data, hardware: HardwareDevice) throws -> CoreSession {
    do {
      return try AdapterSession(
        CoreFfi.unlock(pin: password, slotA: slotA, slotB: slotB, hardware: HardwareBridge(hardware)))
    } catch { throw unlockFailure(error) }
  }

  func unlockWithKeys(keyA: Data, keyB: Data, slotA: Data, slotB: Data) throws -> CoreSession {
    do {
      return try AdapterSession(CoreFfi.unlockWithKeys(keyA: keyA, keyB: keyB, slotA: slotA, slotB: slotB))
    } catch { throw unlockFailure(error) }
  }

  // The bindings do not export the password rules yet, so both answer as unavailable and the
  // callers fall back to refusing a new password rather than guessing at the rules.
  func normalisePassword(_ text: String) throws -> Data { throw KeyFailure(code: .notAvailable) }

  func passwordSettable(_ password: Data) throws -> Bool { throw KeyFailure(code: .notAvailable) }

  func passphraseAcceptable(_ passphrase: Data) -> Bool {
    CoreFfi.passphraseStrength(passphrase: passphrase).acceptable
  }

  func openBackup(file: Data, passphrase: Data) throws -> CoreBackup {
    do { return AdapterBackup(try CoreFfi.openBackup(file: file, passphrase: passphrase)) } catch {
      throw backupFailure(error)
    }
  }

  func restore(
    backup: CoreBackup, mode: InstallMode, password: Data, params: KdfParams, presenceKeyA: Data?, presenceKeyB: Data?,
    hardware: HardwareDevice
  ) throws -> Provisioned {
    guard let adapterBackup = backup as? AdapterBackup, let inner = adapterBackup.backup else {
      throw KeyFailure(code: .internal)
    }
    do {
      let blobs = try CoreFfi.restore(
        backup: inner, mode: mode == .guardian ? .guardian : .wallet, pin: password,
        params: CoreFfi.KdfParams(
          memoryKib: params.memoryKib, iterations: params.iterations, parallelism: params.parallelism),
        presenceKeyA: presenceKeyA, presenceKeyB: presenceKeyB, hardware: HardwareBridge(hardware))
      return Provisioned(
        slotA: blobs.slotA, slotB: blobs.slotB, storeA: blobs.storeA, storeB: blobs.storeB,
        installSalt: blobs.installSalt, filter: blobs.filter)
    } catch { throw keyFailure(error) }
  }
}

// MARK: Objects

private final class AdapterBackup: CoreBackup {
  // Dropping the reference frees the Rust object, which zeroizes the section.
  private(set) var backup: CoreFfi.OpenedBackup?

  init(_ backup: CoreFfi.OpenedBackup) { self.backup = backup }

  func close() { backup = nil }
}

private final class AdapterSeed: CoreSeed {
  // Dropping the reference frees the Rust object, which zeroizes the entropy.
  private(set) var seed: CoreFfi.Seed?

  init(_ seed: CoreFfi.Seed) { self.seed = seed }

  func wordIndices() -> Data { seed?.wordIndices() ?? Data() }

  func close() { seed = nil }
}

private final class AdapterSession: CoreSession {
  private let session: CoreFfi.Session
  // The core's `slot` throws once the session is locked, but a session never changes slot, so it
  // is read once here while the session is certainly open.
  private let letter: SlotLetter
  // The core draws a new salt on every mint, so a replacement is minted once per attempt. Preparing, signing,
  // the re-check after a failed PIN and the staged pin must all name the same canceller.
  private let replacements = AttemptCache<CoreFfi.ReplaceGuardian>()

  private func minted(_ replace: ReplaceGuardianData, chainId: UInt64) throws -> CoreFfi.ReplaceGuardian {
    try replacements.get(replace.attempt) {
      let config = mapVaultConfig(replace.config, chainId: chainId)
      // The owner draws the canceller's salt; the guardian takes it from the owner's transaction and signs
      // nothing the core does not rebuild byte for byte.
      guard let proposed = replace.proposed else {
        return try CoreFfi.replaceGuardianRequest(
          config: config, owners: replace.owners, modules: replace.modules, newGuardian: replace.newGuardian,
          safeNonce: replace.safeNonce)
      }
      return try CoreFfi.replaceGuardianRequestMatching(
        config: config, owners: replace.owners, modules: replace.modules, newGuardian: replace.newGuardian,
        safeNonce: replace.safeNonce, proposed: mapSafeTx(proposed, chainId: chainId))
    }
  }

  init(_ session: CoreFfi.Session) throws {
    self.session = session
    letter = try session.slot() == .a ? .a : .b
  }

  func slot() -> SlotLetter { letter }

  func address(_ index: UInt32) throws -> String {
    do { return try session.address(index: index) } catch { throw keyFailure(error) }
  }

  func installMode() throws -> InstallMode {
    do { return try session.slotMode() == .guardian ? .guardian : .wallet } catch { throw keyFailure(error) }
  }

  func updateFilter(installSalt: Data, filter: Data, previousInserts: Data, own: [FilterEntry]) throws
    -> FilterUpdate
  {
    do {
      let updated = try session.updateFilter(
        installSalt: installSalt, filter: filter, previousInserts: previousInserts,
        own: own.map { CoreFfi.FilterEntry(chainId: $0.chainId, address: $0.address) })
      return FilterUpdate(filter: updated.filter, inserts: updated.inserts)
    } catch { throw keyFailure(error) }
  }

  func decoyAddress(_ index: UInt32) throws -> String {
    do { return try session.decoyAddress(accountIndex: index) } catch { throw keyFailure(error) }
  }

  func beginPairing(role: PairedRole, account: UInt32, label: String, settings: PairingSettings?) throws
    -> CorePairing
  {
    do {
      switch role {
      case .main:
        guard let settings else { throw PairFailure(code: .badParams) }
        return AdapterExchange(
          try CoreFfi.Pairing.beginMain(
            session: session, account: account, label: label,
            params: CoreFfi.PairParams(
              chainId: settings.chainId, cooldownSecs: settings.cooldownSecs,
              expirationSecs: settings.expirationSecs)),
          session: session, account: account)
      case .guardian:
        return AdapterExchange(
          try CoreFfi.Pairing.beginGuardian(session: session, label: label), session: session, account: 0)
      }
    } catch { throw pairFailure(error) }
  }

  func readPlan(peer: PairedPeer, _ parts: [String]) throws -> PlannedVault {
    do {
      let frame = try CoreFfi.frameDecode(parts: parts, now: UInt64(Date().timeIntervalSince1970))
      if case .vaultMove = frame {
        let moved = try CoreFfi.pairVerifyMove(record: ffiRecord(peer), frame: frame)
        return PlannedVault(
          chainId: moved.chainId, owner: moved.owner, guardian: moved.guardian, cooldownSecs: peer.cooldownSecs,
          expirationSecs: peer.expirationSecs, safe: moved.safe, delay: moved.delay, canceller: moved.canceller)
      }
      return try plannedVault(try CoreFfi.pairVerifyPlan(record: ffiRecord(peer), frame: frame))
    } catch { throw pairFailure(error) }
  }

  func signMove(peer: PairedPeer, pin: VaultPin) throws -> [String] {
    do {
      let frame = try CoreFfi.pairSignMove(
        session: session, account: peer.account, record: ffiRecord(peer), safe: pin.safe, delay: pin.delay,
        canceller: pin.canceller)
      return try CoreFfi.frameEncode(frame: frame)
    } catch { throw pairFailure(error) }
  }

  func signPlan(peer: PairedPeer, salt: Data) throws -> [String] {
    do {
      let frame = try CoreFfi.pairSignPlan(
        session: session, account: peer.account, record: ffiRecord(peer), salt: salt)
      return try CoreFfi.frameEncode(frame: frame)
    } catch { throw pairFailure(error) }
  }

  func signRelease(peer: PairedPeer, chainId: UInt64, tx: SafeTxData, ownerSignature: Data) throws -> [String] {
    do {
      let frame = try CoreFfi.pairSignReleaseRequest(
        session: session, account: peer.account, record: ffiRecord(peer),
        tx: mapSafeTx(tx, chainId: chainId), ownerSignature: ownerSignature)
      return try CoreFfi.frameEncode(frame: frame)
    } catch { throw pairFailure(error) }
  }

  func readRelease(peer: PairedPeer, _ parts: [String], vaults: [VaultPin]) throws -> ReleasedRequest {
    do {
      let frame = try CoreFfi.frameDecode(parts: parts, now: UInt64(Date().timeIntervalSince1970))
      let refs = vaults.map {
        CoreFfi.VaultRef(
          chainId: $0.chainId, safe: $0.safe, delay: $0.delay, canceller: $0.canceller, guardian: $0.guardian,
          owner: $0.owner)
      }
      let seen = try CoreFfi.pairVerifyReleaseRequest(record: ffiRecord(peer), frame: frame, vaults: refs)
      return ReleasedRequest(
        chainId: seen.tx.chainId,
        tx: SafeTxData(
          safe: seen.tx.safe, to: seen.tx.to, value: seen.tx.value, data: seen.tx.data,
          operation: seen.tx.operation == .call ? .call : .delegateCall, nonce: seen.tx.nonce),
        hash: seen.safeTxHash)
    } catch { throw pairFailure(error) }
  }

  func answerRelease(peer: PairedPeer, chainId: UInt64, tx: SafeTxData, signature: Data) throws -> [String] {
    do {
      let frame = try CoreFfi.pairReleaseReply(
        record: ffiRecord(peer), tx: mapSafeTx(tx, chainId: chainId), signature: signature)
      return try CoreFfi.frameEncode(frame: frame)
    } catch { throw pairFailure(error) }
  }

  func readAnswer(peer: PairedPeer, chainId: UInt64, tx: SafeTxData, _ parts: [String]) throws -> Data {
    do {
      // A signature carries no expiry, so the clock does not matter here.
      let frame = try CoreFfi.frameDecode(parts: parts, now: UInt64(Date().timeIntervalSince1970))
      return try CoreFfi.pairVerifyReleaseReply(
        record: ffiRecord(peer), tx: mapSafeTx(tx, chainId: chainId), frame: frame
      ).signature
    } catch { throw pairFailure(error) }
  }

  /// What the core needs of a stored pairing to check or sign a plan: the key and transcript native code kept.
  private func ffiRecord(_ peer: PairedPeer) -> CoreFfi.PairedRecord {
    CoreFfi.PairedRecord(
      role: peer.role == .main ? .main : .guardian, own: peer.own, peer: peer.peer,
      peerPubkey: peer.peerPubkeyBytes, peerLabel: peer.peerLabel,
      params: CoreFfi.PairParams(
        chainId: peer.chainId, cooldownSecs: peer.cooldownSecs, expirationSecs: peer.expirationSecs),
      createdAt: peer.createdAt, transcript: peer.transcriptBytes)
  }

  func vaultHolds(chainId: UInt64, config: VaultConfigData, snapshot: [Data]) -> Bool {
    do {
      try CoreFfi.vaultVerify(config: mapVaultConfig(config, chainId: chainId), snapshot: CoreFfi.VaultSnapshot(results: snapshot))
      return true
    } catch { return false }
  }

  func planVault(chainId: UInt64, owner: String, guardian: String, cooldownSecs: UInt32, salt: Data) throws
    -> PlannedVault
  {
    do {
      return try plannedVault(
        CoreFfi.VaultParams(
          chainId: chainId, owner: owner, guardian: guardian, cooldownSecs: cooldownSecs, salt: salt))
    } catch { throw SignFailure(code: .refused) }
  }

  func replacement(chainId: UInt64, _ replace: ReplaceGuardianData) throws -> GuardianReplacement {
    do {
      let built = try minted(replace, chainId: chainId)
      let config = built.config
      return GuardianReplacement(
        tx: SafeTxData(
          safe: built.tx.safe, to: built.tx.to, value: built.tx.value, data: built.tx.data,
          operation: built.tx.operation == .call ? .call : .delegateCall, nonce: built.tx.nonce),
        after: VaultConfigData(
          safe: config.safe, delay: config.delay, canceller: config.canceller, owner: config.owner,
          guardian: config.guardian, cooldownSecs: config.cooldownSecs, expirationSecs: config.expirationSecs))
    } catch { throw SignFailure(code: .refused) }
  }

  func prepare(_ input: SignInput) throws -> Prepared {
    do {
      let prepared = try session.prepare(
        request: try mapRequest(input, replacement: minted), verdicts: mapVerdicts(input), context: try mapContext(input.context, vaults: input.vaults))
      return mapPrepared(prepared, context: input.context)
    } catch { throw signFailure(error) }
  }

  func sign(
    _ input: SignInput, confirmDigest: Data, confirmation: Confirmation, hardware: HardwareDevice
  ) throws -> Data {
    let mapped: CoreFfi.Confirmation
    switch confirmation {
    case let .presence(signature): mapped = .presence(signature: signature)
    case let .password(password): mapped = .pin(pin: password)
    }
    do {
      return try session.sign(
        request: try mapRequest(input, replacement: minted), verdicts: mapVerdicts(input), context: try mapContext(input.context, vaults: input.vaults),
        confirmed: confirmDigest, confirmation: mapped, hardware: HardwareBridge(hardware))
    } catch { throw signFailure(error) }
  }

  func storeOpen(_ sealed: Data) throws -> Data {
    do { return try session.storeOpen(sealed: sealed) } catch { throw keyFailure(error) }
  }

  func storeSeal(_ document: Data) throws -> Data {
    do { return try session.storeSeal(document: document) } catch { throw keyFailure(error) }
  }

  func changePassword(newPassword: Data, otherSlot: Data, hardware: HardwareDevice) throws -> Data {
    do {
      return try session.changePin(newPin: newPassword, otherSlot: otherSlot, hardware: HardwareBridge(hardware))
    } catch { throw keyFailure(error) }
  }

  func biometricKey() throws -> Data {
    do { return try session.biometricKey() } catch { throw keyFailure(error) }
  }

  func presenceKey() throws -> Data? {
    do { return try session.presenceKey() } catch { throw keyFailure(error) }
  }

  func replacePresenceKey(password: Data, presenceKey: Data?, hardware: HardwareDevice) throws -> Data {
    do {
      return try session.replacePresenceKey(pin: password, presenceKey: presenceKey, hardware: HardwareBridge(hardware))
    } catch { throw keyFailure(error) }
  }

  func revealSeed(password: Data, hardware: HardwareDevice) throws -> Data {
    do { return try session.revealSeed(pin: password, hardware: HardwareBridge(hardware)) } catch { throw keyFailure(error) }
  }

  func backupSeal(
    passphrase: Data, params: KdfParams, file: Data?, store: Data, hardware: HardwareDevice
  ) throws -> BackupWritten {
    do {
      let written = try session.backupSeal(
        passphrase: passphrase,
        params: CoreFfi.KdfParams(
          memoryKib: params.memoryKib, iterations: params.iterations, parallelism: params.parallelism),
        file: file, store: store, hardware: HardwareBridge(hardware))
      return BackupWritten(file: written.file, slotBlob: written.slotBlob)
    } catch { throw keyFailure(error) }
  }

  // The bindings still seal from slot A only, so a request from slot B is refused by the core.
  func sealOther(newPassword: Data, presenceKey: Data?, hardware: HardwareDevice) throws -> SealedPersona {
    do {
      let sealed = try session.sealDecoy(
        duressPin: newPassword, presenceKeyB: presenceKey, hardware: HardwareBridge(hardware))
      return SealedPersona(slot: sealed.slot, store: sealed.store)
    } catch { throw keyFailure(error) }
  }

  func clearOther(hardware: HardwareDevice) throws -> SealedPersona { throw KeyFailure(code: .notAvailable) }

  func lock() { session.lock() }
}

/// The core calls back into this during key derivation, possibly from a background thread.
private final class HardwareBridge: CoreFfi.HardwareBinding, @unchecked Sendable {
  private let device: HardwareDevice

  init(_ device: HardwareDevice) { self.device = device }

  func kind() -> CoreFfi.HardwareKind { .ecdh }

  func derive(slot: CoreFfi.SlotId, input: Data) throws -> Data {
    do {
      return try device.derive(slot: slot == .a ? .a : .b, input: input)
    } catch let failure as HardwareFailure {
      switch failure.code {
      case .unavailable: throw CoreFfi.HardwareError.Unavailable
      case .invalidated: throw CoreFfi.HardwareError.Invalidated
      case .failed: throw CoreFfi.HardwareError.Failed
      }
    } catch {
      // The core only understands its own error type, so anything else is a plain failure.
      throw CoreFfi.HardwareError.Failed
    }
  }
}

// MARK: Pairing

private func plannedVault(_ params: CoreFfi.VaultParams) throws -> PlannedVault {
  do {
    let config = try CoreFfi.vaultPlan(params: params).config
    return PlannedVault(
      chainId: config.chainId, owner: config.owner, guardian: config.guardian,
      cooldownSecs: config.cooldownSecs, expirationSecs: config.expirationSecs, safe: config.safe,
      delay: config.delay, canceller: config.canceller)
  } catch { throw PairFailure(code: .badParams) }
}

/// The core's exchange object and the session whose key signs its statements, behind plain types.
private final class AdapterExchange: CorePairing {
  private var pairing: CoreFfi.Pairing?
  private let session: CoreFfi.Session
  private let account: UInt32

  init(_ pairing: CoreFfi.Pairing, session: CoreFfi.Session, account: UInt32) {
    self.pairing = pairing
    self.session = session
    self.account = account
  }

  private func open() throws -> CoreFfi.Pairing {
    guard let pairing else { throw PairFailure(code: .notAvailable) }
    return pairing
  }

  func frames() throws -> [String] {
    do { return try CoreFfi.frameEncode(frame: try open().frame(session: session)) } catch { throw pairFailure(error) }
  }

  func accept(_ parts: [String]) throws {
    do {
      let frame = try CoreFfi.frameDecode(parts: parts, now: UInt64(Date().timeIntervalSince1970))
      try open().accept(frame: frame)
    } catch { throw pairFailure(error) }
  }

  func code() throws -> String {
    do { return try open().code() } catch { throw pairFailure(error) }
  }

  func confirm(_ matches: Bool) throws -> PairedPeer? {
    do {
      guard let record = try open().confirm(matches: matches) else { return nil }
      return PairedPeer(
        role: record.role == .main ? .main : .guardian, own: record.own, peer: record.peer,
        peerLabel: record.peerLabel, chainId: record.params.chainId,
        cooldownSecs: record.params.cooldownSecs, expirationSecs: record.params.expirationSecs,
        createdAt: record.createdAt, account: account,
        peerPubkey: record.peerPubkey.map { String(format: "%02x", $0) }.joined(),
        transcript: record.transcript.map { String(format: "%02x", $0) }.joined())
    } catch { throw pairFailure(error) }
  }

  func close() { pairing = nil }
}

private func pairFailure(_ error: Error) -> PairFailure {
  if let failure = error as? PairFailure { return failure }
  let code: PairFailureCode
  if let mapped = error as? CoreFfi.PairError {
    switch mapped {
    case .NotAvailable: code = .notAvailable
    case .WrongOrder: code = .wrongOrder
    case .Expired: code = .expired
    case .Failed: code = .failed
    case .BadLabel: code = .badLabel
    case .BadParams: code = .badParams
    case .SameKey: code = .sameKey
    case .BadFrame: code = .badFrame
    case .CommitMismatch: code = .commitMismatch
    case .BadSignature: code = .badSignature
    case .Randomness: code = .randomness
    case .Locked: code = .locked
    case .Internal: code = .internal
    }
  } else if let mapped = error as? CoreFfi.FrameError {
    switch mapped {
    case .BadPart: code = .badPart
    case .TooLarge: code = .tooLarge
    case .Incomplete: code = .incomplete
    case .Inconsistent: code = .inconsistent
    case .UnknownVersion: code = .unknownVersion
    case .UnknownKind: code = .unknownKind
    case .Malformed: code = .malformed
    case .TrailingData: code = .trailingData
    case .Expired: code = .expired
    case .Internal: code = .internal
    }
  } else {
    code = .internal
  }
  return PairFailure(code: code)
}

// MARK: Errors

/// Each generated error enum is switched exhaustively, so a variant the core adds or renames stops
/// this file compiling instead of silently becoming an internal failure.
private func keyFailure(_ error: Error) -> KeyFailure {
  guard let mapped = error as? CoreFfi.KeyError else { return KeyFailure(code: .internal) }
  let code: KeyFailureCode
  switch mapped {
  case .InvalidEntropy: code = .invalidEntropy
  case .InvalidPin: code = .invalidPassword
  case .WrongPin: code = .wrongPassword
  case .PinsEqual: code = .passwordsEqual
  case .IndexOutOfRange: code = .indexOutOfRange
  case .InvalidWordCount: code = .invalidWordCount
  case .InvalidChecksum: code = .invalidChecksum
  case .InvalidKey: code = .invalidKey
  case .DuplicateKey: code = .duplicateKey
  case .ImportSlotsFull: code = .importSlotsFull
  case .InvalidPresenceKey: code = .invalidPresenceKey
  case .WeakPassphrase: code = .weakPassphrase
  case .PassphraseInUse: code = .passphraseInUse
  case .BackupTooLarge: code = .backupTooLarge
  case .InsufficientMemory: code = .insufficientMemory
  case .Hardware: code = .hardware
  case .Locked: code = .locked
  case .NotAvailable: code = .notAvailable
  case .Internal: code = .internal
  }
  return KeyFailure(code: code)
}

private func backupFailure(_ error: Error) -> BackupFailure {
  guard let mapped = error as? CoreFfi.BackupError else { return BackupFailure(code: .internal) }
  switch mapped {
  case .Unreadable: return BackupFailure(code: .unreadable)
  case .InsufficientMemory: return BackupFailure(code: .insufficientMemory)
  case .Internal: return BackupFailure(code: .internal)
  }
}

private func unlockFailure(_ error: Error) -> UnlockFailure {
  guard let mapped = error as? CoreFfi.UnlockError else { return UnlockFailure(code: .internal) }
  switch mapped {
  case .WrongPin: return UnlockFailure(code: .wrongPassword)
  case .Corrupted: return UnlockFailure(code: .corrupted)
  case .UnsupportedVersion: return UnlockFailure(code: .unsupportedVersion)
  case .Hardware: return UnlockFailure(code: .hardware)
  case .Internal: return UnlockFailure(code: .internal)
  }
}

private func signFailure(_ error: Error) -> SignFailure {
  if let mapped = error as? CoreFfi.SignError {
    switch mapped {
    case let .Refused(reasons): return SignFailure(code: .refused, reasons: reasons.map(wireName))
    case let .Blocked(reasons): return SignFailure(code: .blocked, reasons: reasons.map(wireName))
    case .ConfirmationInvalid: return SignFailure(code: .confirmationInvalid)
    case .Locked: return SignFailure(code: .locked)
    case .Internal: return SignFailure(code: .internal)
    }
  }
  if let failure = error as? SignFailure { return failure }
  return SignFailure(code: .internal)
}

/// Reason codes carry no data, so their description is the bare case name.
private func caseName(_ value: Any) -> String { String(describing: value) }

private func wireName(_ reason: CoreFfi.ReasonCode) -> String { ReasonCode.wireName(caseName(reason)) }

// MARK: Requests

private func mapSigner(_ signer: SignerRef) -> CoreFfi.Signer {
  switch signer {
  case let .derived(index): return .derived(index: index)
  case let .imported(slot): return .imported(slot: slot)
  }
}

private func mapRequest(
  _ input: SignInput, replacement: (ReplaceGuardianData, UInt64) throws -> CoreFfi.ReplaceGuardian
) throws -> CoreFfi.SignRequest {
  let signer = mapSigner(input.signer)
  switch input.kind {
  case .transaction: return .transaction(signer: signer, chainId: input.chainId, tx: input.payload)
  case .personalMessage: return .personalMessage(signer: signer, chainId: input.chainId, message: input.payload)
  case .typedData: return .typedData(signer: signer, chainId: input.chainId, json: input.payload)
  case .safeTx:
    guard case let .safe(tx)? = input.vault else { throw SignFailure(code: .refused) }
    return .safeTx(signer: signer, tx: mapSafeTx(tx, chainId: input.chainId), ticket: nil)
  case .vaultCreate:
    guard case let .create(create)? = input.vault else { throw SignFailure(code: .refused) }
    return .vaultCreate(
      signer: signer,
      params: CoreFfi.VaultParams(
        chainId: input.chainId, owner: create.owner, guardian: create.guardian, cooldownSecs: create.cooldownSecs,
        salt: create.salt),
      nonce: create.nonce, maxFeePerGas: create.maxFeePerGas, maxPriorityFeePerGas: create.maxPriorityFeePerGas)
  case .replaceGuardian:
    // Only the core can mint the ticket, and it does so from fresh reads of the vault's owners and modules.
    guard case let .replaceGuardian(replace)? = input.vault else { throw SignFailure(code: .refused) }
    let built = try replacement(replace, input.chainId)
    return .safeTx(signer: signer, tx: built.tx, ticket: built.ticket)
  }
}

private func mapSafeTx(_ tx: SafeTxData, chainId: UInt64) -> CoreFfi.SafeTx {
  CoreFfi.SafeTx(
    chainId: chainId, safe: tx.safe, to: tx.to, value: tx.value, data: tx.data,
    operation: tx.operation == .call ? .call : .delegateCall, nonce: tx.nonce)
}

private func mapVaultConfig(_ config: VaultConfigData, chainId: UInt64) -> CoreFfi.VaultConfig {
  CoreFfi.VaultConfig(
    chainId: chainId, safe: config.safe, delay: config.delay, canceller: config.canceller, owner: config.owner,
    guardian: config.guardian, cooldownSecs: config.cooldownSecs, expirationSecs: config.expirationSecs)
}

private func mapVerdicts(_ input: SignInput) -> [CoreFfi.Verdict] {
  input.verdicts.map {
    CoreFfi.Verdict(envelope: $0.envelope, requestHash: $0.requestHash, minBlock: $0.minBlock)
  }
}

// Only these codes can come from the app; SignInputParser has already checked the names.
private let clientReasons: [String: CoreFfi.ReasonCode] = [
  "address_lookalike": .addressLookalike, "clipboard_mismatch": .clipboardMismatch,
  "control_characters": .controlCharacters, "url_in_text": .urlInText, "idn_domain": .idnDomain,
  "token_symbol_mismatch": .tokenSymbolMismatch, "recipient_name_changed": .recipientNameChanged,
  "recipient_is_contract": .recipientIsContract, "recipient_delegated": .recipientDelegated,
  "sources_disagree": .sourcesDisagree, "replaces_pending": .replacesPending,
  "dapp_domain_unconfirmed": .dappDomainUnconfirmed, "intent_changed": .intentChanged,
  "implementation_changed": .implementationChanged, "spender_is_eoa": .spenderIsEoa,
]

private func mapContext(_ context: ContextData, vaults: [VaultPin]) throws -> CoreFfi.SignContext {
  let requester: CoreFfi.Requester
  switch context.requester {
  case .wallet: requester = .wallet
  case let .dapp(domain): requester = .dapp(domain: domain)
  }
  let cautions = try context.clientCautions.map { name -> CoreFfi.ReasonCode in
    guard let code = clientReasons[name] else { throw SignFailure(code: .internal) }
    return code
  }
  return CoreFfi.SignContext(
    requester: requester, clientCautions: cautions,
    assets: context.assets.map {
      CoreFfi.AssetInfo(token: $0.token, symbol: $0.symbol, decimals: $0.decimals, listed: $0.listed)
    },
    head: context.head.map { CoreFfi.ChainHead(baseFeePerGas: $0.baseFeePerGas, gasLimit: $0.gasLimit, timestamp: $0.timestamp) },
    l1FeeEstimate: context.l1FeeEstimate, intent: context.intent.map(ffiIntent),
    vaults: vaults.map { CoreFfi.VaultRef(
          chainId: $0.chainId, safe: $0.safe, delay: $0.delay, canceller: $0.canceller, guardian: $0.guardian,
          owner: $0.owner) },
    permit2Reads: context.permit2Reads.map { CoreFfi.Permit2Read(token: $0.token, spender: $0.spender, result: $0.result) })
}

// MARK: Intent

private func ffiAsset(_ asset: IntentAsset) -> CoreFfi.Asset {
  switch asset {
  case .native: return .native
  case let .erc20(token): return .erc20(token: token)
  case let .nft(standard, token, tokenId):
    return standard == .erc721 ? .erc721(token: token, tokenId: tokenId) : .erc1155(token: token, tokenId: tokenId)
  }
}

private func ffiIntent(_ intent: IntentData) -> CoreFfi.Intent {
  switch intent {
  case let .send(asset, recipient, amount): return .send(asset: ffiAsset(asset), recipient: recipient, amount: amount)
  case let .swap(sell, sellAmount, buy, buyMin):
    return .swap(sell: ffiAsset(sell), sellAmount: sellAmount, buy: ffiAsset(buy), buyMin: buyMin)
  case let .approve(asset, amount): return .approve(asset: ffiAsset(asset), amount: amount)
  case .signIn: return .signIn
  case .notSure: return .notSure
  }
}

/// The echoed answer, read back into the shape the sheet describes. The core already validated it.
private func intentData(_ intent: CoreFfi.Intent) -> IntentData {
  switch intent {
  case let .send(asset, recipient, amount): return .send(asset: viewAsset(asset), recipient: recipient, amount: amount)
  case let .swap(sell, sellAmount, buy, buyMin):
    return .swap(sell: viewAsset(sell), sellAmount: sellAmount, buy: viewAsset(buy), buyMin: buyMin)
  case let .approve(asset, amount): return .approve(asset: viewAsset(asset), amount: amount)
  case .signIn: return .signIn
  case .notSure: return .notSure
  }
}

private func viewAsset(_ asset: CoreFfi.Asset) -> IntentAsset {
  switch asset {
  case .native: return .native
  case let .erc20(token): return .erc20(token: token)
  case let .erc721(token, tokenId): return .nft(standard: .erc721, token: token, tokenId: tokenId)
  case let .erc1155(token, tokenId): return .nft(standard: .erc1155, token: token, tokenId: tokenId)
  }
}

private func assetLabel(_ asset: CoreFfi.Asset) -> String {
  switch asset {
  case .native: return "Native currency"
  case let .erc20(token): return token
  case let .erc721(token, tokenId): return "NFT #\(tokenId) of \(token)"
  case let .erc1155(token, tokenId): return "Token #\(tokenId) of \(token)"
  }
}

// MARK: Typed data

private func mapField(_ field: CoreFfi.TypedField) -> SheetField { SheetField(path: field.path, value: field.value) }

private func mapOrderItem(_ item: CoreFfi.OrderItem) -> OrderItemView {
  OrderItemView(
    asset: assetLabel(item.asset), amount: item.amount.map(mapAmount), anyOfCollection: item.anyOfCollection,
    recipient: item.recipient)
}

private func mapTypedKind(_ kind: CoreFfi.TypedDataKind) -> TypedKind {
  switch kind {
  case .eip2612Permit: return .eip2612Permit
  case .permit2Single: return .permit2Single
  case .permit2Batch: return .permit2Batch
  case .permit2TransferFrom: return .permit2TransferFrom
  case .permit2BatchTransferFrom: return .permit2BatchTransferFrom
  case .seaportOrder: return .seaportOrder
  case .contractAccountMessage: return .contractAccountMessage
  }
}

private func mapTypedData(_ typed: CoreFfi.TypedDataSummary) -> TypedDataView {
  TypedDataView(
    kind: mapTypedKind(typed.kind), primaryType: typed.primaryType,
    domain: DomainView(
      name: typed.domain.name, version: typed.domain.version, chainId: typed.domain.chainId,
      verifyingContract: typed.domain.verifyingContract, label: typed.domain.verifyingContractLabel),
    grants: typed.grants.map {
      GrantView(
        token: $0.token, spender: $0.spender, amount: mapAmount($0.amount), unlimited: $0.unlimited,
        expiresAt: $0.expiresAt, singleUse: $0.singleUse)
    },
    order: typed.order.map {
      OrderView(
        gives: $0.gives.map(mapOrderItem), gets: $0.gets.map(mapOrderItem), othersGet: $0.othersGet.map(mapOrderItem),
        expiresAt: $0.expiresAt, zone: $0.zone)
    },
    fields: typed.fields.map(mapField))
}

// MARK: Summary

private func mapVaultKind(_ kind: CoreFfi.VaultActionKind) -> VaultKind {
  switch kind {
  case .create: return .create
  case .replaceGuardian: return .replaceGuardian
  case .transfer: return .transfer
  case .queue: return .queue
  case .other: return .other
  }
}

private func mapAmount(_ amount: CoreFfi.Amount) -> SheetAmount {
  if let display = amount.display {
    return SheetAmount(text: display, readable: true, verified: amount.metadataVerified)
  }
  // No readable metadata: base units are shown with their asset, labelled as unreadable by the sheet.
  return SheetAmount(text: Units.unreadable(raw: amount.raw, asset: viewAsset(amount.asset)), readable: false)
}

private func mapPrepared(_ prepared: CoreFfi.Prepared, context: ContextData) -> Prepared {
  let summary = prepared.summary
  let outcome: OutcomeKind
  var outcomeReasons: [CoreFfi.ReasonCode] = []
  switch prepared.outcome {
  case .allowed: outcome = .safe
  case let .caution(reasons):
    outcome = .caution
    outcomeReasons = reasons
  case let .blocked(reasons):
    outcome = .blocked
    outcomeReasons = reasons
  case let .guarded(reasons):
    outcome = .guarded
    outcomeReasons = reasons
  }

  var lines = summary.lines.map { line -> SheetLine in
    let severity: LineSeverity
    switch line.severity {
    case .info: severity = .info
    case .caution: severity = .caution
    case .red: severity = .red
    }
    return SheetLine(severity: severity, code: line.reason.map(wireName), text: line.text)
  }
  // Policy reasons (a contract call, a missing verdict) are not decoder findings, so they are
  // added here and the sheet draws their text from its own copy table.
  let present = Set(lines.compactMap(\.code))
  for reason in outcomeReasons where !present.contains(wireName(reason)) {
    let text = outcome == .guarded ? Copy.guardedReason(wireName(reason)) : ""
    lines.append(SheetLine(severity: outcome == .blocked ? .red : .caution, code: wireName(reason), text: text))
  }

  let simulation: SimulationView
  var expires: UInt64?
  if let sim = summary.simulation {
    expires = sim.expiresAt
    switch sim.status {
    case .success:
      simulation = .success(
        deltas: sim.deltas.map(mapAmount),
        approvals: sim.approvals.map {
          SheetApproval(
            spender: $0.spender, token: $0.token, amount: $0.amount.map(mapAmount),
            unlimited: $0.unlimited, granted: $0.granted)
        })
    case let .reverted(reason): simulation = .reverted(reason: reason)
    case .failed: simulation = .failed
    }
  } else {
    simulation = .none
  }

  let kind: RequestKind
  switch summary.kind {
  case .transaction: kind = .transaction
  case .personalMessage: kind = .personalMessage
  case .typedData: kind = .typedData
  }
  let requester: String?
  switch summary.requester {
  case .wallet: requester = nil
  case let .dapp(domain): requester = domain
  }

  let transaction = summary.transaction.map { tx in
    TransactionView(
      to: tx.to, value: mapAmount(tx.value),
      transfer: tx.transfer.map { SheetTransfer(recipient: $0.recipient, amount: mapAmount($0.amount)) },
      nonce: tx.nonce, gasLimit: tx.gasLimit, feeCap: mapAmount(tx.feeCap),
      l1FeeEstimate: tx.l1FeeEstimate.map(mapAmount),
      dataHex: tx.data.map { String(format: "%02x", $0) }.joined())
  }

  var model = SheetModel(
    kind: kind, requester: requester, from: summary.from, chainId: summary.chainId,
    chainName: summary.chainName, lines: lines, reasons: outcomeReasons.map(wireName),
    simulation: simulation, transaction: transaction, message: summary.message,
    verdictExpiresAt: expires)
  model.codes = outcomeReasons.map(wireName)
  model.vault = summary.vault.map { VaultView(safe: $0.safe, kind: mapVaultKind($0.kind)) }
  model.typedData = summary.typedData.map(mapTypedData)
  model.delegations = summary.delegations.map {
    DelegationView(delegate: $0.delegate, chainId: $0.chainId, nonce: $0.nonce, clears: $0.clears)
  }
  model.calls = summary.calls.map {
    CallView(
      depth: Int($0.depth), to: $0.to, selector: $0.selector.map { String(format: "%02x", $0) }.joined(),
      name: $0.name, args: $0.args.map(mapField))
  }
  // The phrase is built from the core's echo, so what the user reads is what the core compared.
  model.intent = summary.intent.map {
    IntentText.describe(intentData($0), assets: context.assets, nativeSymbol: SheetFacts.nativeSymbol(model))
  }
  model.intentResult = summary.intentStatus.map { (result) -> IntentComparison in
    switch result {
    case .matched: return .matched
    case .mismatch: return .mismatch
    case .unsure: return .unsure
    case .notCompared: return .notCompared
    }
  }
  return Prepared(
    sheet: model, outcome: outcome, digest: prepared.digest, confirmDigest: prepared.confirmDigest)
}
