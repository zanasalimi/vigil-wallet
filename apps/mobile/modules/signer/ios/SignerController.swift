import Foundation
import LocalAuthentication
import SwiftUI

/// Thrown to JavaScript when a call cannot be served. Nothing here carries a secret.
enum SignerError: Error, Equatable {
  case keysUnavailable
  case locked
  case notProvisioned
  case unknownSeed
  case invalid
}

/// Everything the native signer does that is more than a rule: it owns the unlocked session,
/// the pending seeds, the storage and the screens, and it is the only place where a PIN is
/// turned into bytes for the core. JavaScript sees outcomes and opaque handles only.
@MainActor
final class SignerController {
  private let core: KeyCore?
  private let crypto: EnclaveCrypto
  private let storage: VaultStorage
  private let hardware: EnclaveHardware
  private let attempts: AttemptCounter
  private let presenter = Presenter()
  private lazy var documents = Documents(presenter: presenter)

  private var session: CoreSession? { didSet { unlocked.set(session != nil) } }
  private let unlocked: UnlockFlag
  private var seeds: [String: CoreSeed] = [:]
  private var biometricInvalidated = false

  init(
    core: KeyCore?, crypto: EnclaveCrypto, storage: VaultStorage, attempts: AttemptCounter,
    unlocked: UnlockFlag
  ) {
    self.unlocked = unlocked
    self.core = core
    self.crypto = crypto
    self.storage = storage
    self.hardware = EnclaveHardware(crypto: crypto)
    self.attempts = attempts
    // A run that never reached the marker, or a reinstall that left Enclave keys behind,
    // leaves nothing recoverable: remove it before anything else looks at it.
    if !storage.isProvisioned { storage.eraseEverything() }
  }

  private func requireCore() throws -> KeyCore {
    guard let core else { throw SignerError.keysUnavailable }
    return core
  }

  private func requireSession() throws -> CoreSession {
    guard let session else { throw SignerError.locked }
    return session
  }

  // MARK: Seeds

  func generateSeed(wordCount: Int) throws -> String {
    guard let count = WordCount(rawValue: wordCount) else { throw SignerError.invalid }
    let seed = try requireCore().generateSeed(count)
    let handle = UUID().uuidString
    seeds[handle] = seed
    return handle
  }

  private func seed(_ handle: String) throws -> CoreSeed {
    guard let seed = seeds[handle] else { throw SignerError.unknownSeed }
    return seed
  }

  private func lookup() throws -> WordLookup { WordLookup(words: try requireCore().bip39Words()) }

  private func indices(of seed: CoreSeed) throws -> [Int] {
    var packed = seed.wordIndices()
    defer { wipe(&packed) }
    return try SeedWords.unpack(packed)
  }

  func revealSeed(handle: String) async throws -> String {
    let words = try lookup()
    var phrase = try indices(of: try seed(handle))
    defer { phrase = Array(repeating: 0, count: phrase.count) }
    let shown = phrase
    let outcome = await presenter.run(cancelValue: SeedRevealOutcome.dismissed) { finish in
      SeedRevealView(
        indices: shown, lookup: words, doneTitle: Copy.wroteDown, offerCheck: false,
        expiresAfter: nil, finish: finish)
    }
    return outcome == .dismissed ? "dismissed" : "done"
  }

  func checkSeed(handle: String) async throws -> String {
    let words = try lookup()
    var phrase = try indices(of: try seed(handle))
    defer { phrase = Array(repeating: 0, count: phrase.count) }
    let shown = phrase
    let outcome = await presenter.run(cancelValue: SeedCheckOutcome.dismissed) { finish in
      WordCheckView(phrase: shown, lookup: words, finish: finish)
    }
    switch outcome {
    case .passed: return "passed"
    case .failed: return "failed"
    case .dismissed: return "dismissed"
    }
  }

  func pickSeed() async throws -> [String: Any] {
    let core = try requireCore()
    let words = try lookup()
    var imported: CoreSeed?
    let accepted = await presenter.run(cancelValue: false) { finish in
      WordPickerView(
        model: WordPickerModel(
          lookup: words,
          importPhrase: { phrase in
            guard var packed = try? SeedWords.pack(phrase) else { return .badChecksum }
            defer { wipe(&packed) }
            do {
              imported = try core.seedFromWordIndices(packed)
              return .accepted
            } catch {
              return .badChecksum
            }
          },
          finish: finish))
    }
    guard accepted, let seed = imported else {
      imported?.close()
      return ["status": "cancelled"]
    }
    let handle = UUID().uuidString
    seeds[handle] = seed
    return ["status": "imported", "handle": handle]
  }

  func discardSeed(handle: String) {
    seeds.removeValue(forKey: handle)?.close()
  }

  // MARK: PIN screens

  private func pinTexts(create: Bool) -> (PinPadConfig.Texts, PinPadConfig.Texts) {
    create
      ? (.init(title: Copy.createPinTitle, subtitle: Copy.createPinSubtitle),
        .init(title: Copy.createPasscodeTitle, subtitle: Copy.createPasscodeSubtitle))
      : (.init(title: Copy.lockTitle, subtitle: Copy.lockPinSubtitle),
        .init(title: Copy.lockTitle, subtitle: Copy.lockPasscodeSubtitle))
  }

  /// One pad. `submit` receives the entered bytes and decides; the pad wipes its own copy.
  private func runPad(
    _ config: PinPadConfig, submit: @escaping ([UInt8]) async -> PinSubmitResult
  ) async -> PinPadOutcome {
    await presenter.run(cancelValue: PinPadOutcome.cancelled) { finish in
      PinPadView(
        model: PinPadModel(
          config: config, gate: config.gate { [attempts = self.attempts] in attempts.gate() }, submit: submit,
          finish: finish))
    }
  }

