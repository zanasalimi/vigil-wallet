import Foundation
import LocalAuthentication
import SwiftUI

/// How a guardian transaction or a release answer ended.
enum GuardianSigning {
  case signed(Data)
  case answered([String])
  case rejected
  case blocked([String])
  /// The Delay's counters moved since they were read: read again.
  case stale
  case failed
}

/// Thrown to JavaScript when a call cannot be served. Nothing here carries a secret.
enum SignerError: Error, Equatable {
  case keysUnavailable
  case locked
  case notProvisioned
  case unknownSeed
  case invalid
}

/// Everything the native signer does that is more than a rule: it owns the unlocked session,
/// the pending seeds, the storage and the screens, and it is the only place where a password is
/// turned into bytes for the core. JavaScript sees outcomes and opaque handles only.
@MainActor
final class SignerController: SecretHost, PhraseHost {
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
  private weak var phraseSource: PhraseSource?
  private lazy var flows = PasswordFlows(files: storage, counter: attempts, hardware: hardware)
  /// A new password between the step that chose it and the step that repeated it.
  private let stage = SecretStage()
  /// Set when an old PIN opened the wallet: the next step chooses a password without the current one.
  private var mustSetPassword = false
  private var walletBook: WalletBook?

  /// The list a restored backup carried, kept until the restored persona's first open creates its list.

  /// Called after every stored change to the wallet list; set by the module.
  var onWalletsChanged: ([DroppedWallet]) -> Void = { _ in }
  private let marker = OwnPromptMarker { DeviceBootClock().elapsedMillis() }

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