  /// Create then confirm. The two entries must match and the PIN must pass the rules; a
  /// mismatch wipes both and starts again. Returns nil when the person backs out.
  private func collectNewPin(initialNotice: String? = nil) async -> [UInt8]? {
    var notice = initialNotice
    while true {
      var first: [UInt8]?
      var kindUsed = PinKind.digits
      let (digits, passcode) = pinTexts(create: true)
      var createConfig = PinPadConfig(digits: digits, passcode: passcode)
      createConfig.allowKindToggle = true
      createConfig.cancellable = true
      createConfig.initialMessage = notice
      createConfig.countsAttempts = false
      let created = await runPad(createConfig) { entered in
        // The pad does not know which kind it is on; the length tells.
        let kind: PinKind = entered.count == PinRules.digitCount && entered.allSatisfy { $0 >= 48 && $0 <= 57 }
          ? .digits : .passcode
        switch PinRules.check(kind, entered) {
        case .valid:
          first = entered
          kindUsed = kind
          return .accepted
        case .weak, .badCharacters: return .rejected(message: kind == .digits ? Copy.weakPin : Copy.passcodeChars)
        case .tooShort: return .rejected(message: Copy.passcodeShort)
        }
      }
      guard created == .accepted, var firstEntry = first else { return nil }
      first = nil

      var second: [UInt8]?
      var confirmConfig = PinPadConfig(
        digits: .init(title: Copy.confirmPinTitle, subtitle: Copy.confirmPinSubtitle),
        passcode: .init(title: Copy.confirmPinTitle, subtitle: Copy.confirmPinSubtitle))
      confirmConfig.initialKind = kindUsed
      confirmConfig.cancellable = true
      confirmConfig.countsAttempts = false
      let confirmed = await runPad(confirmConfig) { entered in
        second = entered
        return .accepted
      }
      guard confirmed == .accepted, var secondEntry = second else {
        wipe(&firstEntry)
        return nil
      }
      second = nil
      defer { wipe(&secondEntry) }
      if firstEntry == secondEntry { return firstEntry }
      wipe(&firstEntry)
      notice = Copy.pinMismatch
    }
  }

  // MARK: Provisioning

  func provision(handle: String, mode: InstallMode) async throws -> [String: Any] {
    let core = try requireCore()
    let seed = try self.seed(handle)
    // Provisioning replaces the key slots. Over a live wallet it would destroy it, so the
    // authenticated erase has to come first.
    guard !storage.isProvisioned else { return ["status": "failed", "reason": "already_provisioned"] }
    guard EnclaveCrypto.isHardwareBacked || Self.isDebugBuild else {
      return ["status": "failed", "reason": "hardware"]
    }
    guard var pin = await collectNewPin() else { return ["status": "cancelled"] }
    defer { wipe(&pin) }

    do {
      let params = try core.calibrateKdf()
      for slot in [SlotLetter.a, .b] { try crypto.ensure(.kek(slot)) }
      try crypto.ensure(.wrap)
      var presenceA: Data?
      var presenceB: Data?
      if DeviceCapabilities.hasScreenLock() {
        for slot in [SlotLetter.a, .b] { try crypto.ensure(.presence(slot)) }
        presenceA = crypto.publicKey(.presence(.a))
        presenceB = crypto.publicKey(.presence(.b))
      }
      var pinData = Data(pin)
      defer { wipe(&pinData) }
      let blobs = try core.provision(
        seed: seed, mode: mode, pin: pinData, params: params, presenceKeyA: presenceA,
        presenceKeyB: presenceB, hardware: hardware)
      try storage.saveProvisioned(blobs)
      try attempts.initialize()
      session = try core.unlock(pin: pinData, slotA: blobs.slotA, slotB: blobs.slotB, hardware: hardware)
      // The seed stays open: onboarding shows and checks the words after the PIN is set, and
      // JavaScript drops it with discardSeed once it is done.
      return ["status": "provisioned", "presenceKeys": presenceA != nil]
    } catch {
      return ["status": "failed", "reason": failureReason(error)]
    }
  }

  /// Nothing from an aborted run may stay behind.
  private func failureReason(_ error: Error) -> String {
    storage.eraseEverything()
    switch (error as? KeyFailure)?.code {
    case .insufficientMemory?: return "memory"
    case .hardware?: return "hardware"
    default: return error is EnclaveError ? "hardware" : "internal"
    }
  }

  /// Software keys are allowed in debug builds and in simulator builds made for the end-to-end
  /// flows, which the build enables with the `E2E_SIMULATOR` flag. The simulator condition
  /// keeps the flag inert in any build for a physical device.
  static var isDebugBuild: Bool {
    #if DEBUG || (E2E_SIMULATOR && targetEnvironment(simulator))
      return true
    #else
      return false
    #endif
  }

  // MARK: Unlock and lock

  private func storedSlots() throws -> (Data, Data) {
    guard let a = try storage.read(.slotA), let b = try storage.read(.slotB) else {
      throw SignerError.notProvisioned
    }
    return (a, b)
  }