  /// The slot the core resealed to reserve account 0, written under the open persona's own name.
  private func keepResealedSlot(_ blob: Data) throws {
    let open = try requireSession()
    let name: VaultStorage.Name = open.slot() == .a ? .slotA : .slotB
    try storage.update([name: blob])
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

  /// Takes the words typed on the import page as a seed. A phrase whose checksum fails is shown as
  /// such in the field itself; JavaScript only learns that it was not accepted, never which word.
  func importPhrase() async throws -> [String: Any] {
    let core = try requireCore()
    guard let source = phraseSource, var words = source.takeWords() else { return ["status": "cancelled"] }
    defer { words = [] }
    guard var packed = try? SeedWords.pack(words) else { return ["status": "invalid"] }
    defer { wipe(&packed) }
    do {
      let seed = try core.seedFromWordIndices(packed)
      source.wipeWords()
      let handle = UUID().uuidString
      seeds[handle] = seed
      return ["status": "imported", "handle": handle]
    } catch {
      source.showChecksumError()
      return ["status": "invalid"]
    }
  }

  func phraseLookup() throws -> WordLookup { try lookup() }

  func attachPhrase(_ source: PhraseSource) { phraseSource = source }

  func detachPhrase(_ source: PhraseSource) {
    if phraseSource === source { phraseSource = nil }
  }

  func discardSeed(handle: String) {
    seeds.removeValue(forKey: handle)?.close()
  }

  // MARK: Password windows

  /// Shows a window until `answer` accepts or the person cancels. The field wipes each entry after
  /// its answer; an answer that keeps the bytes keeps its own copy.
  private func askSecret(
    _ spec: SecretWindowSpec, counted: Bool = true, answer: @escaping (Data) async -> SecretAnswer
  ) async -> Bool {
    let attempts = self.attempts
    // Choosing a new secret guesses nothing, so only checks of an existing one wait out a lock-out.
    let gate: () -> AttemptGate = counted ? { attempts.gate() } : { .open }
    return await presenter.run(cancelValue: false, sheet: true) { finish in
      SecretWindowView(spec: spec, rules: self, gate: gate, answer: answer, finish: finish)
    }
  }

  private func openWith(_ core: KeyCore) -> PasswordFlows.Open {
    { [hardware] password, slotA, slotB in
      try core.unlock(password: password, slotA: slotA, slotB: slotB, hardware: hardware)
    }
  }

  /// A counted check of the open persona's password, by opening both slots again.
  private func askCurrentPassword(_ title: String, body: String = "") async -> Bool {
    guard let core, let slot = session?.slot() else { return false }
    let flows = self.flows
    let open = openWith(core)
    return await askSecret(SecretWindowSpec(title: title, body: body, label: Copy.passwordCurrent)) { entered in
      let outcome = flows.verify(entered, expected: slot, open: open)
      return outcome == .done ? .accepted : .retry(fieldState(for: outcome))
    }
  }

  /// Like `askCurrentPassword`, but keeps a copy of the verified password for the one call that hands it to the core.
  /// The copy is the caller's to wipe.
  private func askCurrentPasswordKept(_ title: String, body: String = "") async -> Data? {
    guard let core, let slot = session?.slot() else { return nil }
    let flows = self.flows
    let open = openWith(core)
    var kept: Data?
    let accepted = await askSecret(SecretWindowSpec(title: title, body: body, label: Copy.passwordCurrent)) { entered in
      let outcome = flows.verify(entered, expected: slot, open: open)
      if outcome == .done { kept = Data(entered) }
      return outcome == .done ? .accepted : .retry(fieldState(for: outcome))
    }
    guard accepted else {
      if var copy = kept { wipe(&copy) }
      return nil
    }
    return kept
  }

  /// A counted attempt for a check the core makes itself, such as a signature or the recovery phrase.
  private func beginAttempt() -> SecretAnswer? {
    do {
      try attempts.begin()
      return nil
    } catch let locked as LockedOutError {
      return .retry(.lockedOut(remainingMillis: locked.remainingMillis))
    } catch {
      return .retry(.message(Copy.passwordFailed))
    }
  }

  /// A new password and its repeat in one window. The core's rules refuse it before the repeat; a
  /// repeat that differs starts over. The accepted password is the caller's to wipe.
  private func askNewPassword(
    title: String, body: String = "", label: String = Copy.passwordNew, repeatLabel: String = Copy.passwordRepeat,
    warning: String? = nil, notice: String? = nil
  ) async -> Data? {
    let held = SecretStage()
    let spec = SecretWindowSpec(
      title: title, body: body, label: label, purpose: .set, submitLabel: .continue, warning: warning, notice: notice, pair: true)
    let accepted = await askSecret(spec, counted: false) { [weak self] entered in
      guard let self else { return .retry(.message(Copy.passwordFailed)) }
      if held.kind == nil {
        guard self.settable(entered) else { return .retry(.message(Copy.passwordDifferent)) }
        held.stage(.new, entered)
        return .next(label: repeatLabel, notice: nil)
      }
      var repeated = entered
      if case .matched = held.confirm(&repeated) { return .accepted }
      held.clear()
      return .next(label: label, notice: Copy.passwordMismatch)
    }
    guard accepted else {
      held.clear()
      return nil
    }
    return held.take(.new)
  }

  /// The new password a screen staged and confirmed, or one chosen now in a native window.
  private func newPassword() async -> Data? {
    if let staged = stage.take(.new) { return staged }
    return await askNewPassword(title: Copy.passwordCreateTitle)
  }

  // MARK: Provisioning

  func provision(handle: String) async throws -> [String: Any] {
    let core = try requireCore()
    let seed = try self.seed(handle)
    // Provisioning replaces the key slots. Over a live wallet it would destroy it, so the
    // authenticated erase has to come first.
    guard !storage.isProvisioned else { return ["status": "failed", "reason": "already_provisioned"] }
    guard EnclaveCrypto.isHardwareBacked || Self.isDebugBuild else {
      return ["status": "failed", "reason": "hardware"]
    }
    guard var password = await newPassword() else { return ["status": "cancelled"] }
    defer { wipe(&password) }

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
      let blobs = try core.provision(
        seed: seed, password: password, params: params, presenceKeyA: presenceA, presenceKeyB: presenceB,
        hardware: hardware)
      try storage.saveProvisioned(blobs)
      try attempts.initialize()
      adopt(try core.unlock(password: password, slotA: blobs.slotA, slotB: blobs.slotB, hardware: hardware))
      // The seed stays open: onboarding shows and checks the words after the password is set, and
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

  private func biometricsUsable() -> Bool {
    guard DeviceCapabilities.biometricsEnrolled() else { return false }
    var error: NSError?
    return LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error)
  }

  /// Biometrics only. The password is typed in the embedded field, whose submit opens the wallet.
  func unlock() async throws -> [String: Any] {
    if session != nil { return ["status": "unlocked", "mustSetPassword": mustSetPassword] }
    let core = try requireCore()
    let (slotA, slotB) = try storedSlots()
    guard biometricsUsable(), !passwordRequired(), attempts.gate() == .open,
      let opened = await unlockWithBiometrics(core, slotA, slotB)
    else { return ["status": "cancelled"] }
    adopt(opened)
    mustSetPassword = false
    attempts.biometricSucceeded()
    return ["status": "unlocked", "mustSetPassword": false]
  }

  /// True after a restart, after 72 hours without the password, after five failed biometric tries
  /// and after the enrolled biometrics changed. The lock screen then offers only the field.
  func passwordRequired() -> Bool { attempts.passwordRequired() || DeviceCapabilities.biometricsChanged() }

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
      // The key is unreadable after the biometric set changed and never opens again. Biometric
      // unlock is switched off for both personas, so it is offered for enrolment again.
      removeBiometricKey()
      Keychain.write(DeviceCapabilities.changedFlag, Data([1]))
      Keychain.write(DeviceCapabilities.offByChangeFlag, Data([1]))
      return nil
    } catch let failure as LAError where failure.code == .authenticationFailed {
      attempts.biometricFailed()
      return nil
    } catch {
      return nil
    }
  }

  func lock() {
    walletBook?.close()
    walletBook = nil
    discardImport()
    session?.lock()
    session = nil
    mustSetPassword = false
    stage.clear()
    storeToken = nil
    books?.cancel()
    books = nil
    ticket?.close()
    ticket = nil
    presenter.dismissAll()
  }

  // MARK: The embedded password field

  func normalise(_ text: String) -> Data? { try? core?.normalisePassword(text) }

  func settable(_ password: Data) -> Bool { (try? core?.passwordSettable(password)) == true }

  func attemptGate() -> AttemptGate { attempts.gate() }

  /// Carries out what the field's purpose says with `secret`.
  func submitSecret(_ purpose: SecretPurpose, _ secret: Data) async -> SecretOutcome {
    switch purpose {
    case .unlock: return unlockWithPassword(secret)
    case .set: return stageNew(.new, secret)
    // Only the step that replaces an old PIN may set a password without the current one.
    case .change: return session != nil && mustSetPassword ? stageNew(.change, secret) : .failed
    case .second: return session != nil ? stageNew(.second, secret) : .failed
    case .backupFile: return session != nil ? stageBackup(secret) : .failed
    case .confirmSet: return confirmStaged(secret)
    // A replacement arrives through replacePassword, with both passwords at once.
    case .replace: return .failed
    case .erase: return eraseWithPassword(secret)
    case .confirm: return confirmWithPassword(secret)
    // A signature is confirmed in the signing sheet, never from a screen JavaScript draws.
    case .signFallback: return .failed
    // A key is typed only in the native window, never in a field a screen draws.
    case .importKey: return .failed
    }
  }

  private func unlockWithPassword(_ password: Data) -> SecretOutcome {
    guard session == nil, let core else { return .failed }
    switch flows.unlock(password, open: openWith(core), settable: core.passwordSettable) {
    case let .refused(outcome):
      return outcome
    case let .opened(opened, mustSet):
      guard let open = opened as? CoreSession else { return .failed }
      adopt(open)
      mustSetPassword = mustSet
      // The password has opened the wallet, so the lock screen's note about changed biometrics is done.
      Keychain.delete(DeviceCapabilities.changedFlag)
      stage.clear()
      return .unlocked(mustSetPassword: mustSet)
    }
  }

  /// Changes the open persona's password with the current one and the new one a field collected.
  func replacePassword(current: Data, next: Data) async -> SecretOutcome {
    guard let open = session, let core else { return .failed }
    let outcome = flows.change(open, current: current, newPassword: next, settable: core.passwordSettable)
    if outcome == .done { mustSetPassword = false }
    return outcome
  }

  private func stageNew(_ kind: StageKind, _ secret: Data) -> SecretOutcome {
    guard settable(secret) else { return .weak }
    stage.stage(kind, secret)
    return .done
  }

  /// Keeps a backup password typed on the save page for the save that follows. Characters outside
  /// 7-bit ASCII arrive as nothing and, like a password the core would refuse, read as weak.
  private func stageBackup(_ secret: Data) -> SecretOutcome {
    guard !secret.isEmpty, core?.passphraseAcceptable(secret) == true else { return .weak }
    stage.stageConfirmed(.backup, secret)
    return .done
  }

  /// A page that staged a backup password is gone before the save used it.
  func discardStaged() {
    if stage.kind == .backup { stage.clear() }
  }

  private func confirmStaged(_ repeated: Data) -> SecretOutcome {
    var entry = repeated
    switch stage.confirm(&entry) {
    case .mismatch: return .mismatch
    case .nothingStaged: return .failed
    case let .matched(kind): return kind == .change ? commitChange() : .done
    }
  }

  private func commitChange() -> SecretOutcome {
    guard let open = session, let core, var next = stage.take(.change) else { return .failed }
    defer { wipe(&next) }
    // Only a session an old PIN opened changes its secret without the current one; the core checks that too.
    let outcome = flows.change(open, current: nil, newPassword: next, settable: core.passwordSettable)
    if outcome == .done { mustSetPassword = false }
    return outcome
  }

  /// A counted check that `password` opens the slot that is open now, changing nothing.
  private func confirmWithPassword(_ password: Data) -> SecretOutcome {
    guard let slot = session?.slot(), let core else { return .failed }
    return flows.verify(password, expected: slot, open: openWith(core))
  }

  private func eraseWithPassword(_ password: Data) -> SecretOutcome {
    guard let slot = session?.slot(), let core else { return .failed }
    let outcome = flows.verify(password, expected: slot, open: openWith(core))
    if outcome == .done {
      lock()
      storage.eraseEverything()
    }
    return outcome
  }

  // MARK: Leaving the app

  func onBackground() { marker.enteredBackground() }

  func onForeground() { marker.becameActive() }

  /// The device locked: the wallet locks whether or not a prompt was marked.
  func onDeviceLocked() {
    marker.deviceLocked()
    lock()
  }

  /// Marks a system prompt JavaScript is about to open as the app's own.
  func markOwnPrompt() { marker.mark() }

  /// How long ago a marked prompt opened, or nil when none is live.
  func ownPromptAgeMs() -> Int64? { marker.ageMillis() }

  // MARK: Biometrics

  func enrolBiometrics() async throws -> String {
    let open = try requireSession()
    let context = LAContext()
    var error: NSError?
    guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error) else {
      return "unavailable"
    }
    guard await askCurrentPassword(Copy.lockTitle) else { return "cancelled" }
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
    Keychain.delete(DeviceCapabilities.changedFlag)
    Keychain.delete(DeviceCapabilities.offByChangeFlag)
    return "enrolled"
  }

  private func randomBytes(_ count: Int) -> Data? {
    var bytes = [UInt8](repeating: 0, count: count)
    guard SecRandomCopyBytes(kSecRandomDefault, count, &bytes) == errSecSuccess else { return nil }
    defer { wipe(&bytes) }
    return Data(bytes)
  }

  /// Removes the one biometric enrolment for both personas, after the open persona's password; the
  /// other persona simply falls back to its password.
  func disableBiometrics() async throws -> String {
    _ = try requireSession()
    guard await askCurrentPassword(Copy.biometricDisableTitle) else { return "cancelled" }
    guard removeBiometricKey() else { return "failed" }
    // Cleared at once, so the missing key is not read later as a change in the enrolled biometrics.
    Keychain.delete(DeviceCapabilities.offByChangeFlag)
    return "disabled"
  }

  /// There is one biometric enrolment; replacing the whole blob with random bytes removes it.
  @discardableResult
  private func removeBiometricKey() -> Bool {
    guard var random = randomBytes(64) else { return false }
    defer { wipe(&random) }
    crypto.delete(.bio)
    if let sealed = try? crypto.seal(random, with: .bio) { try? storage.write(.bio, sealed) }
    Keychain.delete(DeviceCapabilities.biometricFlag)
    return true
  }

  // MARK: Password change and recovery phrase

  func changePassword() async throws -> String {
    let open = try requireSession()
    let core = try requireCore()
    guard var current = await askCurrentPasswordKept(Copy.passwordChangeTitle) else { return "cancelled" }
    defer { wipe(&current) }
    var notice: String?
    while true {
      guard var next = await askNewPassword(title: Copy.passwordChangeTitle, notice: notice) else { return "cancelled" }
      defer { wipe(&next) }
      switch flows.change(open, current: current, newPassword: next, settable: core.passwordSettable) {
      case .done:
        mustSetPassword = false
        return "changed"
      // A password that opens the other slot is refused in the same words as a weak one.
      case .differentRequired, .weak:
        notice = Copy.passwordDifferent
      default:
        return "failed"
      }
    }
  }

  func showRecoveryPhrase() async throws -> String {
    let open = try requireSession()
    let words = try lookup()
    var packed: Data?
    let accepted = await askSecret(SecretWindowSpec(title: Copy.passwordCurrent, label: Copy.passwordCurrent)) {
      [weak self] entered in
      guard let self else { return .retry(.message(Copy.passwordFailed)) }
      if let refused = self.beginAttempt() { return refused }
      do {
        packed = try open.revealSeed(password: entered, hardware: self.hardware)
        self.attempts.passwordSucceeded()
        return .accepted
      } catch let failure as KeyFailure where failure.code == .wrongPassword {
        return .retry(fieldState(for: self.flows.refusal(wrongPassword: true)))
      } catch {
        return .retry(.message(Copy.passwordFailed))
      }
    }
    guard accepted, var revealed = packed else { return "cancelled" }
    defer { wipe(&revealed) }
    if DeviceCapabilities.hasScreenLock() {
      let context = LAContext()
      let ok = (try? await context.evaluatePolicy(
        .deviceOwnerAuthentication, localizedReason: Copy.presenceTitle)) ?? false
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

  // MARK: Second password, backup file and restore

  /// The same steps and writes from either persona, so nothing here tells them apart.
  func setSecondPassword() async throws -> String {
    let open = try requireSession()
    let core = try requireCore()
    // A password a screen staged is dropped if the person backs out, so it never waits in memory.
    guard var current = await askCurrentPasswordKept(Copy.duressSecondTitle) else {
      stage.clear()
      return "cancelled"
    }
    defer { wipe(&current) }
    var notice: String?
    while true {
      var next: Data
      if let staged = stage.take(.second) {
        next = staged
      } else {
        guard
          let asked = await askNewPassword(
            title: Copy.duressSecondTitle, body: Copy.duressSecondBody, label: Copy.duressSecondLabel,
            repeatLabel: Copy.duressSecondRepeat, warning: Copy.duressSecondWarning, notice: notice)
        else { return "cancelled" }
        next = asked
      }
      defer { wipe(&next) }
      guard await holdAndPresence(Copy.duressHoldSet, action: Copy.duressSetAction) else { return "cancelled" }
      // The other persona has its own presence key; its public half is sealed into its slot.
      let other: SlotLetter = open.slot() == .a ? .b : .a
      var presence: Data?
      if DeviceCapabilities.hasScreenLock() {
        crypto.delete(.presence(other))
        do { try crypto.ensure(.presence(other)) } catch { return "failed" }
        presence = crypto.publicKey(.presence(other))
      }
      switch flows.sealOther(
        open, current: current, newPassword: next, presenceKey: presence, settable: core.passwordSettable)
      {
      case .done: return "set"
      case .differentRequired, .weak: notice = Copy.passwordDifferent
      default: return "failed"
      }
    }
  }

  func removeSecondPassword() async throws -> String {
    let open = try requireSession()
    guard var current = await askCurrentPasswordKept(Copy.duressSecondTitle) else { return "cancelled" }
    defer { wipe(&current) }
    guard await holdAndPresence(Copy.duressHoldRemove, action: Copy.duressRemoveAction) else { return "cancelled" }
    return flows.clearOther(open, current: current) == .done ? "removed" : "failed"
  }

  /// A hold that cannot be done by accident, then the phone's own lock where there is one.
  private func holdAndPresence(_ holdLabel: String, action actionLabel: String) async -> Bool {
    let held = await presenter.run(cancelValue: HoldOutcome.cancelled) { finish in
      HoldWindowView(
        title: Copy.duressSecondTitle, message: Copy.duressSecondBody, warning: Copy.duressSecondWarning,
        holdLabel: holdLabel, actionLabel: actionLabel, finish: finish)
    }
    guard held == .confirmed else { return false }
    guard DeviceCapabilities.hasScreenLock() else { return true }
    return (try? await LAContext().evaluatePolicy(.deviceOwnerAuthentication, localizedReason: holdLabel)) ?? false
  }

  /// Create and confirm a backup password. `notice` explains why the previous one was refused.
  private func askNewPassphrase(_ core: KeyCore, notice: String?) async -> Data? {
    let held = SecretStage()
    let spec = SecretWindowSpec(
      title: Copy.backupTitle, body: Copy.backupBody, label: Copy.passwordLabel, submitLabel: .next,
      encoding: .ascii, notice: notice)
    let accepted = await askSecret(spec, counted: false) { entered in
      if held.kind == nil {
        guard core.passphraseAcceptable(entered) else { return .retry(.message(Copy.backupWeak)) }
        held.stage(.new, entered)
        return .next(label: Copy.passwordRepeat, notice: nil)
      }
      var repeated = entered
      if case .matched = held.confirm(&repeated) { return .accepted }
      held.clear()
      return .next(label: Copy.passwordLabel, notice: Copy.backupMismatch)
    }
    guard accepted else {
      held.clear()
      return nil
    }
    return held.take(.new)
  }

  func sealBackup() async throws -> [String: Any] {
    let core = try requireCore()
    let open = try requireSession()
    // Refused before any passphrase is asked for when the stored list cannot be read.
    guard (try? wallets().backupList()) != nil else { return ["status": "failed", "reason": "internal"] }
    var notice: String?
    while true {
      // The save page stages the password; a window asks only when nothing was staged or a retry is needed.
      var chosen = stage.take(.backup)
      if chosen == nil { chosen = await askNewPassphrase(core, notice: notice) }
      guard var passphrase = chosen else {
        return ["status": "cancelled"]
      }
      defer { wipe(&passphrase) }
      do {
        let params = try core.calibrateBackupKdf()
        let slot = open.slot()
        guard let store = try storage.read(slot == .a ? .storeA : .storeB) else { throw SignerError.notProvisioned }
        try attempts.ensureOpen()
        // The existing file goes in whenever there is one; the core refuses a second new file.
        let written = try open.backupSeal(
          passphrase: passphrase, params: params, file: try storage.read(.backup), store: store,
          wallets: try wallets().backupList(), hardware: hardware)
        // The file goes first: a kill between the two leaves a slot that is a step behind a file
        // it can still open, never the reverse.
        let slotName: VaultStorage.Name = slot == .a ? .slotA : .slotB
        try storage.update([.backup: written.file, slotName: written.slotBlob])
        markBackedUp()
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

  func restoreBackup() async throws -> [String: Any] {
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
    let spec = SecretWindowSpec(
      title: Copy.restoreTitle, body: Copy.restoreBody, label: Copy.passwordLabel, encoding: .ascii)
    let accepted = await askSecret(spec, counted: false) { entered in
      do {
        opened = try core.openBackup(file: file, passphrase: entered)
        return .accepted
      } catch let failure as BackupFailure where failure.code == .unreadable {
        // A wrong password, a damaged file and a file that is no backup look alike by design.
        return .retry(.message(Copy.restoreWrong))
      } catch let failure as BackupFailure {
        memoryShort = failure.code == .insufficientMemory
        return .accepted
      } catch {
        return .retry(.message(Copy.restoreWrong))
      }
    }
    guard accepted else { return ["status": "cancelled"] }
    guard let restoring = opened else {
      return ["status": "failed", "reason": memoryShort ? "memory" : "internal"]
    }
    guard var password = await newPassword() else { return ["status": "cancelled"] }
    defer { wipe(&password) }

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
      var blobs = try core.restore(
        backup: restoring, password: password, params: params, presenceKeyA: presenceA, presenceKeyB: presenceB,
        hardware: hardware)
      // The restored names go into the store written with the keys, or the restore fails: they never wait in memory.
      if let list = restoring.walletList() {
        let open = try core.unlock(password: password, slotA: blobs.slotA, slotB: blobs.slotB, hardware: hardware)
        guard open.slot() == .a else { throw SignerError.invalid }
        let sealed = try RestoredWallets.seal(
          sealedStore: blobs.storeA, restored: list, emptyBook: core.book.empty(),
          open: open.storeOpen, createList: { book, restored in try open.walletListCreate(book: book, restored: restored).list },
          seal: open.storeSeal)
        blobs = Provisioned(
          slotA: blobs.slotA, slotB: blobs.slotB, storeA: sealed, storeB: blobs.storeB, installSalt: blobs.installSalt,
          filter: blobs.filter)
      }
      try storage.saveProvisioned(blobs, backupFile: file)
      try attempts.initialize()
      adopt(try core.unlock(password: password, slotA: blobs.slotA, slotB: blobs.slotB, hardware: hardware))
      return ["status": "restored"]
    } catch {
      let reason = failureReason(error)
      return ["status": "failed", "reason": reason == "memory" ? "memory" : "internal"]
    }
  }

  // MARK: Persona data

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
    guard var merged = try? BookSection.carryOver(stored: stored, incoming: incoming) else { throw SignerError.invalid }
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
    guard var previous = Data(base64Encoded: BookSection.inserts(document)) else { throw SignerError.invalid }
    defer { wipe(&previous) }
    let own = entries.compactMap { entry -> FilterEntry? in
      guard let chainId = entry["chainId"] as? String, let address = entry["address"] as? String
      else { return nil }
      return FilterEntry(chainId: chainId, address: address)
    }
    var inserts = try requireAlerts().updateFilter(session: open, previousInserts: previous, own: own)
    defer { wipe(&inserts) }
    let book: Data
    switch BookSection.read(document) {
    case let .book(stored): book = stored
    case .nothing: book = try requireCore().book.empty()
    // The inserts of a persona whose record has not converted stay where the record keeps them.
    case .record, .unreadable: throw SignerError.invalid
    }
    guard var updated = try? BookSection.write(document, book: book, inserts: inserts.base64EncodedString()) else {
      throw SignerError.invalid
    }
    defer { wipe(&updated) }
    try storage.update([storeName: try open.storeSeal(updated)])
  }

  func decoyAddress(index: Int) throws -> String {
    guard index >= 0 && index < 0x8000_0000 else { throw SignerError.invalid }
    return try requireSession().decoyAddress(UInt32(index))
  }

  // MARK: The pairing book and the vaults this phone recognises

  private var books: BookFlow?

  /// The release request a guardian read last; only its ticket can be answered, once.
  private var ticket: ReleaseTicket?

  private static let notPaired = "safe_not_paired"
  private static let replacementAttempts = "replacement_attempts"
  private static let balanceTooLow = "balance_too_low"
  private static let guardianKeys = 64

  private func slotName(_ slot: SlotLetter) -> VaultStorage.Name { slot == .a ? .slotA : .slotB }

  /// The open persona's book, read from its sealed document. A section from before the book that has not converted,
  /// or one that cannot be read, is no book: every pairing step then fails instead of starting from an empty one.
  private func bookStore(_ open: CoreSession) throws -> BookStore {
    SessionBookStore(open, storage: storage, core: try requireCore().book)
  }

  private func bookFlow() throws -> BookFlow {
    guard let open = session, let core else { throw PairFailure(code: .locked) }
    if let books { return books }
    let flow = BookFlow(core: core.book, session: open, store: try bookStore(open))
    books = flow
    return flow
  }

  private func releaseFlow() throws -> ReleaseFlow {
    guard let open = session, let core else { throw PairFailure(code: .locked) }
    return ReleaseFlow(core: core.book, session: open, store: try bookStore(open))
  }

  /// Runs once a persona opens. A slot from an older version gets its guardian entropy and a section from before the
  /// book is converted, both in one sealed write. A record that does not convert stays as it is, and `bookHealth`
  /// says so; it is never replaced by an empty book.
  private func migrate(_ open: CoreSession, _ core: KeyCore) throws {
    let migrated = try open.migratedSlot()
    var document = try openOwnStore(open)
    defer { wipe(&document) }
    var converted: Data?
    switch BookSection.read(document) {
    case .book, .unreadable:
      break
    case .nothing:
      converted = try BookSection.write(document, book: core.book.empty(), inserts: "")
    case let .record(json):
      // A throwaway list names the accounts this persona can use; every persona derives the same number of them.
      let accounts = try open.ownerAccountAddresses()
      do {
        converted = try BookSection.write(
          document, book: try core.book.fromRecordJson(json, accounts: accounts), inserts: BookSection.inserts(document))
      } catch is BookFailure {
        converted = nil
      }
    }
    // The list is made in the same sealed write as the book, once, at a persona's first open.
    let withList = try withNewWalletList(open, converted ?? document)
    var next = withList ?? converted
    defer { next?.wipeInPlace() }
    if migrated == nil && next == nil { return }
    let store = try open.storeSeal(next ?? document)
    let slot = open.slot()
    if let migrated {
      try storage.update([slotName(slot): migrated, .store(of: slot): store])
    } else {
      try storage.update([.store(of: slot): store])
    }
  }

  /// `document` with a fresh wallet list when it has a readable book and no list yet; nil when nothing is to be added.
  private func withNewWalletList(_ open: CoreSession, _ document: Data) throws -> Data? {
    guard BookSection.wallets(document) == .absent, case let .book(book) = BookSection.read(document) else { return nil }
    guard let created = try? open.walletListCreate(book: book, restored: nil) else { return nil }
    return try BookSection.write(document, book: book, inserts: BookSection.inserts(document), wallets: created.list)
  }

  /// Opens `open` as the session and brings its stored state up to date.
  private func adopt(_ open: CoreSession) {
    session = open
    guard let core else { return }
    // An unlock is not undone by a migration that could not be written; it runs again at the next unlock.
    try? migrate(open, core)
    guard let storageForList = try? SessionWalletStorage(open, storage: storage, core: core.book) else { return }
    let book = WalletBook(
      core: core.wallets, session: open, storage: storageForList, owners: { [weak self] in self?.ownerAccounts() ?? [] },
      onChanged: { [weak self] dropped in self?.onWalletsChanged(dropped) })
    walletBook = book
    // The list is read again at the next unlock; until then the wallets call reports it unreadable.
    try? book.open()
  }

  /// "ok", or "conversion_failed" while a record from before the book has not converted.
  func bookHealth() throws -> String {
    var document = try openOwnStore(try requireSession())
    defer { wipe(&document) }
    switch BookSection.read(document) {
    case .book, .nothing: return "ok"
    case .record, .unreadable: return "conversion_failed"
    }
  }

  /// What the book says this persona is paired with. Public data only.
  func pairings() throws -> BookView { try bookFlow().view() }

  func walletOfAccount(_ index: UInt32) -> UInt32? { walletBook?.walletOfAccount(index) }

  /// `[0]` when wallet account 0 is kept as the guardian key of an older guardian install.
  func reservedAccounts() throws -> [Int] { try requireSession().reservesAccountZero() ? [0] : [] }

  func vaultLimits() throws -> (owned: Int, guarded: Int) {
    let book = try requireCore().book
    return (book.maxOwnedVaults(), book.maxGuardedVaults())
  }

  /// Every read of one chain's vault cycle: always the same number of slots, pads where the book has no vault.
  func slotPlan(chainId: UInt64) throws -> SlotPlanData {
    let open = try requireSession()
    let book = try bookStore(open).read()
    do {
      return try requireCore().book.slotPlan(book, chainId: chainId)
    } catch let failure as BookFailure {
      throw failure.asPairFailure()
    }
  }

  /// The 64 guardian key addresses, whose nonces and balances the app reads before a guardian pairing.
  func guardianKeyAddresses() throws -> [String] {
    let open = try requireSession()
    return try (0..<Self.guardianKeys).map { try open.guardianAddress(.tree(index: $0)) }
  }

  func pairBeginMain(wallet: UInt32, label: String, ownerName: String, settings: PairingSettings) throws {
    let list: Data
    do { list = try wallets().storedList() } catch { throw PairFailure(code: .notAvailable) }
    try bookFlow().beginMain(wallets: list, wallet: wallet, label: label, ownerName: ownerName, settings: settings)
  }

  /// Guardian side. The guardian words are shown and checked first if they never were, because a guardian whose
  /// words are lost cannot stop a withdrawal from a new phone. Returns false when the user left the words window.
  func pairBeginGuardian(label: String, usedOnChain: [Bool]) async throws -> Bool {
    if !(try guardianWordsChecked()) {
      guard try await showGuardianWords() == "checked" else { return false }
    }
    try bookFlow().beginGuardian(label: label, usedOnChain: usedOnChain)
    return true
  }

  /// Owner: pairs the guardian that is to take over a vault, with the terms of the pairing that holds it.
  func pairBeginReplacement(vault: VaultKey, label: String) throws {
    try bookFlow().beginReplacement(vault, label: label, wallets: walletLookup)
  }

  func pairFrames() throws -> [String] { try bookFlow().frames() }

  func pairAccept(_ parts: [String]) throws { try bookFlow().accept(parts) }

  /// Shows the six digits in a native window and returns the new pairing's id once the user says they match. The
  /// digits never reach JavaScript, and neither does a way to confirm: only a tap in the window can.
  func pairCompare() async throws -> Data? {
    try await bookFlow().compare { [presenter] digits in
      // Locking while the digits are up closes the window, which counts as "different".
      await presenter.run(cancelValue: CompareOutcome.differ) { finish in
        PairCompareView(digits: digits, finish: finish)
      } == .match
    }
  }

  func pairPlan(pairing: Data, salt: Data) throws -> [String] { try bookFlow().plan(pairing: pairing, salt: salt) }

  func pairJoin(pairing: Data, parts: [String]) throws -> VaultPin {
    try bookFlow().join(pairing: pairing, parts: parts)
  }

  func pairJoinMoved(pairing: Data, parts: [String], snapshot: [Data]) throws -> VaultPin {
    try bookFlow().joinMoved(pairing: pairing, parts: parts, reads: snapshot)
  }

  /// Owner: hands a vault whose guardian was just replaced to the new guardian.
  func pairMove(vault: VaultKey) throws -> [String] { try bookFlow().moveFrame(vault) }

  /// Guardian: shows a vault this phone guards as a code the owner can scan again.
  func pairVaultCode(vault: VaultKey) throws -> [String] { try bookFlow().vaultCode(vault) }

  func pairCancel() { books?.cancel() }

  // A transaction both owners sign, handed between the paired phones -------------------------------

  /// Owner: the frame that asks the guardian to co-sign `tx`, carrying this phone's own signature.
  func pairRelease(chainId: UInt64, tx: SafeTxData, ownerSignature: Data) throws -> [String] {
    try releaseFlow().request(chainId: chainId, tx: tx, ownerSignature: ownerSignature)
  }

  /// Owner: the guardian's signature over `tx`, if the frame is for exactly that transaction.
  func pairReleaseAccept(chainId: UInt64, tx: SafeTxData, _ parts: [String]) throws -> Data {
    try releaseFlow().accept(chainId: chainId, tx: tx, parts)
  }

  /// Guardian: reads a request and keeps its ticket here; the app gets what the request asks for.
  func pairReleaseRead(_ parts: [String]) throws -> ReleaseTicket {
    let read = try releaseFlow().read(parts)
    ticket?.close()
    ticket = read
    return read
  }

  /// Guardian: signs the release it read last, after the user confirms it in the signing sheet, and returns the
  /// frame that carries the signature back. `replace` is set when the release replaces this guardian; the core
  /// rebuilds it.
  func pairReleaseApprove(vault: VaultKey, replace: ReplaceGuardianData?) async -> GuardianSigning {
    guard let open = session, let core, let read = ticket else { return .failed }
    guard read.vault.chainId == vault.chainId, read.vault.safe.lowercased() == vault.safe.lowercased() else {
      return .failed
    }
    guard let store = try? bookStore(open), let book = try? store.read() else { return .failed }
    let rebuilt: ReplaceGuardianData?
    do {
      rebuilt = try replace.map {
        try PairingRules.replaceable($0, chainId: vault.chainId, view: try core.book.view(book))
      }
    } catch {
      return .blocked([Self.notPaired])
    }
    let request: GuardianRequest
    do {
      request = try open.guardianRelease(book: book, ticket: read, chainId: vault.chainId, replace: rebuilt)
    } catch {
      return .failed
    }
    defer { request.close() }
    let result = await guardianSheet(open, book, request)
    guard case let .signed(signed) = result else { return result }
    var signature = signed
    defer { wipe(&signature) }
    // The pin the vault takes once the replacement runs is staged before the answer leaves this phone.
    if let rebuilt {
      do {
        let after = try open.replacement(chainId: vault.chainId, rebuilt).after
        try bookFlow().stageReplacement(
          VaultPin(
            role: .guardian, chainId: vault.chainId, safe: after.safe, delay: after.delay, canceller: after.canceller,
            guardian: after.guardian, owner: after.owner),
          safeNonce: rebuilt.safeNonce)
      } catch let refused as PairFailure {
        return .blocked([refused.code == .attemptsExhausted ? Self.replacementAttempts : Self.notPaired])
      } catch {
        return .blocked([Self.notPaired])
      }
    }
    do {
      let parts = try releaseFlow().answer(read, signature: signature)
      ticket = nil
      read.close()
      return .answered(parts)
    } catch {
      return .failed
    }
  }

  /// The two Delay reads a cancel is built from, for a vault this persona guards.
  func guardianCancelReads(vault: VaultKey) throws -> [ChainCallData] {
    let open = try requireSession()
    let book = try bookStore(open).read()
    do {
      return try requireCore().book.delayNonceReads(book, vault: vault)
    } catch let failure as BookFailure {
      throw failure.asPairFailure()
    }
  }

  /// Guardian: stops every queued withdrawal of `vault` up to `newTxNonce`. The core checks the number against the
  /// Delay's own counters in `reads` and builds the transaction from the pin; the app gives only the fees.
  func guardianCancel(vault: VaultKey, newTxNonce: String, reads: DelayReadsData, fee: FeeFields) async
    -> GuardianSigning
  {
    await guardianTransaction { open, book in
      try open.guardianCancel(book: book, vault: vault, newTxNonce: newTxNonce, reads: reads, fee: fee)
    }
  }

  /// Guardian: the guardian address's balance, less the fee, to wallet account `toAccount` of this persona.
  func guardianSweep(vault: VaultKey, toWallet: UInt32, balance: String, fee: FeeFields) async -> GuardianSigning {
    // The core refuses a wallet that is not a signing derived one, including account 0 while it guards.
    guard let list = try? wallets().storedList() else { return .failed }
    return await guardianTransaction { open, book in
      try open.guardianSweep(book: book, vault: vault, wallets: list, toWallet: toWallet, balance: balance, fee: fee)
    }
  }

  private func guardianTransaction(_ build: (CoreSession, Data) throws -> GuardianRequest) async -> GuardianSigning {
    guard let open = session, let store = try? bookStore(open), let book = try? store.read() else { return .failed }
    let request: GuardianRequest
    do {
      request = try build(open, book)
    } catch let failure as GuardianFailure {
      switch failure.code {
      case .notPaired: return .blocked([Self.notPaired])
      case .nonceOutOfRange: return .stale
      case .balanceTooLow: return .blocked([Self.balanceTooLow])
      default: return .failed
      }
    } catch {
      return .failed
    }
    defer { request.close() }
    return await guardianSheet(open, book, request)
  }

  /// The signing sheet for a guardian request, confirmed with the password as every vault change is.
  private func guardianSheet(_ open: CoreSession, _ book: Data, _ request: GuardianRequest) async -> GuardianSigning {
    let context = ContextData(requester: .wallet, clientCautions: [], assets: [], head: nil, l1FeeEstimate: nil)
    let prepared: Prepared
    do {
      prepared = try open.guardianPrepare(request: request, verdicts: [], context: context)
    } catch let failure as SignFailure {
      return failure.code == .refused || failure.code == .blocked ? .blocked(failure.reasons) : .failed
    } catch {
      return .failed
    }
    if prepared.outcome == .blocked { return .blocked(prepared.sheet.codes) }
    var signature: Data?
    var stale = false
    var blocked: [String]?
    let signed = await presenter.run(cancelValue: false) { finish in
      ConfirmationSheetView(
        model: ConfirmationSheetModel(
          prepared: prepared, reverted: false,
          confirm: { [weak self] in
            guard let self else { return .failed }
            switch await self.confirmGuardian(open, book, request, context, prepared) {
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
    if signed, let signature { return .signed(signature) }
    if let blocked { return .blocked(blocked) }
    return stale ? .stale : .rejected
  }

  /// A guardian request is always confirmed with the password; the core refuses presence alone for it.
  private func confirmGuardian(
    _ open: CoreSession, _ book: Data, _ request: GuardianRequest, _ context: ContextData, _ prepared: Prepared
  ) async -> SignAttempt {
    var signature: Data?
    var stale = false
    var blocked: [String]?
    let spec = SecretWindowSpec(
      title: Copy.passwordGuardedTitle, body: Copy.passwordGuardedBody, label: Copy.passwordCurrent,
      purpose: .signFallback)
    let accepted = await askSecret(spec) { [weak self] entered in
      guard let self else { return .retry(.message(Copy.passwordFailed)) }
      if let refused = self.beginAttempt() { return refused }
      do {
        signature = try open.guardianSign(
          book: book, request: request, verdicts: [], context: context, confirmDigest: prepared.confirmDigest,
          confirmation: .password(entered), hardware: self.hardware)
        self.attempts.passwordSucceeded()
        return .accepted
      } catch let failure as SignFailure {
        switch failure.code {
        case .confirmationInvalid:
          // The core says the same thing for a wrong password and a changed sheet; rebuilding tells them apart.
          if let again = try? open.guardianPrepare(request: request, verdicts: [], context: context),
            again.confirmDigest != prepared.confirmDigest
          {
            stale = true
            return .accepted
          }
          return .retry(fieldState(for: self.flows.refusal(wrongPassword: true)))
        case .refused, .blocked:
          blocked = failure.reasons
          return .accepted
        default:
          return .retry(.message(Copy.passwordFailed))
        }
      } catch {
        return .retry(.message(Copy.passwordFailed))
      }
    }
    if !accepted { return .cancelled }
    if let blocked { return .blocked(blocked) }
    if stale { return .stale }
    return signature.map(SignAttempt.signed) ?? .failed
  }

  /// The app's reads show this vault as pinned and the core agrees: its provisional pin becomes permanent.
  func pairVerified(vault: VaultKey, snapshot: [Data]) throws { try bookFlow().verified(vault, reads: snapshot) }

  /// The app's reads show one of the staged replacements of this vault and the core agrees: it is applied.
  func pairReplaced(vault: VaultKey, snapshot: [Data]) throws { try bookFlow().replaced(vault, reads: snapshot) }

  /// A vault found again from the seed is pinned, so the core applies its vault rules to it. The user vouches for the
  /// other key in a native window the app cannot answer, unless a pairing in the book vouches for it already.
  func pairRecover(vault: RecoveredVaultData, snapshot: [Data]) async throws -> Bool {
    let other = vault.role == .owner ? vault.config.guardian : vault.config.owner
    let words: ConfirmGuardianView.Words = vault.role == .owner ? .guardian : .owner
    // The resealed slot waits for the one write that also stores the book and the list that goes with it.
    var resealed: Data?
    return try await bookFlow().recovered(
      vault, reads: snapshot, other: other, keepSlot: { slot in resealed = slot },
      commit: { [self] book in try commitRecovered(vault, book, resealed: resealed) }
    ) { [self] address in
      await askAbout(address, words)
    }
  }

  /// Stores a recovered vault's book with its wallet list in one write; a full list refuses the owner's recovery.
  private func commitRecovered(_ vault: RecoveredVaultData, _ book: Data, resealed: Data?) throws {
    do {
      try wallets().recovered(book: book, ownerIndex: vault.role == .owner ? vault.account : nil, slotBlob: resealed)
    } catch let failure as WalletFailure {
      switch failure.code {
      case .full: throw PairFailure(code: .walletsFull)
      // Without a readable list there is none to keep in step, so the book is stored as before.
      case .unreadable:
        if vault.role == .owner { throw PairFailure(code: .notAvailable) }
        if let resealed { try keepResealedSlot(resealed) }
        try bookStore(try requireSession()).write(book)
      default: throw PairFailure(code: .internal)
      }
    }
  }

  /// Drops a vault after the dialog, and after the password while this phone still guards it.
  func pairForget(vault: VaultKey) async throws -> Bool {
    try await bookFlow().forgotten(
      vault,
      confirm: { [self] stillGuarding in await askAbout(vault.safe, stillGuarding ? .forget : .remove) },
      authorize: { [self] in
        guard session != nil else { return false }
        return await askCurrentPassword(Copy.passwordForgetTitle)
      })
  }

  /// A native window the app cannot answer. Locking while it is up closes it, which counts as "no".
  private func askAbout(_ address: String, _ words: ConfirmGuardianView.Words) async -> Bool {
    await presenter.run(cancelValue: GuardianOutcome.decline) { finish in
      ConfirmGuardianView(guardian: address, words: words, finish: finish)
    } == .confirm
  }

  /// The setup failed: its unchecked pin and plan salt go, so the next attempt needs a new plan.
  func pairAbandon() async throws {
    try await bookFlow().abandon(confirm: { [self] safe in await askAbout(safe, .abandon) })
  }

  // MARK: Wallets

  private func wallets() throws -> WalletBook {
    guard let walletBook else { throw WalletFailure(code: .locked) }
    return walletBook
  }

  /// Signing needs the list the stored one resolves to; one that cannot be had is a signing failure, not a crash.
  private func signingList() throws -> Data {
    do { return try wallets().signingList() } catch { throw SignFailure(code: .locked) }
  }

  private func ownerAccounts() -> Set<UInt32> { (try? bookFlow().ownerAccounts()) ?? [] }

  private lazy var walletLookup = SessionWalletLookup { [weak self] in try self?.wallets() }

  /// The list is marked as backed up only when it is the stored one; a backup of the in-memory list marks nothing.
  private func markBackedUp() {
    // Nothing stored to mark, or the reminder stays until the next backup; the backup itself is written.
    try? wallets().markBackedUp()
  }

  func walletsResult() -> WalletsResult { walletBook?.result() ?? .locked }

  func walletAddressesForRefresh() throws -> [String] { try wallets().addressesForRefresh() }

  func walletDiscoveryAddresses() throws -> [String]? { try wallets().discoveryAddresses() }

  func checkWalletName(_ name: String, renaming: UInt32?) throws -> String {
    try wallets().checkName(name, renaming: renaming)
  }

  func addWallet(_ name: String) throws -> WalletRow { try wallets().add(name) }

  func addWatchWallet(address: String, name: String) throws -> WalletRow {
    try wallets().addWatch(address: address, name: name)
  }

  func renameWallet(_ id: UInt32, name: String) throws { try wallets().rename(id, name: name) }

  func discoverWallets(addresses: [String], activity: [Bool]) throws -> [WalletRow] {
    try wallets().discover(addresses: addresses, activity: activity)
  }

  /// Removes a wallet. An imported one asks for the password first, in a native window; cancelling there changes
  /// nothing. Returns the wire status.
  func removeWallet(_ id: UInt32, pending: Bool) async -> String {
    guard session != nil else { return "locked" }
    if pending { return "pending" }
    guard case let .ok(overview) = walletsResult() else {
      if case .unreadable = walletsResult() { return "unreadable" }
      return "locked"
    }
    guard let row = overview.wallets.first(where: { $0.entry.id == id }) else { return "unknown" }
    var password: Data?
    defer { if var kept = password { wipe(&kept) } }
    if case .imported = row.entry.kind {
      guard let entered = await askCurrentPasswordKept(Copy.passwordRemoveWalletTitle) else { return "cancelled" }
      password = entered
    }
    do {
      try wallets().remove(id, password: password, hardware: hardware)
      onWalletsChanged([])
      return "removed"
    } catch let failure as WalletFailure {
      switch failure.code {
      case .ownsVault: return "owns_vault"
      case .lastDerived: return "last_derived"
      case .unknownWallet: return "unknown"
      case .unreadable: return "unreadable"
      case .locked: return "locked"
      default: return "failed"
      }
    } catch {
      return "failed"
    }
  }

  // A key being imported waits here, in native memory only, between the key window and the name.

  private struct ImportHold {
    let handle: String
    var key: Data
    let address: String
  }

  private var importHold: ImportHold?
  private var importExpiry: Task<Void, Never>?
  private static let importHoldSeconds: UInt64 = 5 * 60

  private func discardImport() {
    // Wiped where it is stored: a `var` copy of the struct would wipe the copy and leave the held key intact.
    importHold?.key.wipeInPlace()
    importHold = nil
    importExpiry?.cancel()
    importExpiry = nil
  }

  /// Opens the key window, checks what was typed with the core and keeps the key for `importKeyCommit`.
  /// Returns the wire status and, when ready, the handle and the address.
  func importKeyBegin() async -> (status: String, handle: String?, address: String?) {
    discardImport()
    guard session != nil else { return ("locked", nil, nil) }
    do {
      let book = try wallets()
      if book.full() { return ("full", nil, nil) }
      _ = try book.storedList()
    } catch let failure as WalletFailure {
      return (failure.code == .locked ? "locked" : "failed", nil, nil)
    } catch {
      return ("failed", nil, nil)
    }
    // Adding a key is a sensitive act, so the password is asked before the key window opens.
    guard await askCurrentPassword(Copy.passwordImportKeyTitle) else { return ("cancelled", nil, nil) }
    let shown = ShownWallet()
    let outcome = await presenter.run(cancelValue: ImportKeyOutcome.cancelled) { [self] finish in
      ImportKeyView(
        rules: self,
        preview: { [self] typed in
          switch checkKey(typed) {
          case .valid(var key, let address):
            wipe(&key)
            shown.address = address
            return .wallet(address)
          case let .refused(status):
            switch status {
            case "invalid": return .incomplete
            case "key_held": return .refusal(Copy.importKeyHeld)
            default: return .end(status)
            }
          }
        },
        submit: { [self] typed in holdKey(typed, shown: shown) },
        finish: finish)
    }
    UIPasteboard.general.items = []
    return (outcome.status, outcome.handle, outcome.address)
  }

  /// The address the key window last showed, so the Import press is only taken for that wallet.
  private final class ShownWallet {
    var address: String?
  }

  private enum KeyCheck {
    /// The key bytes belong to the caller, who wipes them.
    case valid(key: Data, address: String)
    case refused(String)
  }

  private func checkKey(_ typed: Data) -> KeyCheck {
    guard var key = ImportKeyText.parse(typed) else { return .refused("invalid") }
    do {
      let address = try wallets().previewImport(key)
      return .valid(key: key, address: address)
    } catch let failure as WalletFailure {
      wipe(&key)
      switch failure.code {
      case .invalidKey: return .refused("invalid")
      case .keyHeld: return .refused("key_held")
      case .watchExists: return .refused("watch_exists")
      case .full: return .refused("full")
      case .locked: return .refused("locked")
      default: return .refused("failed")
      }
    } catch {
      wipe(&key)
      return .refused("failed")
    }
  }

  /// Keeps the key for `importKeyCommit` when the Import press is for the wallet the window showed; nil when it is not,
  /// so the window starts over.
  private func holdKey(_ typed: Data, shown: ShownWallet) -> ImportKeyOutcome? {
    switch checkKey(typed) {
    case let .refused(status):
      return ImportKeyOutcome(status: status)
    case .valid(var key, let address):
      guard address == shown.address else {
        wipe(&key)
        return nil
      }
      var random = [UInt8](repeating: 0, count: 16)
      guard SecRandomCopyBytes(kSecRandomDefault, random.count, &random) == errSecSuccess else {
        wipe(&key)
        return ImportKeyOutcome(status: "failed")
      }
      let handle = random.map { String(format: "%02x", $0) }.joined()
      importHold = ImportHold(handle: handle, key: key, address: address)
      importExpiry = Task { [weak self] in
        try? await Task.sleep(nanoseconds: Self.importHoldSeconds * 1_000_000_000)
        if !Task.isCancelled { self?.discardImport() }
      }
      return ImportKeyOutcome(status: "ready", handle: handle, address: address)
    }
  }

  /// Stores the held key as a wallet named `name`; nil when the handle is not the held one. A name the core refuses
  /// keeps the key for another try.
  func importKeyCommit(handle: String, name: String) throws -> WalletRow? {
    guard let held = importHold, Self.sameText(held.handle, handle) else { return nil }
    do {
      let row = try wallets().import(held.key, name: name)
      discardImport()
      return row
    } catch let failure as WalletFailure {
      let nameFailures: Set<WalletFailureCode> = [.nameEmpty, .nameTooLong, .nameAddressLike, .nameTaken]
      if !nameFailures.contains(failure.code) { discardImport() }
      throw failure
    }
  }

  func importKeyDiscard(handle: String) {
    if let held = importHold, Self.sameText(held.handle, handle) { discardImport() }
  }

  private static func sameText(_ left: String, _ right: String) -> Bool {
    let a = Array(left.utf8)
    let b = Array(right.utf8)
    guard a.count == b.count else { return false }
    var difference: UInt8 = 0
    for index in a.indices { difference |= a[index] ^ b[index] }
    return difference == 0
  }

  // MARK: Guardian words

  func guardianWordsChecked() throws -> Bool {
    var document = try openOwnStore(try requireSession())
    defer { wipe(&document) }
    return BookSection.guardianWordsChecked(document)
  }

  /// The guardian words, after the password and the device's own check, in the same capture-blocked window as the
  /// wallet words, with the three-word check offered. A passed check is kept in the sealed section.
  func showGuardianWords() async throws -> String { try await guardianWords(showWords: true) }

  /// The same password and presence, then only the three-word check, without the words on screen. A passed
  /// check is kept in the sealed section like one after showing.
  func checkGuardianWords() async throws -> String { try await guardianWords(showWords: false) }

  private func guardianWords(showWords: Bool) async throws -> String {
    let open = try requireSession()
    let words = try lookup()
    var text: Data?
    let accepted = await askSecret(
      SecretWindowSpec(title: Copy.passwordGuardianWordsTitle, label: Copy.passwordCurrent)
    ) { [weak self] entered in
      guard let self else { return .retry(.message(Copy.passwordFailed)) }
      if let refused = self.beginAttempt() { return refused }
      do {
        text = try open.revealGuardianWords(password: entered, hardware: self.hardware)
        self.attempts.passwordSucceeded()
        return .accepted
      } catch let failure as KeyFailure where failure.code == .wrongPassword {
        return .retry(fieldState(for: self.flows.refusal(wrongPassword: true)))
      } catch {
        return .retry(.message(Copy.passwordFailed))
      }
    }
    guard accepted, var revealed = text else { return "cancelled" }
    defer { wipe(&revealed) }
    if DeviceCapabilities.hasScreenLock() {
      let ok = (try? await LAContext().evaluatePolicy(
        .deviceOwnerAuthentication, localizedReason: Copy.presenceTitle)) ?? false
      if !ok { return "cancelled" }
    }
    guard var phrase = SeedWords.fromText(revealed, lookup: words) else { return "failed" }
    defer { phrase = Array(repeating: 0, count: phrase.count) }
    let shown = phrase
    if !showWords {
      let result = await presenter.run(cancelValue: SeedCheckOutcome.dismissed) { finish in
        WordCheckView(phrase: shown, lookup: words, finish: finish)
      }
      switch result {
      case .passed:
        do { try markGuardianWordsChecked(open) } catch { return "failed" }
        return "checked"
      case .failed: return "failed"
      case .dismissed: return "cancelled"
      }
    }
    var checked = false
    var next: SeedRevealOutcome
    repeat {
      next = await presenter.run(cancelValue: SeedRevealOutcome.dismissed) { finish in
        SeedRevealView(
          indices: shown, lookup: words, doneTitle: Copy.done, offerCheck: true, expiresAfter: 60, finish: finish)
      }
      if next == .checkRequested {
        let result = await presenter.run(cancelValue: SeedCheckOutcome.dismissed) { finish in
          WordCheckView(phrase: shown, lookup: words, finish: finish)
        }
        if result == .passed { checked = true }
      }
    } while next == .checkRequested && !checked
    if checked {
      do { try markGuardianWordsChecked(open) } catch { return "failed" }
      return "checked"
    }
    return next == .done ? "done" : "cancelled"
  }

  private func markGuardianWordsChecked(_ open: CoreSession) throws {
    var document = try openOwnStore(open)
    defer { wipe(&document) }
    do {
      var marked = try BookSection.markGuardianWordsChecked(document, unixSeconds: Int64(Date().timeIntervalSince1970))
      defer { wipe(&marked) }
      try storage.update([storeName: try open.storeSeal(marked)])
    } catch is UnreadableDocument {
      // A section from before the book keeps no check; the words are asked for again next time.
    }
  }

  /// Replaces this persona's guardian words with ones the user types into the native word picker. Refused while the
  /// book has a guardian pairing or pin keyed by the current words, one waiting for its vault or forgotten included,
  /// because that key would change under it.
  func restoreGuardianWords() async throws -> String {
    let open = try requireSession()
    let core = try requireCore()
    let words = try lookup()
    guard let store = try? bookStore(open), let book = try? store.read() else { return "failed" }
    let name = slotName(open.slot())
    let storage = self.storage
    var outcome = "cancelled"
    _ = await presenter.run(cancelValue: false) { finish in
      WordPickerView(
        model: WordPickerModel(
          lookup: words,
          importPhrase: { phrase in
            guard var packed = try? SeedWords.pack(phrase) else { return .badChecksum }
            defer { wipe(&packed) }
            let seed: CoreSeed
            do {
              seed = try core.seedFromWordIndices(packed)
            } catch let failure as KeyFailure where failure.code == .invalidChecksum || failure.code == .invalidWordCount {
              return .badChecksum
            } catch {
              outcome = "failed"
              return .accepted
            }
            defer { seed.close() }
            do {
              try storage.update([name: try open.restoreGuardianEntropy(words: seed, book: book)])
              outcome = "restored"
            } catch let failure as KeyFailure where failure.code == .guardingActive {
              outcome = "guarding_active"
            } catch {
              outcome = "failed"
            }
            return .accepted
          },
          finish: finish))
    }
    if outcome == "restored" { try markGuardianWordsChecked(open) }
    return outcome
  }

  /// The vault a creation request makes, or nil for any other request.
  private func plannedVault(_ open: CoreSession, _ input: SignInput) throws -> PlannedVault? {
    guard case let .create(create)? = input.vault else { return nil }
    return try open.planVault(
      chainId: input.chainId, owner: create.owner, guardian: create.guardian,
      cooldownSecs: create.cooldownSecs, salt: create.salt)
  }

  /// A vault this phone is about to sign the creation of is one it must recognise, with the
  /// addresses the core computes from the same request, until the chain check settles it. Nothing
  /// is swallowed: a pin that cannot be kept stops the signature instead of following it.
  private func pinCreatedVault(_ open: CoreSession, _ input: SignInput, agreed: [VaultKey]) throws {
    guard let planned = try plannedVault(open, input) else { return }
    try bookFlow().pinOwn(planned, agreed: agreed)
  }

  /// What the book must hold before this signature exists: a pin that cannot be kept (a full list) stops the
  /// signing instead of following it.
  private func keepVaultRecord(_ open: CoreSession, _ input: SignInput, losing: [VaultKey]) throws {
    try pinCreatedVault(open, input, agreed: losing)
    try stageReplacement(open, input)
  }

  /// The pin the vault takes after a guardian replacement is staged before signing, and applied only once
  /// the chain shows it; a pin that cannot be staged stops the signature instead of following it.
  private func stageReplacement(_ open: CoreSession, _ input: SignInput) throws {
    guard case let .replaceGuardian(replace)? = input.vault else { return }
    let built = try open.replacement(chainId: input.chainId, replace)
    let after = built.after
    try bookFlow().stageReplacement(
      VaultPin(
        role: .owner, chainId: input.chainId, safe: after.safe, delay: after.delay, canceller: after.canceller,
        guardian: after.guardian, owner: after.owner),
      safeNonce: built.tx.nonce)
  }

  /// Why a record that could not be kept stops the signature: too many attempts for one step is told apart,
  /// any other refusal means the pairing is not there, and anything else reads as a plain failure.
  private func refusal(_ error: Error) -> SignAttempt {
    guard let failure = error as? PairFailure else { return .failed }
    return .blocked([failure.code == .attemptsExhausted ? Self.replacementAttempts : Self.notPaired])
  }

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
    // A persona whose book cannot be read signs with no vault known, so every vault rule refuses.
    let view = try? bookFlow().view()
    input.vaults = view?.activePins() ?? []
    // Which guardian goes into a new vault is decided here, from the pairing this phone stored,
    // and never by what the app sent.
    var guardian: VaultGuardian?
    if case let .create(create)? = input.vault {
      guard let held = try? bookFlow().creationGuardian(create, chainId: input.chainId) else {
        return ["status": "blocked", "reasons": [Self.notPaired]]
      }
      guardian = held
    }
    // An owner names only the pairing that holds the new guardian; the vault and the guardian come from the book.
    if case let .replaceOwn(own)? = input.vault {
      guard let resolved = try? bookFlow().ownReplacement(own, chainId: input.chainId) else {
        return ["status": "blocked", "reasons": [Self.notPaired]]
      }
      input.vault = .replaceGuardian(resolved)
    }
    // A guardian replacement is rebuilt from the stored pairing and pin; the app names only the new guardian.
    if case let .replaceGuardian(replace)? = input.vault {
      guard let view, let rebuilt = try? PairingRules.replaceable(replace, chainId: input.chainId, view: view) else {
        return ["status": "blocked", "reasons": [Self.notPaired]]
      }
      input.vault = .replaceGuardian(rebuilt)
    }
    // The question is asked inside the sheet and the core compares the answer, so what JavaScript
    // sent as an intent is never used.
    input.context.intent = nil
    var prepared: Prepared
    do {
      prepared = try open.prepare(input, wallets: try signingList()).withGuardian(guardian)
    } catch let failure as SignFailure where failure.code == .refused || failure.code == .blocked {
      return ["status": "blocked", "reasons": failure.reasons]
    } catch {
      return ["status": "error"]
    }
    var reverted = false
    if case .reverted = prepared.sheet.simulation { reverted = true }
    // Without the question the sheet cannot be cleared, so a failure here is a failure to sign.
    var asked: IntentOptions?
    if prepared.outcome != .blocked {
      do { asked = try open.intentOptions(input, from: prepared.sheet.from) } catch { return ["status": "error"] }
    }
    // Losing an earlier unchecked vault is the user's call, asked before the sheet and only for a request that can sign.
    var losing: [VaultKey] = []
    if case .create? = input.vault, prepared.outcome != .blocked {
      do {
        guard let planned = try plannedVault(open, input) else { return ["status": "error"] }
        let agreed = try await bookFlow().agreeToReplace(planned, confirm: { [self] safe in await askAbout(safe, .replace) })
        guard let agreed else { return ["status": "rejected"] }
        losing = agreed
      } catch {
        return ["status": "blocked", "reasons": [Self.notPaired]]
      }
    }
    let attempt = input
    guard let attemptWallets = try? signingList() else { return ["status": "error"] }

    var signature: Data?
    var stale = false
    var blocked: [String]?
    let signed = await presenter.run(cancelValue: false) { finish in
      ConfirmationSheetView(
        model: ConfirmationSheetModel(
          prepared: prepared, reverted: reverted, options: asked,
          compare: { chip in
            guard let result = try? open.compareChoice(attempt, wallets: attemptWallets, chipId: chip.id) else { return nil }
            if !result.blocked {
              // The core folds this pick into the digest it signs, so a different pick cannot reuse the confirmation.
              input.context.intent = result.intent
              prepared = result.prepared.withGuardian(guardian)
            }
            return result
          },
          confirm: { [weak self] in
            guard let self else { return .failed }
            let result = await self.confirmAndSign(open, input, prepared, losing: losing)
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

  private func confirmAndSign(
    _ open: CoreSession, _ input: SignInput, _ prepared: Prepared, losing: [VaultKey]
  ) async -> SignAttempt {
    let slot = open.slot()
    // A guarded change is confirmed with the password; the core rejects presence alone for it.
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
        do { try keepVaultRecord(open, input, losing: losing) } catch { return refusal(error) }
        do {
          let signed = try open.sign(
            input, wallets: try signingList(), confirmDigest: prepared.confirmDigest, confirmation: .presence(signature: der),
            hardware: hardware)
          return .signed(signed)
        } catch let failure as SignFailure where failure.code == .confirmationInvalid {
          return .stale
        } catch {
          return .failed
        }
      case let .failure(error):
        // A key that stopped working (lock removed, set changed) falls back to the password.
        if error != .unavailable { return error == .cancelled ? .cancelled : .failed }
      }
    }
    return await signWithPassword(open, input, prepared, losing: losing)
  }

  private func signWithPassword(
    _ open: CoreSession, _ input: SignInput, _ prepared: Prepared, losing: [VaultKey]
  ) async -> SignAttempt {
    var signature: Data?
    var stale = false
    var blocked: [String]?
    let guarded = prepared.outcome == .guarded
    let spec = SecretWindowSpec(
      title: guarded ? Copy.passwordGuardedTitle : Copy.passwordSignTitle,
      body: guarded ? Copy.passwordGuardedBody : Copy.passwordSignBody, label: Copy.passwordCurrent,
      purpose: .signFallback)
    let accepted = await askSecret(spec) { [weak self] entered in
      guard let self else { return .retry(.message(Copy.passwordFailed)) }
      if let refused = self.beginAttempt() { return refused }
      // Written only after the password was entered, so a cancelled window leaves the record as it was.
      do {
        try self.keepVaultRecord(open, input, losing: losing)
      } catch {
        if case let .blocked(reasons) = self.refusal(error) { blocked = reasons }
        return .accepted
      }
      do {
        signature = try open.sign(
          input, wallets: try self.signingList(), confirmDigest: prepared.confirmDigest, confirmation: .password(entered),
          hardware: self.hardware)
        self.attempts.passwordSucceeded()
        return .accepted
      } catch let failure as SignFailure where failure.code == .confirmationInvalid {
        // The core says the same thing for a wrong password and a changed sheet; rebuilding
        // tells them apart.
        if let again = try? open.prepare(input, wallets: try self.signingList()), again.confirmDigest != prepared.confirmDigest {
          stale = true
          return .accepted
        }
        return .retry(fieldState(for: self.flows.refusal(wrongPassword: true)))
      } catch {
        return .retry(.message(Copy.passwordFailed))
      }
    }
    if !accepted { return .cancelled }
    if let blocked { return .blocked(blocked) }
    if stale { return .stale }
    return signature.map(SignAttempt.signed) ?? .failed
  }

  private func hex(_ data: Data) -> String { data.map { String(format: "%02x", $0) }.joined() }

  // MARK: Erase

  /// "erased", "cancelled" when the user declined the check, or "refused" when this path may not erase.
  func erase(auth: String) async throws -> String {
    switch EraseGate.route(auth, sessionOpen: session != nil, hasScreenLock: DeviceCapabilities.hasScreenLock()) {
    case .invalid:
      throw SignerError.invalid
    case .refused:
      return "refused"
    case .askPassword:
      if !(await askCurrentPassword(Copy.passwordEraseTitle)) { return "cancelled" }
    case .askDeviceCredential:
      let ok = (try? await LAContext().evaluatePolicy(
        .deviceOwnerAuthentication, localizedReason: Copy.erasePrompt)) ?? false
      if !ok { return "cancelled" }
    }
    lock()
    storage.eraseEverything()
    return "erased"
  }
}

/// Opens the persona store a session owns. Free of the controller so the book store can use it
/// off the main actor.
private func openPersonaStore(_ open: CoreSession, from storage: VaultStorage, as name: VaultStorage.Name) throws -> Data {
  guard let sealed = try storage.read(name) else { throw SignerError.notProvisioned }
  return try open.storeOpen(sealed)
}

// The book flow is plain synchronous code, so its store cannot be bound to the main actor. It takes what it
// needs from the session and storage instead of reaching back into the controller.
private final class SessionBookStore: BookStore {
  private let open: CoreSession
  private let storage: VaultStorage
  private let core: BookCore
  private let name: VaultStorage.Name

  init(_ open: CoreSession, storage: VaultStorage, core: BookCore) {
    self.open = open
    self.storage = storage
    self.core = core
    name = VaultStorage.Name.store(of: open.slot())
  }

  func read() throws -> Data {
    var document: Data
    do {
      document = try openPersonaStore(open, from: storage, as: name)
    } catch { throw PairFailure(code: .internal) }
    defer { wipe(&document) }
    switch BookSection.read(document) {
    case let .book(book): return book
    case .nothing: return core.empty()
    case .record, .unreadable: throw PairFailure(code: .notAvailable)
    }
  }

  func write(_ book: Data) throws {
    var document = try openPersonaStore(open, from: storage, as: name)
    defer { wipe(&document) }
    switch BookSection.read(document) {
    case .record, .unreadable: throw PairFailure(code: .notAvailable)
    case .nothing, .book: break
    }
    var updated: Data
    do {
      updated = try BookSection.write(document, book: book, inserts: BookSection.inserts(document))
    } catch { throw PairFailure(code: .internal) }
    defer { wipe(&updated) }
    try storage.update([name: try open.storeSeal(updated)])
  }
}

/// The stored wallet list for a pairing step, read through whatever list the controller holds now.
private final class SessionWalletLookup: WalletLookup {
  private let book: () throws -> WalletBook?

  init(_ book: @escaping () throws -> WalletBook?) { self.book = book }

  func list() throws -> Data {
    do {
      guard let book = try book() else { throw PairFailure(code: .notAvailable) }
      return try book.storedList()
    } catch { throw PairFailure(code: .notAvailable) }
  }

  func walletOfAccount(_ index: UInt32) -> UInt32? { (try? book())??.walletOfAccount(index) }
}

/// The wallet list's place in the persona's sealed document. It reads and writes through the same store the book uses.
private final class SessionWalletStorage: WalletStorage {
  private let open: CoreSession
  private let storage: VaultStorage
  private let core: BookCore
  private let name: VaultStorage.Name

  init(_ open: CoreSession, storage: VaultStorage, core: BookCore) throws {
    self.open = open
    self.storage = storage
    self.core = core
    name = VaultStorage.Name.store(of: open.slot())
  }

  func read() throws -> BookSection.StoredWallets {
    var document = try openPersonaStore(open, from: storage, as: name)
    defer { wipe(&document) }
    return BookSection.wallets(document)
  }

  func book() throws -> Data {
    do { return try SessionBookStore(open, storage: storage, core: core).read() } catch { throw WalletFailure(code: .unreadable) }
  }

  func write(list: Data, book: Data?, slotBlob: Data?) throws {
    var document = try openPersonaStore(open, from: storage, as: name)
    defer { wipe(&document) }
    let current: Data
    switch BookSection.read(document) {
    case let .book(stored): current = stored
    case .nothing: current = core.empty()
    case .record, .unreadable: throw WalletFailure(code: .unreadable)
    }
    var updated = try BookSection.write(document, book: book ?? current, inserts: BookSection.inserts(document), wallets: list)
    defer { wipe(&updated) }
    let sealed = try open.storeSeal(updated)
    if let slotBlob {
      let slot = open.slot()
      try storage.update([slot == .a ? .slotA : .slotB: slotBlob, name: sealed])
    } else {
      try storage.update([name: sealed])
    }
  }
}