  private func biometricLabel() -> String? {
    guard DeviceCapabilities.biometricsEnrolled(), !biometricInvalidated else { return nil }
    if case .lockedOut = attempts.gate() { return nil }
    let context = LAContext()
    var error: NSError?
    guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error) else { return nil }
    return context.biometryType == .faceID ? "Use Face ID" : "Use Touch ID"
  }

  func unlock() async throws -> [String: Any] {
    if session != nil { return ["status": "unlocked"] }
    let core = try requireCore()
    let (slotA, slotB) = try storedSlots()
    var offerBiometric = true
    while true {
      if offerBiometric, biometricLabel() != nil, let opened = await unlockWithBiometrics(core, slotA, slotB) {
        session = opened
        return ["status": "unlocked"]
      }
      offerBiometric = false
      let (digits, passcode) = pinTexts(create: false)
      var config = PinPadConfig(digits: digits, passcode: passcode)
      config.biometricLabel = biometricLabel()
      config.initialMessage = biometricInvalidated ? Copy.biometricChangedBody : nil
      let outcome = await runPad(config) { [weak self] entered in
        guard let self else { return .rejected(message: Copy.unlockFailed) }
        return await self.tryPin(entered, core: core, slotA: slotA, slotB: slotB)
      }
      switch outcome {
      case .accepted: return ["status": "unlocked"]
      case .cancelled: return ["status": "cancelled"]
      case .biometric: offerBiometric = true
      }
    }
  }

  /// The attempt is counted and persisted before the derivation starts.
  private func tryPin(_ entered: [UInt8], core: KeyCore, slotA: Data, slotB: Data) async -> PinSubmitResult {
    var pin = Data(entered)
    defer { wipe(&pin) }
    if let refused = attempts.beginForPad() { return refused }
    do {
      session = try core.unlock(pin: pin, slotA: slotA, slotB: slotB, hardware: hardware)
      attempts.succeeded()
      return .accepted
    } catch let failure as UnlockFailure where failure.code == .wrongPin {
      return .rejected(message: attempts.failedAttempts == AttemptSchedule.freeAttempts
        ? Copy.wrongPinWarning : Copy.wrongPin)
    } catch {
      return .rejected(message: Copy.unlockFailed)
    }
  }

  private func unlockWithBiometrics(_ core: KeyCore, _ slotA: Data, _ slotB: Data) async -> CoreSession? {
    guard let blob = try? storage.read(.bio) else { return nil }
    let context = LAContext()
    context.localizedReason = Copy.unlockReason
    do {
      let ok = try await context.evaluatePolicy(
        .deviceOwnerAuthenticationWithBiometrics, localizedReason: Copy.unlockReason)
      guard ok else { return nil }
      var keys = try crypto.open(blob, with: .bio, context: context)
      defer { wipe(&keys) }
      guard keys.count == 64 else { return nil }
      return try core.unlockWithKeys(
        keyA: keys.prefix(32), keyB: keys.suffix(32), slotA: slotA, slotB: slotB)
    } catch EnclaveError.unavailable {
      // The key is unreadable after the biometric set changed: only the PIN works until the
      // person turns biometrics on again.
      biometricInvalidated = true
      return nil
    } catch {
      return nil
    }
  }

  func lock() {
    session?.lock()
    session = nil
    storeToken = nil
    pairing?.cancel()
    pairing = nil
    presenter.dismissAll()
  }

  // MARK: Biometrics

  /// A counted PIN check against the open slot, through the same two-slot unlock as the lock
  /// screen so it cannot be used as an uncounted oracle.
  private func verifyPin(_ entered: [UInt8]) async -> PinSubmitResult {
    guard let core, let open = session, let slots = try? storedSlots() else {
      return .rejected(message: Copy.unlockFailed)
    }
    var pin = Data(entered)
    defer { wipe(&pin) }
    if let refused = attempts.beginForPad() { return refused }
    do {
      let probe = try core.unlock(pin: pin, slotA: slots.0, slotB: slots.1, hardware: hardware)
      let same = probe.slot() == open.slot()
      probe.lock()
      guard same else { return .rejected(message: Copy.wrongPin) }
      attempts.succeeded()
      return .accepted
    } catch let failure as UnlockFailure where failure.code == .wrongPin {
      return .rejected(message: Copy.wrongPin)
    } catch {
      return .rejected(message: Copy.unlockFailed)
    }
  }

  private func verifyPinPad(title: String) async -> PinPadOutcome {
    let (digits, passcode) = pinTexts(create: false)
    var config = PinPadConfig(
      digits: .init(title: title, subtitle: digits.subtitle),
      passcode: .init(title: title, subtitle: passcode.subtitle))
    config.cancellable = true
    return await runPad(config) { [weak self] entered in
      await self?.verifyPin(entered) ?? .rejected(message: Copy.unlockFailed)
    }
  }

  func enrolBiometrics() async throws -> String {
    let open = try requireSession()
    let context = LAContext()
    var error: NSError?
    guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error) else {
      return "unavailable"
    }
    switch await verifyPinPad(title: Copy.lockTitle) {
    case .accepted: break
    case .cancelled: return "cancelled"
    case .biometric: return "pin_rejected"
    }
    do {
      guard try await context.evaluatePolicy(
        .deviceOwnerAuthenticationWithBiometrics, localizedReason: Copy.biometricReason)
      else { return "cancelled" }
    } catch let failure as LAError where failure.code == .userCancel || failure.code == .systemCancel {
      return "cancelled"
    } catch {
      return "unavailable"
    }
    var key = try open.biometricKey()
    defer { wipe(&key) }
    // Both keys sit in one fixed-size blob; the half for a slot that is not enrolled is random
    // bytes, so the blob looks the same whichever slot is enrolled.
    guard var blob = randomBytes(64) else { return "unavailable" }
    let range = open.slot() == .a ? 0..<32 : 32..<64
    blob.replaceSubrange(range, with: key)
    defer { wipe(&blob) }
    do {
      crypto.delete(.bio)
      try storage.write(.bio, try crypto.seal(blob, with: .bio))
    } catch {
      return "unavailable"
    }
    Keychain.write(DeviceCapabilities.biometricFlag, Data([1]))
    biometricInvalidated = false
    return "enrolled"
  }

  private func randomBytes(_ count: Int) -> Data? {
    var bytes = [UInt8](repeating: 0, count: count)
    guard SecRandomCopyBytes(kSecRandomDefault, count, &bytes) == errSecSuccess else { return nil }
    defer { wipe(&bytes) }
    return Data(bytes)
  }

  func disableBiometrics() {
    // There is one biometric enrolment; replacing the whole blob with random bytes removes it.
    guard var random = randomBytes(64) else { return }
    crypto.delete(.bio)
    if let sealed = try? crypto.seal(random, with: .bio) { try? storage.write(.bio, sealed) }
    wipe(&random)
    Keychain.delete(DeviceCapabilities.biometricFlag)
  }

  // MARK: PIN change and recovery phrase

  func changePin() async throws -> String {
    let open = try requireSession()
    guard let slots = try? storedSlots() else { throw SignerError.notProvisioned }
    switch await verifyPinPad(title: Copy.currentPinTitle) {
    case .accepted: break
    case .cancelled, .biometric: return "cancelled"
    }
    var notice: String?
    while true {
      guard var newPin = await collectNewPin(initialNotice: notice) else { return "cancelled" }
      defer { wipe(&newPin) }
      let other = open.slot() == .a ? slots.1 : slots.0
      // Opening the other slot with the new PIN is refused with the same copy as a weak PIN,
      // so the refusal does not reveal that another slot exists.
      do {
        try attempts.begin()
        var data = Data(newPin)
        defer { wipe(&data) }
        let blob = try open.changePin(newPin: data, otherSlot: other, hardware: hardware)
        let name: VaultStorage.Name = open.slot() == .a ? .slotA : .slotB
        try storage.update([name: blob])
        attempts.succeeded()
        return "changed"
      } catch let failure as KeyFailure where failure.code == .pinsEqual {
        notice = Copy.weakPin
        continue
      } catch {
        return "failed"
      }
    }
  }

  func showRecoveryPhrase() async throws -> String {
    let open = try requireSession()
    let words = try lookup()
    var packed: Data?
    let (digits, passcode) = pinTexts(create: false)
    var config = PinPadConfig(digits: digits, passcode: passcode)
    config.cancellable = true
    let outcome = await runPad(config) { [weak self] entered in
      guard let self else { return .rejected(message: Copy.unlockFailed) }
      var pin = Data(entered)
      defer { wipe(&pin) }
      if let refused = self.attempts.beginForPad() { return refused }
      do {
        packed = try open.revealSeed(pin: pin, hardware: self.hardware)
        self.attempts.succeeded()
        return .accepted
      } catch let failure as KeyFailure where failure.code == .wrongPin {
        return .rejected(message: Copy.wrongPin)
      } catch {
        return .rejected(message: Copy.unlockFailed)
      }
    }
    guard outcome == .accepted, var revealed = packed else { return "cancelled" }
    defer { wipe(&revealed) }
    if DeviceCapabilities.hasScreenLock() {
      let context = LAContext()
      let ok = (try? await context.evaluatePolicy(
        .deviceOwnerAuthentication, localizedReason: Copy.revealTitle)) ?? false
      if !ok { return "cancelled" }
    }
    guard var phrase = try? SeedWords.unpack(revealed) else { return "failed" }
    defer { phrase = Array(repeating: 0, count: phrase.count) }
    let shown = phrase
    var next = await presenter.run(cancelValue: SeedRevealOutcome.dismissed) { finish in
      SeedRevealView(
        indices: shown, lookup: words, doneTitle: Copy.done, offerCheck: true, expiresAfter: 60,
        finish: finish)
    }
    // Only a passed check counts; a failed or dismissed one leaves the phrase unchecked.
    var checked = false
    while next == .checkRequested {
      let result = await presenter.run(cancelValue: SeedCheckOutcome.dismissed) { finish in
        WordCheckView(phrase: shown, lookup: words, finish: finish)
      }
      if result == .passed { checked = true }
      next = .done
    }
    return checked ? "checked" : "done"
  }

  // MARK: Second PIN, backup file and restore

  func setDuress() async throws -> String {
    let open = try requireSession()
    // Only slot A can seal the decoy; from B the core answers like any other failure.
    guard open.slot() == .a else { return "failed" }
    var notice: String?
    while true {
      guard var pin = await collectNewPin(initialNotice: notice) else { return "cancelled" }
      defer { wipe(&pin) }
      do {
        // The second persona has its own presence key; its public half is sealed into the slot.
        var presenceB: Data?
        if DeviceCapabilities.hasScreenLock() {
          crypto.delete(.presence(.b))
          try crypto.ensure(.presence(.b))
          presenceB = crypto.publicKey(.presence(.b))
        }
        try attempts.begin()
        var data = Data(pin)
        defer { wipe(&data) }
        let sealed = try open.sealDecoy(duressPin: data, presenceKeyB: presenceB, hardware: hardware)
        try storage.update([.slotB: sealed.slot, .storeB: sealed.store])
        attempts.succeeded()
        return "set"
      } catch let failure as KeyFailure where failure.code == .pinsEqual {
        // A PIN equal to the real one is refused with the same wording as a weak PIN.
        notice = Copy.weakPin
        continue
      } catch {
        return "failed"
      }
    }
  }

  /// Create and confirm a backup password. A refused one comes back here with `initialNotice`.
  private func collectNewPassphrase(_ core: KeyCore, initialNotice: String? = nil) async -> [UInt8]? {
    var notice = initialNotice
    while true {
      var first: [UInt8]?
      let texts = PinPadConfig.Texts(title: Copy.backupTitle, subtitle: Copy.backupBody)
      var createConfig = PinPadConfig(digits: texts, passcode: texts)
      createConfig.initialKind = .passcode
      createConfig.cancellable = true
      createConfig.initialMessage = notice
      createConfig.busyText = Copy.opening
      createConfig.countsAttempts = false
      let created = await runPad(createConfig) { entered in
        guard !entered.isEmpty, core.passphraseAcceptable(Data(entered)) else {
          return .rejected(message: Copy.backupWeak)
        }
        first = entered
        return .accepted
      }
      guard created == .accepted, var firstEntry = first else { return nil }
      first = nil

      var second: [UInt8]?
      let confirmTexts = PinPadConfig.Texts(title: Copy.backupConfirmTitle, subtitle: Copy.confirmPinSubtitle)
      var confirmConfig = PinPadConfig(digits: confirmTexts, passcode: confirmTexts)
      confirmConfig.initialKind = .passcode
      confirmConfig.cancellable = true
      confirmConfig.countsAttempts = false
      let confirmed = await runPad(confirmConfig) { entered in
        second = entered
        return .accepted
      }
      guard confirmed == .accepted, var secondEntry = second else {
        wipe(&firstEntry)
        return nil
      }
      second = nil
      defer { wipe(&secondEntry) }
      if firstEntry == secondEntry { return firstEntry }
      wipe(&firstEntry)
      notice = Copy.backupMismatch
    }
  }

  func sealBackup() async throws -> [String: Any] {
    let core = try requireCore()
    let open = try requireSession()
    var notice: String?
    while true {
      guard var passphrase = await collectNewPassphrase(core, initialNotice: notice) else {
        return ["status": "cancelled"]
      }
      defer { wipe(&passphrase) }
      do {
        let params = try core.calibrateKdf()
        let slot = open.slot()
        guard let store = try storage.read(slot == .a ? .storeA : .storeB) else { throw SignerError.notProvisioned }
        try attempts.begin()
        var data = Data(passphrase)
        defer { wipe(&data) }
        // The existing file goes in whenever there is one; the core refuses a second new file.
        let written = try open.backupSeal(
          passphrase: data, params: params, file: try storage.read(.backup), store: store,
          hardware: hardware)
        // The file goes first: a kill between the two leaves a slot that is a step behind a file
        // it can still open, never the reverse.
        let slotName: VaultStorage.Name = slot == .a ? .slotA : .slotB
        try storage.update([.backup: written.file, slotName: written.slotBlob])
        attempts.succeeded()
        return ["status": "sealed"]
      } catch let failure as KeyFailure {
        switch failure.code {
        case .weakPassphrase: notice = Copy.backupWeak
        case .passphraseInUse: notice = Copy.backupInUse
        case .insufficientMemory: return ["status": "failed", "reason": "memory"]
        default: return ["status": "failed", "reason": "internal"]
        }
      } catch {
        return ["status": "failed", "reason": "internal"]
      }
    }
  }

  /// Hands the sealed file to the system's save screen.
  func exportBackup() async throws -> String {
    guard let file = try? storage.read(.backup) else { return "failed" }
    switch await documents.save(name: "vigil-backup.vigil", bytes: file) {
    case .done: return "exported"
    case .cancelled: return "cancelled"
    case .failed: return "failed"
    }
  }

  func restoreBackup(mode: InstallMode) async throws -> [String: Any] {
    let core = try requireCore()
    guard !storage.isProvisioned else { return ["status": "failed", "reason": "internal"] }
    guard EnclaveCrypto.isHardwareBacked || Self.isDebugBuild else {
      return ["status": "failed", "reason": "internal"]
    }
    let file: Data
    switch await documents.pick() {
    case .cancelled: return ["status": "cancelled"]
    case .unreadable: return ["status": "failed", "reason": "unreadable"]
    case let .bytes(bytes): file = bytes
    }

    var opened: CoreBackup?
    defer { opened?.close() }
    var memoryShort = false
    let texts = PinPadConfig.Texts(title: Copy.restoreTitle, subtitle: Copy.restoreBody)
    var config = PinPadConfig(digits: texts, passcode: texts)
    config.initialKind = .passcode
    config.cancellable = true
    config.busyText = Copy.opening
    let outcome = await runPad(config) { entered in
      var data = Data(entered)
      defer { wipe(&data) }
      do {
        opened = try core.openBackup(file: file, passphrase: data)
        return .accepted
      } catch let failure as BackupFailure where failure.code == .unreadable {
        // A wrong password, a damaged file and a file that is no backup look alike by design.
        return .rejected(message: Copy.restoreWrong)
      } catch let failure as BackupFailure {
        memoryShort = failure.code == .insufficientMemory
        return .accepted
      } catch {
        return .rejected(message: Copy.restoreWrong)
      }
    }
    guard outcome == .accepted else { return ["status": "cancelled"] }
    guard let restoring = opened else {
      return ["status": "failed", "reason": memoryShort ? "memory" : "internal"]
    }
    guard var pin = await collectNewPin() else { return ["status": "cancelled"] }
    defer { wipe(&pin) }

    do {
      let params = try core.calibrateKdf()
      for slot in [SlotLetter.a, .b] { try crypto.ensure(.kek(slot)) }
      try crypto.ensure(.wrap)
      var presenceA: Data?
      var presenceB: Data?
      if DeviceCapabilities.hasScreenLock() {
        for slot in [SlotLetter.a, .b] { try crypto.ensure(.presence(slot)) }
        presenceA = crypto.publicKey(.presence(.a))
        presenceB = crypto.publicKey(.presence(.b))
      }
      var pinData = Data(pin)
      defer { wipe(&pinData) }
      let blobs = try core.restore(
        backup: restoring, mode: mode, pin: pinData, params: params, presenceKeyA: presenceA,
        presenceKeyB: presenceB, hardware: hardware)
      try storage.saveProvisioned(blobs, backupFile: file)
      try attempts.initialize()
      session = try core.unlock(pin: pinData, slotA: blobs.slotA, slotB: blobs.slotB, hardware: hardware)
      return ["status": "restored"]
    } catch {
      let reason = failureReason(error)
      return ["status": "failed", "reason": reason == "memory" ? "memory" : "internal"]
    }
  }

  // MARK: Persona data

  func address(index: Int) throws -> String {
    guard index >= 0 && index < 0x8000_0000 else { throw SignerError.invalid }
    return try requireSession().address(UInt32(index))
  }

  private var storeName: VaultStorage.Name {
    session.map { VaultStorage.Name.store(of: $0.slot()) } ?? .storeA
  }

  // Names the open session for store writes. A write presenting an older name is refused, so a
  // delayed write from before a lock cannot land in the persona opened after it.
  private var storeToken: String?

  func openStore() throws -> [String: String] {
    let open = try requireSession()
    guard let sealed = try storage.read(storeName) else { throw SignerError.notProvisioned }
    let token = UUID().uuidString
    storeToken = token
    return ["token": token, "document": try open.storeOpen(sealed).base64EncodedString()]
  }

  func sealStore(token: String, document: String) throws {
    let open = try requireSession()
    guard let current = storeToken, current == token else { throw SignerError.locked }
    guard var incoming = Data(base64Encoded: document) else { throw SignerError.invalid }
    defer { wipe(&incoming) }
    var stored = try openOwnStore(open)
    defer { wipe(&stored) }
    // What the app sends never decides who this phone is paired with or which vaults it recognises.
    guard var merged = try? PairedRecord.carryOver(stored: stored, incoming: incoming) else { throw SignerError.invalid }
    defer { wipe(&merged) }
    try storage.update([storeName: try open.storeSeal(merged)])
  }

  private func openOwnStore(_ open: CoreSession) throws -> Data {
    try openPersonaStore(open, from: storage, as: storeName)
  }

  // MARK: Install alerts

  private lazy var installAlerts: InstallAlerts? = core.map { InstallAlerts(storage: storage, core: $0) }

  private func requireAlerts() throws -> InstallAlerts {
    guard let installAlerts else { throw SignerError.keysUnavailable }
    return installAlerts
  }

  /// The public flag cache, readable with no persona open so the push handler can use it.
  func installFlagsLoad() throws -> String? { try requireAlerts().loadFlags() }

  func installFlagsSave(_ text: String) throws { try requireAlerts().saveFlags(text) }

  func wakeMatches(_ pages: [[String: Any]]) throws -> Bool {
    try requireAlerts().wakeMatches(InstallAlerts.pages(from: pages))
  }

  /// Swaps the open persona's share of the union filter. The entries it replaces are the ones this
  /// side sealed last time, not a list from the app, which could otherwise name another persona's.
  func updateFilter(entries: [[String: Any]]) throws {
    let open = try requireSession()
    var document = try openOwnStore(open)
    defer { wipe(&document) }
    guard var previous = Data(base64Encoded: PairedRecord.previousInserts(document)) else { throw SignerError.invalid }
    defer { wipe(&previous) }
    let own = entries.compactMap { entry -> FilterEntry? in
      guard let chainId = entry["chainId"] as? String, let address = entry["address"] as? String
      else { return nil }
      return FilterEntry(chainId: chainId, address: address)
    }
    var inserts = try requireAlerts().updateFilter(session: open, previousInserts: previous, own: own)
    defer { wipe(&inserts) }
    guard var record = try? PairedRecord.readStrict(document) else { throw SignerError.invalid }
    record.filterInserts = inserts.base64EncodedString()
    var updated = PairedRecord.write(document, record)
    defer { wipe(&updated) }
    try storage.update([storeName: try open.storeSeal(updated)])
  }

  func decoyAddress(index: Int) throws -> String {
    guard index >= 0 && index < 0x8000_0000 else { throw SignerError.invalid }
    return try requireSession().decoyAddress(UInt32(index))
  }

  // MARK: Pairing and the vaults this phone recognises

  private var pairing: PairingFlow?

  func installMode() throws -> String { try requireSession().installMode().rawValue }

  /// What the sealed store says this phone is paired with. Unreadable reads as nothing, which is the safe side.
  func paired() -> PairedRecord {
    guard let open = session else { return .empty }
    return readPaired(open)
  }

  private func readPaired(_ open: CoreSession) -> PairedRecord {
    guard var document = try? openOwnStore(open) else { return .empty }
    defer { wipe(&document) }
    return PairedRecord.read(document)
  }

  // The pairing flow is plain synchronous code, so its store cannot be bound to the main actor.
  // It takes what it needs from the session and storage instead of reaching back into the controller.
  private final class SessionPairedStore: PairedStore {
    private let open: CoreSession
    private let storage: VaultStorage
    private let name: VaultStorage.Name

    init(_ open: CoreSession, storage: VaultStorage) {
      self.open = open
      self.storage = storage
      name = VaultStorage.Name.store(of: open.slot())
    }

    func read() throws -> PairedRecord {
      guard var document = try? openPersonaStore(open, from: storage, as: name) else { throw PairFailure(code: .internal) }
      defer { wipe(&document) }
      do { return try PairedRecord.readStrict(document) } catch { throw PairFailure(code: .internal) }
    }

    func write(_ record: PairedRecord) throws {
      var document = try openPersonaStore(open, from: storage, as: name)
      defer { wipe(&document) }
      var updated = PairedRecord.write(document, record)
      defer { wipe(&updated) }
      try storage.update([name: try open.storeSeal(updated)])
    }
  }

  private func pairingFlow() throws -> PairingFlow {
    guard let open = session else { throw PairFailure(code: .locked) }
    if let pairing { return pairing }
    let flow = PairingFlow(
      begin: { role, account, label, settings in
        try open.beginPairing(role: role, account: account, label: label, settings: settings)
      },
      store: SessionPairedStore(open, storage: storage), plan: { peer, parts in try open.readPlan(peer: peer, parts) },
      signPlan: { peer, salt in try open.signPlan(peer: peer, salt: salt) },
      signMove: { peer, pin in try open.signMove(peer: peer, pin: pin) },
      holds: { chainId, config, snapshot in open.vaultHolds(chainId: chainId, config: config, snapshot: snapshot) },
      ownerOf: { account in try open.address(account) })
    pairing = flow
    return flow
  }

  func pairBegin(role: PairedRole, label: String, account: UInt32, settings: PairingSettings?) throws {
    try pairingFlow().begin(role: role, account: account, label: label, settings: settings)
  }

  /// Main phone: pairs the guardian that is to take over; the pairing in force stays until the chain shows the change.
  func pairBeginReplacement(label: String) throws {
    try pairingFlow().beginReplacement(label: label)
  }

  func pairFrames() throws -> [String] { try pairingFlow().frames() }

  func pairAccept(_ parts: [String]) throws { try pairingFlow().accept(parts) }

  /// Shows the six digits in a native window and returns what the user decided. The digits never
  /// reach JavaScript, and neither does a way to confirm: only a tap in the window can.
  func pairCompare() async throws -> PairedPeer? {
    let flow = try pairingFlow()
    return try await flow.compare { [presenter] digits in
      // Locking while the digits are up closes the window, which counts as "different".
      await presenter.run(cancelValue: CompareOutcome.differ) { finish in
        PairCompareView(digits: digits, finish: finish)
      } == .match
    }
  }

  func pairJoin(_ parts: [String]) throws -> VaultPin { try pairingFlow().join(parts) }

  func pairPlan(salt: Data) throws -> [String] { try pairingFlow().plan(salt: salt) }

  /// Main phone: hands the vault to the guardian that has just replaced the old one.
  func pairMove(chainId: UInt64, safe: String) throws -> [String] {
    try pairingFlow().moveFrame(chainId: chainId, safe: safe)
  }

  func pairCancel() { pairing?.cancel() }

  // A transaction both owners sign, handed between the paired phones -------------------------------

  private func releaseFlow() throws -> ReleaseFlow {
    guard let open = session else { throw PairFailure(code: .locked) }
    return ReleaseFlow(store: SessionPairedStore(open, storage: storage), core: open)
  }

  /// Main phone: the frame that asks the guardian to co-sign `tx`, carrying this phone's own signature.
  func pairRelease(chainId: UInt64, tx: SafeTxData, ownerSignature: Data) throws -> [String] {
    try releaseFlow().request(chainId: chainId, tx: tx, ownerSignature: ownerSignature)
  }

  /// Guardian: the fields of a request that passed every check; the signing sheet shows what the core makes of them.
  func pairReleaseRead(_ parts: [String]) throws -> ReleasedRequest { try releaseFlow().read(parts) }

  /// Guardian: the frame that carries its signature back.
  func pairReleaseAnswer(chainId: UInt64, tx: SafeTxData, signature: Data) throws -> [String] {
    try releaseFlow().answer(chainId: chainId, tx: tx, signature: signature)
  }

  /// Main phone: the guardian's signature over `tx`, if the frame is for exactly that transaction.
  func pairReleaseAccept(chainId: UInt64, tx: SafeTxData, _ parts: [String]) throws -> Data {
    try releaseFlow().accept(chainId: chainId, tx: tx, parts)
  }

  /// The app's reads of this vault, which the core checks against the stored pin; if it agrees the pin is permanent.
  func pairVerified(chainId: UInt64, safe: String, snapshot: [Data]) throws {
    try pairingFlow().verified(chainId: chainId, safe: safe, snapshot: snapshot)
  }

  /// The reads show the vault with its new guardian: the replacement this phone staged becomes its pin if the core agrees.
  func pairReplaced(chainId: UInt64, safe: String, snapshot: [Data]) throws {
    try pairingFlow().replaced(chainId: chainId, safe: safe, snapshot: snapshot)
  }

  /// A vault found again from the seed is pinned, so the core applies its vault rules to it. The user vouches for
  /// the guardian in a native window the app cannot answer, unless this phone is paired with that guardian already.
  func pairRecover(
    chainId: UInt64, account: UInt32, safe: String, delay: String, canceller: String, guardian: String,
    cooldownSecs: UInt32, snapshot: [Data]
  ) async throws -> VaultPin? {
    try await pairingFlow().recovered(
      chainId: chainId, account: account, safe: safe, delay: delay, canceller: canceller, guardian: guardian,
      cooldownSecs: cooldownSecs, snapshot: snapshot
    ) { [presenter] address in
      // Locking while the address is up closes the window, which counts as "no".
      await presenter.run(cancelValue: GuardianOutcome.decline) { finish in
        ConfirmGuardianView(guardian: address, finish: finish)
      } == .confirm
    }
  }

  /// A guardian restored from its words pins the vault after the user vouches for the main phone's address.
  func pairRecoverGuardian(
    chainId: UInt64, safe: String, delay: String, canceller: String, owner: String, cooldownSecs: UInt32,
    snapshot: [Data]
  ) async throws -> VaultPin? {
    try await pairingFlow().recoveredAsGuardian(
      chainId: chainId, safe: safe, delay: delay, canceller: canceller, owner: owner, cooldownSecs: cooldownSecs,
      snapshot: snapshot
    ) { [self] address in await askAbout(address, .owner) }
  }

  /// The guardian drops a vault after the dialog, and after the PIN while it is still the vault's guardian.
  func pairForget(chainId: UInt64, safe: String) async throws -> Bool {
    try await pairingFlow().forgotten(
      chainId: chainId, safe: safe,
      confirm: { [self] stillGuarding in await askAbout(safe, stillGuarding ? .forget : .remove) },
      authorize: { [self] in
        guard session != nil else { return false }
        return await verifyPinPad(title: Copy.forgetPinTitle) == .accepted
      })
  }

  /// A native window the app cannot answer. Locking while it is up closes it, which counts as "no".
  private func askAbout(_ address: String, _ words: ConfirmGuardianView.Words) async -> Bool {
    await presenter.run(cancelValue: GuardianOutcome.decline) { finish in
      ConfirmGuardianView(guardian: address, words: words, finish: finish)
    } == .confirm
  }

  /// The setup failed: its unchecked pin and plan salt go, so the next attempt needs a new plan.
  func pairAbandon() throws { try pairingFlow().abandon() }

  /// A vault this phone is about to sign the creation of is one it must recognise, with the
  /// addresses the core computes from the same request, until the chain check settles it. Nothing
  /// is swallowed: a pin that cannot be kept stops the signature instead of following it.
  private func pinCreatedVault(_ open: CoreSession, _ input: SignInput) throws {
    guard case let .create(create)? = input.vault else { return }
    let planned = try open.planVault(
      chainId: input.chainId, owner: create.owner, guardian: create.guardian,
      cooldownSecs: create.cooldownSecs, salt: create.salt)
    try pairingFlow().pinOwn(planned)
  }

  /// What the record must hold before this signature exists: a pin that cannot be kept (a full list) stops the
  /// signing instead of following it.
  private func keepVaultRecord(_ open: CoreSession, _ input: SignInput) throws {
    try pinCreatedVault(open, input)
    try stageReplacement(open, input)
  }

  /// The pin the vault takes after a guardian replacement is staged before signing, and applied only once
  /// the chain shows it; a pin that cannot be staged stops the signature instead of following it.
  private func stageReplacement(_ open: CoreSession, _ input: SignInput) throws {
    guard case let .replaceGuardian(replace)? = input.vault else { return }
    let built = try open.replacement(chainId: input.chainId, replace)
    let after = built.after
    try pairingFlow().stageReplacement(
      VaultPin(
        chainId: input.chainId, safe: after.safe, delay: after.delay, canceller: after.canceller,
        guardian: after.guardian, owner: after.owner),
      nonce: built.tx.nonce)
  }

  /// Why a record that could not be kept stops the signature: too many attempts for one step is told apart,
  /// anything else reads as a plain failure.
  private func refusal(_ error: Error) -> SignAttempt {
    if let failure = error as? PairFailure, failure.code == .attemptsExhausted {
      return .blocked([Self.replacementAttempts])
    }
    return .failed
  }

  private static let replacementAttempts = "replacement_attempts"

  /// Signing runs one at a time, as it does on Android: a second request waits for the first to finish, so two
  /// attempts can never share the one replacement the signer holds for the attempt in progress.
  private var signTail: Task<Void, Never>?

  func sign(_ request: SignInput) async -> [String: Any] {
    let previous = signTail
    let task = Task { @MainActor [self] () -> [String: Any] in
      await previous?.value
      return await signOne(request)
    }
    signTail = Task { _ = await task.value }
    return await task.value
  }

  // MARK: Signing

  private func signOne(_ request: SignInput) async -> [String: Any] {
    guard let open = session else { return ["status": "error"] }
    var input = request
    let paired = readPaired(open)
    input.vaults = paired.vaults
    // Which guardian goes into a new vault is decided here, from the pairing this phone stored,
    // and never by what the app sent.
    var guardian: VaultGuardian?
    if case let .create(create)? = input.vault {
      guard let peer = try? PairingRules.creatable(create, chainId: input.chainId, peer: paired.peer) else {
        return ["status": "blocked", "reasons": ["safe_not_paired"]]
      }
      guardian = VaultGuardian(label: peer.peerLabel, address: peer.peer)
    }
    // A guardian replacement is rebuilt from the stored pairing and pin; the app names only the new guardian.
    if case let .replaceGuardian(replace)? = input.vault {
      guard let rebuilt = try? PairingRules.replaceable(replace, chainId: input.chainId, record: paired) else {
        return ["status": "blocked", "reasons": ["safe_not_paired"]]
      }
      input.vault = .replaceGuardian(rebuilt)
    }
    let prepared: Prepared
    do {
      prepared = try open.prepare(input).withGuardian(guardian)
    } catch let failure as SignFailure where failure.code == .refused || failure.code == .blocked {
      return ["status": "blocked", "reasons": failure.reasons]
    } catch {
      return ["status": "error"]
    }
    var reverted = false
    if case .reverted = prepared.sheet.simulation { reverted = true }

    var signature: Data?
    var stale = false
    var blocked: [String]?
    let signed = await presenter.run(cancelValue: false) { finish in
      ConfirmationSheetView(
        model: ConfirmationSheetModel(
          prepared: prepared, reverted: reverted,
          confirm: { [weak self] in
            guard let self else { return .failed }
            let result = await self.confirmAndSign(open, input, prepared)
            switch result {
            case let .signed(bytes):
              signature = bytes
              return .signed
            case .cancelled: return .cancelled
            case .stale:
              stale = true
              return .stale
            case let .blocked(reasons):
              blocked = reasons
              return .stale
            case .failed: return .failed
            }
          },
          finish: finish))
    }
    if signed, let bytes = signature {
      var result: [String: Any] = ["status": "signed", "signature": hex(bytes)]
      // The replacement was built once for this attempt; the app must use that one, never build its own.
      if case let .replaceGuardian(replace)? = input.vault {
        guard let built = try? open.replacement(chainId: input.chainId, replace) else { return ["status": "error"] }
        result["replacement"] = built.wire
      }
      return result
    }
    if let blocked { return ["status": "blocked", "reasons": blocked] }
    if stale { return ["status": "stale"] }
    return ["status": "rejected"]
  }

  private enum SignAttempt {
    case signed(Data)
    case cancelled
    case stale
    case blocked([String])
    case failed
  }

  private func presenceMessage(_ digest: Data) -> Data {
    var message = Data("VIGIL-CONFIRM-V1\n".utf8)
    message.append(digest)
    return message
  }

  /// The prompt has room for little more than a line; the sheet showed the full address.
  private static func abbreviated(_ address: String) -> String {
    address.count > 12 ? "\(address.prefix(6))…\(address.suffix(4))" : address
  }

  private func reason(for prepared: Prepared) -> String {
    let sheet = prepared.sheet
    if let amount = SheetFacts.headline(sheet), let to = SheetFacts.recipient(sheet) {
      return Copy.presenceReason("send \(amount.text) to \(Self.abbreviated(to)) on \(sheet.chainName)")
    }
    if sheet.transaction != nil {
      return Copy.presenceReason("deploy a contract on \(sheet.chainName)")
    }
    return Copy.presenceReason("sign a message on \(sheet.chainName)")
  }

  private func confirmAndSign(_ open: CoreSession, _ input: SignInput, _ prepared: Prepared) async -> SignAttempt {
    let slot = open.slot()
    // A guarded change is confirmed with the PIN; the core rejects presence alone for it.
    let hasPresence = prepared.outcome != .guarded && (try? open.presenceKey()) != nil && crypto.exists(.presence(slot))
    if hasPresence {
      let message = presenceMessage(prepared.confirmDigest)
      let reason = reason(for: prepared)
      let crypto = self.crypto
      let result: Result<Data, EnclaveError> = await Task.detached { () -> Result<Data, EnclaveError> in
        do { return .success(try crypto.sign(message, with: .presence(slot), reason: reason)) }
        catch let error as EnclaveError { return .failure(error) }
        catch { return .failure(.failed) }
      }.value
      switch result {
      case let .success(der):
        // Written only now that the user has confirmed, so a prompt that is cancelled leaves the record as it was.
        do { try keepVaultRecord(open, input) } catch { return refusal(error) }
        do {
          let signed = try open.sign(
            input, confirmDigest: prepared.confirmDigest, confirmation: .presence(signature: der),
            hardware: hardware)
          return .signed(signed)
        } catch let failure as SignFailure where failure.code == .confirmationInvalid {
          return .stale
        } catch {
          return .failed
        }
      case let .failure(error):
        // A key that stopped working (lock removed, set changed) falls back to the PIN.
        if error != .unavailable { return error == .cancelled ? .cancelled : .failed }
      }
    }
    return await signWithPin(open, input, prepared)
  }

  private func signWithPin(_ open: CoreSession, _ input: SignInput, _ prepared: Prepared) async -> SignAttempt {
    var signature: Data?
    var stale = false
    var blocked: [String]?
    let (digits, passcode) = pinTexts(create: false)
    var config = PinPadConfig(digits: digits, passcode: passcode)
    config.cancellable = true
    let outcome = await runPad(config) { [weak self] entered in
      guard let self else { return .rejected(message: Copy.unlockFailed) }
      var pin = Data(entered)
      defer { wipe(&pin) }
      if let refused = self.attempts.beginForPad() { return refused }
      // Written only after the PIN was entered, so a cancelled pad leaves the record as it was.
      do {
        try self.keepVaultRecord(open, input)
      } catch {
        if case let .blocked(reasons) = self.refusal(error) { blocked = reasons }
        return .accepted
      }
      do {
        signature = try open.sign(
          input, confirmDigest: prepared.confirmDigest, confirmation: .pin(pin), hardware: self.hardware)
        self.attempts.succeeded()
        return .accepted
      } catch let failure as SignFailure where failure.code == .confirmationInvalid {
        // The core says the same thing for a wrong PIN and a changed sheet; rebuilding tells
        // them apart.
        if let again = try? open.prepare(input), again.confirmDigest != prepared.confirmDigest {
          stale = true
          return .accepted
        }
        return .rejected(message: Copy.wrongPin)
      } catch {
        return .rejected(message: Copy.unlockFailed)
      }
    }
    if outcome != .accepted { return .cancelled }
    if let blocked { return .blocked(blocked) }
    if stale { return .stale }
    return signature.map(SignAttempt.signed) ?? .failed
  }

  private func hex(_ data: Data) -> String { data.map { String(format: "%02x", $0) }.joined() }

  // MARK: Erase

  func erase(auth: String) async throws -> String {
    switch auth {
    case "pin":
      guard session != nil else { throw SignerError.locked }
      if await verifyPinPad(title: Copy.lockTitle) != .accepted { return "cancelled" }
    case "device":
      if DeviceCapabilities.hasScreenLock() {
        let ok = (try? await LAContext().evaluatePolicy(
          .deviceOwnerAuthentication, localizedReason: Copy.erasePrompt)) ?? false
        if !ok { return "cancelled" }
      }
    default:
      throw SignerError.invalid
    }
    lock()
    storage.eraseEverything()
    return "erased"
  }
}

/// Opens the persona store a session owns. Free of the controller so the pairing store can use it
/// off the main actor.
private func openPersonaStore(_ open: CoreSession, from storage: VaultStorage, as name: VaultStorage.Name) throws -> Data {
  guard let sealed = try storage.read(name) else { throw SignerError.notProvisioned }
  return try open.storeOpen(sealed)
}
