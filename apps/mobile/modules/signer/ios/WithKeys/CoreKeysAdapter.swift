import CoreFfi
import Foundation

// The only file that touches the generated uniffi Swift types. Generated names are written with
// the `CoreFfi.` prefix because this module declares plain types of the same names. The mapping
// follows docs/api/contracts.md: records become structs with camelCase fields, enums with data
// become enums with labelled associated values, u64 is UInt64, Vec<u8> is Data and the foreign
// trait is a protocol.

final class CoreKeysAdapter: KeyCore {
  let book: BookCore = UniffiBookCore()
  let wallets: WalletCore = UniffiWalletCore()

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

  func calibrateBackupKdf() throws -> KdfParams {
    do {
      let params = try CoreFfi.calibrateBackupKdf()
      return KdfParams(memoryKib: params.memoryKib, iterations: params.iterations, parallelism: params.parallelism)
    } catch { throw keyFailure(error) }
  }

  func provision(
    seed: CoreSeed, password: Data, params: KdfParams, presenceKeyA: Data?, presenceKeyB: Data?,
    hardware: HardwareDevice
  ) throws -> Provisioned {
    guard let adapterSeed = seed as? AdapterSeed, let inner = adapterSeed.seed else {
      throw KeyFailure(code: .internal)
    }
    do {
      let blobs = try CoreFfi.provision(
        seed: inner, password: password,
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
        CoreFfi.unlock(password: password, slotA: slotA, slotB: slotB, hardware: HardwareBridge(hardware)))
    } catch { throw unlockFailure(error) }
  }

  func unlockWithKeys(keyA: Data, keyB: Data, slotA: Data, slotB: Data) throws -> CoreSession {
    do {
      return try AdapterSession(CoreFfi.unlockWithKeys(keyA: keyA, keyB: keyB, slotA: slotA, slotB: slotB))
    } catch { throw unlockFailure(error) }
  }

  // Normalising and the rules for a new password are the core's alone.
  func normalisePassword(_ text: String) throws -> Data { CoreFfi.normalisePassword(text: text) }

  func passwordSettable(_ password: Data) throws -> Bool {
    do {
      let rules = try CoreFfi.passwordRules(password: password)
      return rules.length && rules.notCommon && rules.notRepeated
    } catch { throw keyFailure(error) }
  }

  func passphraseAcceptable(_ passphrase: Data) -> Bool {
    CoreFfi.passphraseStrength(passphrase: passphrase).acceptable
  }

  func openBackup(file: Data, passphrase: Data) throws -> CoreBackup {
    do { return AdapterBackup(try CoreFfi.openBackup(file: file, passphrase: passphrase)) } catch {
      throw backupFailure(error)
    }
  }

  func restore(
    backup: CoreBackup, password: Data, params: KdfParams, presenceKeyA: Data?, presenceKeyB: Data?,
    hardware: HardwareDevice
  ) throws -> Provisioned {
    guard let adapterBackup = backup as? AdapterBackup, let inner = adapterBackup.backup else {
      throw KeyFailure(code: .internal)
    }
    do {
      let blobs = try CoreFfi.restore(
        backup: inner, password: password,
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

  func walletList() -> Data? { backup?.walletList() }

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
  // the re-check after a failed password and the staged pin must all name the same canceller.
  private let replacements = AttemptCache<CoreFfi.ReplaceGuardian>()

  private func minted(_ replace: ReplaceGuardianData, chainId: UInt64) throws -> CoreFfi.ReplaceGuardian {
    try replacements.get(replace.attempt) {
      // The owner's replacement is built from the stored book and its pairing with the new guardian, so the vault
      // and the guardian are the ones those hold and never ones the app named. The guardian takes the canceller's
      // salt from the owner's transaction and signs nothing the core does not rebuild byte for byte.
      if let own = replace.own {
        return try CoreFfi.bookReplaceGuardian(
          book: own.book, vault: CoreFfi.VaultKey(chainId: chainId, safe: replace.config.safe),
          successor: ffiRecord(own.successor), owners: replace.owners, modules: replace.modules,
          safeNonce: replace.safeNonce)
      }
      let config = mapVaultConfig(replace.config, chainId: chainId)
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

  func reservesAccountZero() throws -> Bool { try guardKey { try session.reservesAccountZero() } }

  func reserveAccountZero(guardian: String) throws -> Data? {
    try guardKey { try session.reserveAccountZero(guardian: guardian) }
  }

  func migratedSlot() throws -> Data? { try guardKey { try session.migratedSlot() } }

  func guardianAddress(_ key: GuardianKeyRef) throws -> String {
    try guardKey { try session.guardianAddress(key: ffiGuardianKey(key)) }
  }

  func walletListFallback() throws -> Data {
    try guardWallet { try session.walletListFallback() }
  }

  func walletListCreate(book: Data, restored: Data?) throws -> WalletReconciledData {
    try guardWallet { reconciled(try session.walletListCreate(book: book, restored: restored)) }
  }

  func walletListReconcile(list: Data, book: Data) throws -> WalletReconciledData {
    try guardWallet { reconciled(try session.walletListReconcile(list: list, book: book)) }
  }

  func walletListAddOwner(list: Data, index: UInt32) throws -> WalletChangeSetData {
    try guardWallet {
      let change = try session.walletListAddOwner(list: list, index: index)
      return WalletChangeSetData(list: change.list, added: change.added.map(walletEntry))
    }
  }

  func ownerAccountAddresses() throws -> [String] { try guardWallet { try session.ownerAccountAddresses() } }
  func firstWalletIndex() throws -> UInt32 { try guardWallet { try session.firstWalletIndex() } }
  func walletAddresses(list: Data) throws -> [String] { try guardWallet { try session.walletAddresses(list: list) } }

  func walletAddDerived(list: Data, name: String) throws -> WalletChangeData {
    try guardWallet {
      let change = try session.walletAddDerived(list: list, name: name)
      return WalletChangeData(list: change.list, entry: walletEntry(change.entry))
    }
  }

  func walletAddWatch(list: Data, address: String, name: String) throws -> WalletChangeData {
    try guardWallet {
      let change = try session.walletAddWatch(list: list, address: address, name: name)
      return WalletChangeData(list: change.list, entry: walletEntry(change.entry))
    }
  }

  func walletImportPreview(list: Data, privateKey: Data) throws -> String {
    try guardWallet { try session.walletImportPreview(list: list, privateKey: privateKey) }
  }

  func walletImport(list: Data, privateKey: Data, name: String) throws -> WalletImportedData {
    try guardWallet {
      let imported = try session.walletImport(list: list, privateKey: privateKey, name: name)
      return WalletImportedData(list: imported.list, entry: walletEntry(imported.entry), slotBlob: imported.slotBlob)
    }
  }

  func walletRemove(list: Data, book: Data, id: UInt32, password: Data?, hardware: HardwareDevice) throws
    -> WalletRemovedData
  {
    try guardWallet {
      let removed = try session.walletRemove(
        list: list, book: book, id: id, password: password, hardware: HardwareBridge(hardware))
      return WalletRemovedData(reconciled: reconciled(removed.reconciled), slotBlob: removed.slotBlob)
    }
  }

  func walletDiscoveryAddresses(list: Data) throws -> [String] {
    try guardWallet { try session.walletDiscoveryAddresses(list: list) }
  }

  func walletDiscover(list: Data, book: Data, activity: [Bool]) throws -> WalletChangeSetData {
    try guardWallet {
      let found = try session.walletDiscover(list: list, book: book, activity: activity)
      return WalletChangeSetData(list: found.list, added: found.added.map(walletEntry))
    }
  }

  func updateFilter(installSalt: Data, filter: Data, previousInserts: Data, own: [FilterEntry]) throws
    -> FilterUpdate
  {
    try guardKey {
      let updated = try session.updateFilter(
        installSalt: installSalt, filter: filter, previousInserts: previousInserts,
        own: own.map { CoreFfi.FilterEntry(chainId: $0.chainId, address: $0.address) })
      return FilterUpdate(filter: updated.filter, inserts: updated.inserts)
    }
  }

  func decoyAddress(_ index: UInt32) throws -> String {
    try guardKey { try session.decoyAddress(accountIndex: index) }
  }

  func beginMain(wallets: Data, wallet: UInt32, label: String, ownerName: String, settings: PairingSettings) throws
    -> CorePairing
  {
    try guardPair {
      AdapterExchange(
        try CoreFfi.Pairing.beginMain(
          session: session, wallets: wallets, wallet: wallet, label: label, ownerName: ownerName,
          params: CoreFfi.PairParams(
            chainId: settings.chainId, cooldownSecs: settings.cooldownSecs, expirationSecs: settings.expirationSecs)),
        session: session)
    }
  }

  func beginGuardian(label: String, book: Data, usedOnChain: [Bool]) throws -> CorePairing {
    try guardPair {
      AdapterExchange(
        try CoreFfi.Pairing.beginGuardian(session: session, label: label, book: book, usedOnChain: usedOnChain),
        session: session)
    }
  }

  func bookProvisional(book: Data, pairing: Data, pin: VaultPin) throws -> Data {
    try guardBook { try session.bookProvisional(book: book, pairing: pairing, pin: ffiPin(pin)) }
  }

  func bookJoined(book: Data, pairing: Data, moved: [String], reads: [Data]) throws -> Data {
    let frame: CoreFfi.Frame
    do {
      frame = try CoreFfi.frameDecode(parts: moved, now: nowSeconds())
    } catch { throw BookFailure(code: .mismatch) }
    return try guardBook {
      try session.bookJoined(book: book, pairing: pairing, moved: frame, reads: CoreFfi.VaultSnapshot(results: reads))
    }
  }

  func readPlan(record: PairingRecord, _ parts: [String]) throws -> PlannedVault {
    try guardPair {
      try plannedVault(
        try CoreFfi.pairVerifyPlan(record: ffiRecord(record), frame: try CoreFfi.frameDecode(parts: parts, now: nowSeconds())))
    }
  }

  func vaultCode(book: Data, vault: VaultKey) throws -> [String] {
    try guardPair {
      try CoreFfi.frameEncode(frame: try CoreFfi.pairVaultCode(session: session, book: book, vault: ffiVaultKey(vault)))
    }
  }

  func signMove(account: UInt32, record: PairingRecord, pin: VaultPin) throws -> [String] {
    try guardPair {
      try CoreFfi.frameEncode(
        frame: try CoreFfi.pairSignMove(
          session: session, account: account, record: ffiRecord(record), safe: pin.safe, delay: pin.delay,
          canceller: pin.canceller))
    }
  }

  func signPlan(account: UInt32, record: PairingRecord, salt: Data) throws -> [String] {
    try guardPair {
      try CoreFfi.frameEncode(
        frame: try CoreFfi.pairSignPlan(session: session, account: account, record: ffiRecord(record), salt: salt))
    }
  }

  func signRelease(account: UInt32, record: PairingRecord, chainId: UInt64, tx: SafeTxData, ownerSignature: Data) throws
    -> [String]
  {
    try guardPair {
      try CoreFfi.frameEncode(
        frame: try CoreFfi.pairSignReleaseRequest(
          session: session, account: account, record: ffiRecord(record), tx: mapSafeTx(tx, chainId: chainId),
          ownerSignature: ownerSignature))
    }
  }

  func readRelease(book: Data, _ parts: [String]) throws -> ReleaseTicket {
    try guardPair { () -> ReleaseTicket in
      let seen = try CoreFfi.pairVerifyReleaseRequest(
        book: book, frame: try CoreFfi.frameDecode(parts: parts, now: nowSeconds()))
      return AdapterTicket(
        seen.ticket,
        request: ReleasedRequest(chainId: seen.tx.chainId, tx: nativeSafeTx(seen.tx), hash: seen.safeTxHash))
    }
  }

  func answerRelease(book: Data, ticket: ReleaseTicket, signature: Data) throws -> [String] {
    guard let adapter = ticket as? AdapterTicket, let inner = adapter.ticket else {
      throw PairFailure(code: .notAvailable)
    }
    return try guardPair {
      try CoreFfi.frameEncode(
        frame: try CoreFfi.pairReleaseReply(book: book, ticket: inner, signature: signature))
    }
  }

  func readAnswer(record: PairingRecord, chainId: UInt64, tx: SafeTxData, _ parts: [String]) throws -> Data {
    try guardPair {
      // A signature carries no expiry, so the clock does not matter here.
      try CoreFfi.pairVerifyReleaseReply(
        record: ffiRecord(record), tx: mapSafeTx(tx, chainId: chainId),
        frame: try CoreFfi.frameDecode(parts: parts, now: nowSeconds())
      ).signature
    }
  }

  func recovered(book: Data, vault: RecoveredVaultData, reads: [Data], vouched: Bool) throws -> RecoveredBook {
    // Every guardian key this persona could hold, always all of them, so the time taken says nothing about which
    // one matched.
    let keys: [CoreFfi.GuardianKey] = (0..<guardianKeys).map { .tree(index: UInt8($0)) } + [.legacy]
    let candidates = try guardKey {
      try keys.map { CoreFfi.GuardianCandidate(key: $0, address: try session.guardianAddress(key: $0)) }
    }
    return try guardBook {
      let found = try session.recoverVault(
        book: book, candidates: candidates,
        vault: CoreFfi.RecoveredVault(
          role: ffiRole(vault.role), account: vault.account,
          config: mapVaultConfig(vault.config, chainId: vault.chainId), foundAt: vault.foundAt),
        reads: CoreFfi.VaultSnapshot(results: reads), vouched: vouched)
      return RecoveredBook(book: found.book, reserveAccountZero: found.reserveAccountZero, pinned: found.pinned)
    }
  }

  func guardianCancel(book: Data, vault: VaultKey, newTxNonce: String, reads: DelayReadsData, fee: FeeFields) throws
    -> GuardianRequest
  {
    try guardGuardian { () -> GuardianRequest in
      AdapterGuardianRequest(
        try session.guardianCancel(
          book: book, vault: ffiVaultKey(vault), newTxNonce: newTxNonce,
          reads: CoreFfi.DelayReads(txNonce: reads.txNonce, queueNonce: reads.queueNonce), feeInput: ffiFee(fee)))
    }
  }

  func guardianRelease(book: Data, ticket: ReleaseTicket, chainId: UInt64, replace: ReplaceGuardianData?) throws
    -> GuardianRequest
  {
    guard let adapter = ticket as? AdapterTicket, let inner = adapter.ticket else {
      throw GuardianFailure(code: .notPaired)
    }
    let admin: CoreFfi.AdminTicket?
    do {
      admin = try replace.map { try minted($0, chainId: chainId).ticket }
    } catch { throw signFailure(error) }
    return try guardGuardian { () -> GuardianRequest in
      AdapterGuardianRequest(try session.guardianRelease(book: book, ticket: inner, admin: admin))
    }
  }

  func guardianSweep(book: Data, vault: VaultKey, wallets: Data, toWallet: UInt32, balance: String, fee: FeeFields) throws
    -> GuardianRequest
  {
    try guardGuardian { () -> GuardianRequest in
      AdapterGuardianRequest(
        try session.guardianSweep(
          book: book, vault: ffiVaultKey(vault), wallets: wallets, toWallet: toWallet, balance: balance,
          feeInput: ffiFee(fee)))
    }
  }

  func guardianPrepare(request: GuardianRequest, verdicts: [VerdictData], context: ContextData) throws -> Prepared {
    guard let adapter = request as? AdapterGuardianRequest, let inner = adapter.request else {
      throw SignFailure(code: .internal)
    }
    do {
      let prepared = try session.guardianPrepare(
        request: inner, verdicts: mapVerdictData(verdicts), context: try mapContext(context, vaults: []))
      return mapPrepared(prepared, context: context)
    } catch { throw signFailure(error) }
  }

  func guardianSign(
    book: Data, request: GuardianRequest, verdicts: [VerdictData], context: ContextData, confirmDigest: Data,
    confirmation: Confirmation, hardware: HardwareDevice
  ) throws -> Data {
    guard let adapter = request as? AdapterGuardianRequest, let inner = adapter.request else {
      throw SignFailure(code: .internal)
    }
    do {
      return try session.guardianSign(
        book: book, request: inner, verdicts: mapVerdictData(verdicts),
        context: try mapContext(context, vaults: []), confirmed: confirmDigest,
        confirmation: ffiConfirmation(confirmation), hardware: HardwareBridge(hardware))
    } catch { throw signFailure(error) }
  }

  func revealGuardianWords(password: Data, hardware: HardwareDevice) throws -> Data {
    try guardKey { try session.revealGuardianWords(password: password, hardware: HardwareBridge(hardware)) }
  }

  func checkGuardianWords(_ answers: [WordAnswerData]) throws -> Bool {
    try guardKey {
      try session.checkGuardianWords(
        answers: answers.map {
          CoreFfi.WordAnswer(position: UInt8(clamping: $0.position), word: UInt16(clamping: $0.word))
        })
    }
  }

  func restoreGuardianEntropy(words: CoreSeed, book: Data) throws -> Data {
    guard let adapterSeed = words as? AdapterSeed, let inner = adapterSeed.seed else {
      throw KeyFailure(code: .internal)
    }
    return try guardKey { try session.restoreGuardianEntropy(words: inner, book: book) }
  }

  func vaultHolds(chainId: UInt64, config: VaultConfigData, snapshot: [Data]) -> Bool {
    do {
      try CoreFfi.vaultVerify(
        config: mapVaultConfig(config, chainId: chainId), snapshot: CoreFfi.VaultSnapshot(results: snapshot))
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
        tx: nativeSafeTx(built.tx),
        after: VaultConfigData(
          safe: config.safe, delay: config.delay, canceller: config.canceller, owner: config.owner,
          guardian: config.guardian, cooldownSecs: config.cooldownSecs, expirationSecs: config.expirationSecs))
    } catch { throw SignFailure(code: .refused) }
  }

  func prepare(_ input: SignInput, wallets: Data) throws -> Prepared {
    do {
      let prepared = try session.prepare(
        request: try mapRequest(input, replacement: minted), verdicts: mapVerdicts(input),
        context: try mapContext(input.context, vaults: input.vaults), wallets: wallets)
      return mapPrepared(prepared, context: input.context)
    } catch { throw signFailure(error) }
  }

  func intentOptions(_ input: SignInput, from: String) throws -> IntentOptions? {
    do {
      guard let options = try CoreFfi.intentOptions(
        request: try mapRequest(input, replacement: minted), from: from,
        vaults: input.vaults.map { CoreFfi.VaultRef(
          role: ffiRole($0.role), chainId: $0.chainId, safe: $0.safe, delay: $0.delay, canceller: $0.canceller,
          guardian: $0.guardian, owner: $0.owner) }) else {
        return nil
      }
      let chips = options.chips.map { chip -> IntentChip in
        let kind: ChipKind
        switch chip.kind {
        case .derived: kind = .derived
        case .decoy: kind = .decoy
        case .notSure: kind = .notSure
        }
        return IntentChip(id: chip.id, label: chip.label, kind: kind)
      }
      return IntentOptions(chips: chips, does: options.does, row: options.row)
    } catch { throw signFailure(error) }
  }

  func compareChoice(_ input: SignInput, wallets: Data, chipId: String) throws -> ChoiceResult {
    do {
      let result = try session.compareChoice(
        request: try mapRequest(input, replacement: minted), verdicts: mapVerdicts(input),
        context: try mapContext(input.context, vaults: input.vaults), wallets: wallets, chipId: chipId)
      return ChoiceResult(
        intent: intentData(result.intent), status: result.status.map(comparison), holdRequired: result.holdRequired,
        blocked: result.blocked, prepared: mapPrepared(result.prepared, context: input.context))
    } catch { throw signFailure(error) }
  }

  func sign(
    _ input: SignInput, wallets: Data, confirmDigest: Data, confirmation: Confirmation, hardware: HardwareDevice
  ) throws -> Data {
    do {
      return try session.sign(
        request: try mapRequest(input, replacement: minted), verdicts: mapVerdicts(input),
        context: try mapContext(input.context, vaults: input.vaults), wallets: wallets, confirmed: confirmDigest,
        confirmation: ffiConfirmation(confirmation), hardware: HardwareBridge(hardware))
    } catch { throw signFailure(error) }
  }

  func storeOpen(_ sealed: Data) throws -> Data {
    try guardKey { try session.storeOpen(sealed: sealed) }
  }

  func storeSeal(_ document: Data) throws -> Data {
    try guardKey { try session.storeSeal(document: document) }
  }

  func changePassword(current: Data?, newPassword: Data, otherSlot: Data, hardware: HardwareDevice) throws -> Data {
    try guardKey {
      try session.changePassword(
        current: current, newPassword: newPassword, otherSlot: otherSlot, hardware: HardwareBridge(hardware))
    }
  }

  func biometricKey() throws -> Data {
    try guardKey { try session.biometricKey() }
  }

  func presenceKey() throws -> Data? {
    try guardKey { try session.presenceKey() }
  }

  func replacePresenceKey(password: Data, presenceKey: Data?, hardware: HardwareDevice) throws -> Data {
    try guardKey {
      try session.replacePresenceKey(password: password, presenceKey: presenceKey, hardware: HardwareBridge(hardware))
    }
  }

  func revealSeed(password: Data, hardware: HardwareDevice) throws -> Data {
    try guardKey { try session.revealSeed(password: password, hardware: HardwareBridge(hardware)) }
  }

  func backupSeal(
    passphrase: Data, params: KdfParams, file: Data?, store: Data, wallets: Data, hardware: HardwareDevice
  ) throws -> BackupWritten {
    try guardKey {
      let written = try session.backupSeal(
        passphrase: passphrase,
        params: CoreFfi.KdfParams(
          memoryKib: params.memoryKib, iterations: params.iterations, parallelism: params.parallelism),
        file: file, store: store, wallets: wallets, hardware: HardwareBridge(hardware))
      return BackupWritten(file: written.file, slotBlob: written.slotBlob)
    }
  }

  func sealOther(current: Data?, newPassword: Data, presenceKey: Data?, hardware: HardwareDevice) throws
    -> SealedPersona
  {
    try guardKey {
      let sealed = try session.sealOther(
        current: current, newPassword: newPassword, presenceKey: presenceKey, hardware: HardwareBridge(hardware))
      return SealedPersona(slot: sealed.slot, store: sealed.store)
    }
  }

  func clearOther(current: Data, hardware: HardwareDevice) throws -> SealedPersona {
    try guardKey {
      let sealed = try session.clearOther(current: current, hardware: HardwareBridge(hardware))
      return SealedPersona(slot: sealed.slot, store: sealed.store)
    }
  }

  func lock() {
    replacements.clear()
    session.lock()
  }
}

/// A release request the core accepted. The ticket is the only thing an answer can be made from.
private final class AdapterTicket: ReleaseTicket {
  // Dropping the reference frees the Rust object.
  private(set) var ticket: CoreFfi.ReleaseTicket?
  let request: ReleasedRequest
  let vault: VaultKey
  let expiresAt: UInt64

  init(_ ticket: CoreFfi.ReleaseTicket, request: ReleasedRequest) {
    self.ticket = ticket
    self.request = request
    let held = ticket.vault()
    vault = VaultKey(chainId: held.chainId, safe: held.safe)
    expiresAt = ticket.expiresAt()
  }

  func close() { ticket = nil }
}

private final class AdapterGuardianRequest: GuardianRequest {
  // Dropping the reference frees the Rust object.
  private(set) var request: CoreFfi.GuardianRequest?

  init(_ request: CoreFfi.GuardianRequest) { self.request = request }

  func close() { request = nil }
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

  init(_ pairing: CoreFfi.Pairing, session: CoreFfi.Session) {
    self.pairing = pairing
    self.session = session
  }

  private func open() throws -> CoreFfi.Pairing {
    guard let pairing else { throw PairFailure(code: .notAvailable) }
    return pairing
  }

  func frames() throws -> [String] {
    try guardPair { try CoreFfi.frameEncode(frame: try open().frame(session: session)) }
  }

  func accept(_ parts: [String]) throws {
    try guardPair { try open().accept(frame: try CoreFfi.frameDecode(parts: parts, now: nowSeconds())) }
  }

  func code() throws -> String {
    try guardPair { try open().code() }
  }

  func confirm(_ matches: Bool, book: Data) throws -> Confirmed? {
    try guardPair {
      guard let confirmed = try open().confirm(matches: matches, session: session, book: book) else { return nil }
      return Confirmed(record: nativeRecord(confirmed.record), book: confirmed.book)
    }
  }

  func close() { pairing = nil }
}

private func nowSeconds() -> UInt64 { UInt64(Date().timeIntervalSince1970) }

private let guardianKeys = 64

private func guardPair<T>(_ body: () throws -> T) throws -> T {
  do { return try body() } catch { throw pairFailure(error) }
}

private func guardKey<T>(_ body: () throws -> T) throws -> T {
  do { return try body() } catch { throw keyFailure(error) }
}

private func guardBook<T>(_ body: () throws -> T) throws -> T {
  do { return try body() } catch { throw bookFailure(error) }
}

private func guardGuardian<T>(_ body: () throws -> T) throws -> T {
  do { return try body() } catch { throw guardianFailure(error) }
}

private func pairFailure(_ error: Error) -> PairFailure {
  if let failure = error as? PairFailure { return failure }
  if let failure = error as? BookFailure { return failure.asPairFailure() }
  let code: PairFailureCode
  if let mapped = error as? CoreFfi.PairError {
    switch mapped {
    case .NotAvailable: code = .notAvailable
    case .WrongOrder: code = .wrongOrder
    case .Expired: code = .expired
    case .Failed: code = .failed
    case .BadLabel: code = .badLabel
    case .BadName: code = .badName
    case .BadParams: code = .badParams
    case .SameKey: code = .sameKey
    case .BadFrame: code = .badFrame
    case .CommitMismatch: code = .commitMismatch
    case .BadSignature: code = .badSignature
    case .Randomness: code = .randomness
    case .Locked: code = .locked
    case let .Book(inner): return bookFailure(inner).asPairFailure()
    case .Internal: code = .internal
    }
  } else if let mapped = error as? CoreFfi.BookError {
    return bookFailure(mapped).asPairFailure()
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

private func bookFailure(_ error: Error) -> BookFailure {
  if let failure = error as? BookFailure { return failure }
  guard let mapped = error as? CoreFfi.BookError else { return BookFailure(code: .internal) }
  let code: BookFailureCode
  switch mapped {
  case .Unreadable: code = .unreadable
  case .Malformed: code = .malformed
  case .OwnedFull: code = .ownedFull
  case .GuardingFull: code = .guardingFull
  case .AlreadyPaired: code = .alreadyPaired
  case .SelfGuarding: code = .selfGuarding
  case .NotPaired: code = .notPaired
  case .WrongState: code = .wrongState
  case .Mismatch: code = .mismatch
  case .KeysExhausted: code = .keysExhausted
  case .NoMatchingKey: code = .noMatchingKey
  case .AttemptsExhausted: code = .attemptsExhausted
  case .Internal: code = .internal
  }
  return BookFailure(code: code)
}

private func guardianFailure(_ error: Error) -> GuardianFailure {
  if let failure = error as? GuardianFailure { return failure }
  guard let mapped = error as? CoreFfi.GuardianError else { return GuardianFailure(code: .internal) }
  let code: GuardianFailureCode
  switch mapped {
  case .NotPaired: code = .notPaired
  case .NonceOutOfRange: code = .nonceOutOfRange
  case .BadInput: code = .badInput
  case .BalanceTooLow: code = .balanceTooLow
  case .Mismatch: code = .mismatch
  case .Request: code = .request
  case .Locked: code = .locked
  case .Internal: code = .internal
  }
  return GuardianFailure(code: code)
}

// MARK: Wallets

private func guardWallet<T>(_ body: () throws -> T) throws -> T {
  do { return try body() } catch { throw walletFailure(error) }
}

private func walletKind(_ kind: CoreFfi.WalletKind) -> WalletKindData {
  switch kind {
  case let .derived(index): return .derived(index: index)
  case let .imported(slot): return .imported(slot: slot)
  case .watch: return .watch
  }
}

private func walletEntry(_ entry: CoreFfi.WalletEntry) -> WalletEntryData {
  WalletEntryData(
    id: entry.id, kind: walletKind(entry.kind), name: entry.name, address: entry.address, canSign: entry.canSign)
}

private func reconciled(_ value: CoreFfi.WalletReconciled) -> WalletReconciledData {
  WalletReconciledData(
    list: value.list,
    changes: value.changes.map { change in
      switch change {
      case let .importListed(id, slot): return .importListed(id: id, slot: slot)
      case let .ownerListed(id, index): return .ownerListed(id: id, index: index)
      case let .becameGuardian(id, name): return .becameGuardian(id: id, name: name)
      case let .unlisted(kind): return .unlisted(kind: walletKind(kind))
      }
    },
    unlisted: Int(value.unlisted))
}

/// Switched exhaustively, so a variant the core adds stops this file compiling instead of becoming an internal failure.
private func walletFailure(_ error: Error) -> WalletFailure {
  if let failure = error as? WalletFailure { return failure }
  guard let mapped = error as? CoreFfi.WalletError else { return WalletFailure(code: .internal) }
  let code: WalletFailureCode
  switch mapped {
  case .Unreadable: code = .unreadable
  case .Full: code = .full
  case .KeysExhausted: code = .keysExhausted
  case .NameEmpty: code = .nameEmpty
  case .NameTooLong: code = .nameTooLong
  case .NameAddressLike: code = .nameAddressLike
  case .NameTaken: code = .nameTaken
  case .AddressTaken: code = .addressTaken
  case .OwnAddress: code = .ownAddress
  case .UnknownWallet: code = .unknownWallet
  case .NotSigning: code = .notSigning
  case .AccountReserved: code = .accountReserved
  case .OwnsVault: code = .ownsVault
  case .LastDerived: code = .lastDerived
  case .InvalidKey: code = .invalidKey
  case .KeyHeld: code = .keyHeld
  case .WatchExists: code = .watchExists
  case .DiscoveryDone: code = .discoveryDone
  case .WrongPin: code = .wrongPin
  case .Locked: code = .locked
  case .Internal: code = .internal
  }
  return WalletFailure(code: code)
}

/// The wallet list's pure functions, mapped onto the generated free functions.
private struct UniffiWalletCore: WalletCore {
  func maxWallets() -> Int { Int(CoreFfi.maxWallets()) }

  func view(_ list: Data) throws -> WalletListViewData {
    try guardWallet {
      let view = try CoreFfi.walletListView(list: list)
      return WalletListViewData(
        entries: view.entries.map(walletEntry), firstIndex: view.firstIndex, nextIndex: view.nextIndex,
        full: view.full, keysExhausted: view.keysExhausted, discoveryPending: view.discoveryPending,
        backupStale: view.backupStale)
    }
  }

  func nameCheck(_ list: Data, name: String, renaming: UInt32?) throws -> String {
    try guardWallet { try CoreFfi.walletNameCheck(list: list, name: name, renaming: renaming) }
  }

  func rename(_ list: Data, id: UInt32, name: String) throws -> Data {
    try guardWallet { try CoreFfi.walletListRename(list: list, id: id, name: name) }
  }

  func markBackedUp(_ list: Data) throws -> Data { try guardWallet { try CoreFfi.walletListMarkBackedUp(list: list) } }

  func padAddress(position: Int) -> String { CoreFfi.padWalletAddress(position: UInt8(position)) }
}

// MARK: Errors

/// Each generated error enum is switched exhaustively, so a variant the core adds or renames stops
/// this file compiling instead of silently becoming an internal failure.
private func keyFailure(_ error: Error) -> KeyFailure {
  if let failure = error as? KeyFailure { return failure }
  guard let mapped = error as? CoreFfi.KeyError else { return KeyFailure(code: .internal) }
  let code: KeyFailureCode
  switch mapped {
  case .InvalidEntropy: code = .invalidEntropy
  case .InvalidPassword: code = .invalidPassword
  case .WeakPassword: code = .weakPassword
  case .WrongPin: code = .wrongPassword
  case .PasswordsEqual: code = .passwordsEqual
  case .IndexOutOfRange: code = .indexOutOfRange
  case .InvalidWordCount: code = .invalidWordCount
  case .InvalidChecksum: code = .invalidChecksum
  case .InvalidKey: code = .invalidKey
  case .DuplicateKey: code = .duplicateKey
  case .ImportSlotsFull: code = .importSlotsFull
  case .OwnKey: code = .ownKey
  case .GuardingActive: code = .guardingActive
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

private func mapRequest(
  _ input: SignInput, replacement: (ReplaceGuardianData, UInt64) throws -> CoreFfi.ReplaceGuardian
) throws -> CoreFfi.SignRequest {
  let wallet = input.wallet
  switch input.kind {
  case .transaction: return .transaction(wallet: wallet, chainId: input.chainId, tx: input.payload)
  case .personalMessage: return .personalMessage(wallet: wallet, chainId: input.chainId, message: input.payload)
  case .typedData: return .typedData(wallet: wallet, chainId: input.chainId, json: input.payload)
  case .safeTx:
    guard case let .safe(tx)? = input.vault else { throw SignFailure(code: .refused) }
    return .safeTx(wallet: wallet, tx: mapSafeTx(tx, chainId: input.chainId), ticket: nil)
  case .vaultCreate:
    guard case let .create(create)? = input.vault else { throw SignFailure(code: .refused) }
    return .vaultCreate(
      wallet: wallet,
      params: CoreFfi.VaultParams(
        chainId: input.chainId, owner: create.owner, guardian: create.guardian, cooldownSecs: create.cooldownSecs,
        salt: create.salt),
      nonce: create.nonce, maxFeePerGas: create.maxFeePerGas, maxPriorityFeePerGas: create.maxPriorityFeePerGas)
  case .replaceGuardian:
    // Only the core can mint the ticket, and it does so from fresh reads of the vault's owners and modules.
    guard case let .replaceGuardian(replace)? = input.vault else { throw SignFailure(code: .refused) }
    let built = try replacement(replace, input.chainId)
    return .safeTx(wallet: wallet, tx: built.tx, ticket: built.ticket)
  }
}

private func mapSafeTx(_ tx: SafeTxData, chainId: UInt64) -> CoreFfi.SafeTx {
  CoreFfi.SafeTx(
    chainId: chainId, safe: tx.safe, to: tx.to, value: tx.value, data: tx.data,
    operation: tx.operation == .call ? .call : .delegateCall, nonce: tx.nonce)
}

private func nativeSafeTx(_ tx: CoreFfi.SafeTx) -> SafeTxData {
  SafeTxData(
    safe: tx.safe, to: tx.to, value: tx.value, data: tx.data,
    operation: tx.operation == .call ? .call : .delegateCall, nonce: tx.nonce)
}

private func mapVaultConfig(_ config: VaultConfigData, chainId: UInt64) -> CoreFfi.VaultConfig {
  CoreFfi.VaultConfig(
    chainId: chainId, safe: config.safe, delay: config.delay, canceller: config.canceller, owner: config.owner,
    guardian: config.guardian, cooldownSecs: config.cooldownSecs, expirationSecs: config.expirationSecs)
}

private func mapVerdicts(_ input: SignInput) -> [CoreFfi.Verdict] { mapVerdictData(input.verdicts) }

private func mapVerdictData(_ verdicts: [VerdictData]) -> [CoreFfi.Verdict] {
  verdicts.map { CoreFfi.Verdict(envelope: $0.envelope, requestHash: $0.requestHash, minBlock: $0.minBlock) }
}

private func ffiConfirmation(_ confirmation: Confirmation) -> CoreFfi.Confirmation {
  switch confirmation {
  case let .presence(signature): return .presence(signature: signature)
  case let .password(password): return .password(password: password)
  }
}

// Only these codes can come from the app; SignInputParser has already checked the names.
private let clientReasons: [String: CoreFfi.ReasonCode] = [
  "address_lookalike": .addressLookalike, "clipboard_mismatch": .clipboardMismatch,
  "control_characters": .controlCharacters, "idn_domain": .idnDomain,
  "recipient_name_changed": .recipientNameChanged,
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
          role: ffiRole($0.role), chainId: $0.chainId, safe: $0.safe, delay: $0.delay, canceller: $0.canceller, guardian: $0.guardian,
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
  case .derived: return .derived
  case let .decoy(pretext):
    switch pretext {
    case .claim: return .decoy(pretext: .claim)
    case .signIn: return .decoy(pretext: .signIn)
    case .send: return .decoy(pretext: .send)
    case .validate: return .decoy(pretext: .validate)
    }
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
  case .derived: return .derived
  case let .decoy(pretext):
    switch pretext {
    case .claim: return .decoy(.claim)
    case .signIn: return .decoy(.signIn)
    case .send: return .decoy(.send)
    case .validate: return .decoy(.validate)
    }
  }
}

private func comparison(_ result: CoreFfi.IntentResult) -> IntentComparison {
  switch result {
  case .matched: return .matched
  case .acknowledged: return .acknowledged
  case .described: return .described
  case .mismatch: return .mismatch
  case .unsure: return .unsure
  case .notCompared: return .notCompared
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
  // "Not sure" is the user's own answer, which the sheet already says in its amber line and its row.
  for reason in outcomeReasons where !present.contains(wireName(reason)) && reason != .intentUnsure {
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
      dataHex: tx.data.map { String(format: "%02x", $0) }.joined(), toName: tx.toName)
  }

  var model = SheetModel(
    kind: kind, requester: requester, from: summary.from.address, chainId: summary.chainId,
    chainName: summary.chainName, lines: lines, reasons: outcomeReasons.map(wireName),
    simulation: simulation, transaction: transaction, message: summary.message,
    verdictExpiresAt: expires)
  model.codes = outcomeReasons.map(wireName)
  model.fromName = summary.from.name
  model.vault = summary.vault.map { VaultView(safe: $0.safe, kind: mapVaultKind($0.kind)) }
  model.operatorGrant = summary.operatorGrant.map {
    OperatorGrantView(
      operatorAddress: $0.operator, operatorLabel: $0.operatorLabel, operatorVerified: $0.operatorVerified, collection: $0.collection,
      collectionLabel: $0.collectionLabel, allItems: $0.allItems, lasts: $0.lasts,
      leavesNothingNow: $0.leavesNothingNow)
  }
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
  // A chip answer has no phrase here; the sheet shows the label the core wrote for it.
  model.intent = summary.intent.flatMap { (echo) -> String? in
    switch echo {
    case .derived, .decoy: return nil
    default:
      return IntentText.describe(
        intentData(echo), assets: context.assets, nativeSymbol: SheetFacts.nativeSymbol(model))
    }
  }
  model.intentResult = summary.intentStatus.map(comparison)
  return Prepared(
    sheet: model, outcome: outcome, digest: prepared.digest, confirmDigest: prepared.confirmDigest)
}

// MARK: Book

private func ffiVaultKey(_ key: VaultKey) -> CoreFfi.VaultKey { CoreFfi.VaultKey(chainId: key.chainId, safe: key.safe) }

private func ffiFee(_ fee: FeeFields) -> CoreFfi.FeeInput {
  CoreFfi.FeeInput(
    nonce: fee.nonce, maxFeePerGas: fee.maxFeePerGas, maxPriorityFeePerGas: fee.maxPriorityFeePerGas,
    gasLimit: fee.gasLimit)
}

private func ffiPin(_ pin: VaultPin) -> CoreFfi.VaultRef {
  CoreFfi.VaultRef(
    role: ffiRole(pin.role), chainId: pin.chainId, safe: pin.safe, delay: pin.delay, canceller: pin.canceller, guardian: pin.guardian,
    owner: pin.owner)
}

private func nativePin(_ ref: CoreFfi.VaultRef) -> VaultPin {
  VaultPin(
    role: nativeRole(ref.role), chainId: ref.chainId, safe: ref.safe, delay: ref.delay, canceller: ref.canceller, guardian: ref.guardian,
    owner: ref.owner)
}

private func ffiGuardianKey(_ key: GuardianKeyRef) -> CoreFfi.GuardianKey {
  switch key {
  case .legacy: return .legacy
  case let .tree(index): return .tree(index: UInt8(clamping: index))
  }
}

private func nativeGuardianKey(_ key: CoreFfi.GuardianKey) -> GuardianKeyRef {
  switch key {
  case .legacy: return .legacy
  case let .tree(index): return .tree(index: Int(index))
  }
}

private func nativeSettings(_ params: CoreFfi.PairParams) -> PairingSettings {
  PairingSettings(chainId: params.chainId, cooldownSecs: params.cooldownSecs, expirationSecs: params.expirationSecs)
}

private func ffiRecord(_ record: PairingRecord) -> CoreFfi.PairedRecord {
  CoreFfi.PairedRecord(
    role: record.role == .main ? .main : .guardian, own: record.own, peer: record.peer,
    peerPubkey: record.peerPubkey, peerLabel: record.peerLabel, ownerName: record.ownerName,
    params: CoreFfi.PairParams(
      chainId: record.settings.chainId, cooldownSecs: record.settings.cooldownSecs,
      expirationSecs: record.settings.expirationSecs),
    createdAt: record.createdAt, transcript: record.transcript)
}

private func nativeRecord(_ record: CoreFfi.PairedRecord) -> PairingRecord {
  PairingRecord(
    role: record.role == .main ? .main : .guardian, own: record.own, peer: record.peer,
    peerPubkey: record.peerPubkey, peerLabel: record.peerLabel, ownerName: record.ownerName,
    settings: nativeSettings(record.params), createdAt: record.createdAt, transcript: record.transcript)
}

private func nativeRole(_ role: CoreFfi.VaultRole) -> VaultRole { role == .owner ? .owner : .guardian }

private func ffiRole(_ role: VaultRole) -> CoreFfi.VaultRole { role == .owner ? .owner : .guardian }

private func nativePairing(_ pairing: CoreFfi.BookPairing) -> BookPairing {
  let key: PairKeyRef
  switch pairing.key {
  case let .account(index): key = .account(index: index)
  case let .guardian(guardianKey, address): key = .guardian(key: nativeGuardianKey(guardianKey), address: address)
  }
  return BookPairing(
    id: pairing.id, role: nativeRole(pairing.role), key: key, own: pairing.own, peer: pairing.peer,
    peerLabel: pairing.peerLabel, ownerName: pairing.ownerName, settings: nativeSettings(pairing.params),
    createdAt: pairing.createdAt, restored: pairing.restored)
}

/// The book's transitions. Each takes the stored bytes and hands back new ones, or throws `BookFailure`.
private struct UniffiBookCore: BookCore {
  func empty() -> Data { CoreFfi.bookEmpty() }

  func view(_ book: Data) throws -> BookView {
    let view = try guardBook { try CoreFfi.bookView(book: book) }
    return BookView(
      pairings: view.pairings.map(nativePairing),
      vaults: view.vaults.map { held -> BookVault in
        let state: PinStatus
        switch held.state {
        case .provisional: state = .provisional
        case .checked: state = .checked
        case let .inactive(successor): state = .inactive(successor: successor)
        }
        return BookVault(
          pairing: held.pairing, role: nativeRole(held.role), state: state, pin: nativePin(held.vault),
          legacyKey: held.legacyKey)
      },
      successors: view.successors.map {
        BookSuccessor(vault: VaultKey(chainId: $0.vault.chainId, safe: $0.vault.safe), pairing: nativePairing($0.pairing))
      })
  }

  func fromRecordJson(_ json: Data, accounts: [String]) throws -> Data {
    try guardBook { try CoreFfi.bookFromRecordJson(json: json, accounts: accounts) }
  }

  func record(_ book: Data, pairing: Data) throws -> PairingRecord {
    try guardBook { nativeRecord(try CoreFfi.bookRecord(book: book, pairing: pairing)) }
  }

  func slotPlan(_ book: Data, chainId: UInt64) throws -> SlotPlanData {
    try guardBook {
      let plan = try CoreFfi.bookSlotPlan(book: book, chainId: chainId)
      return SlotPlanData(
        slots: plan.slots.map { VaultSlotData(chainId: $0.chainId, safe: $0.safe, delay: $0.delay, real: $0.real) },
        reserves: plan.reserves)
    }
  }

  func planned(_ book: Data, pairing: Data, salt: Data) throws -> Data {
    try guardBook { try CoreFfi.bookPlanned(book: book, pairing: pairing, salt: salt) }
  }

  func verified(_ book: Data, vault: VaultKey, reads: [Data]) throws -> Data {
    try guardBook {
      try CoreFfi.bookVerified(book: book, vault: ffiVaultKey(vault), reads: CoreFfi.VaultSnapshot(results: reads))
    }
  }

  func staged(_ book: Data, vault: VaultKey, replacement: VaultPin, successor: PairingRecord, safeNonce: String) throws
    -> Data
  {
    try guardBook {
      try CoreFfi.bookStaged(
        book: book, vault: ffiVaultKey(vault), replacement: ffiPin(replacement), successor: ffiRecord(successor),
        safeNonce: safeNonce)
    }
  }

  func handingOver(_ book: Data, vault: VaultKey, replacement: VaultPin, safeNonce: String) throws -> Data {
    try guardBook {
      try CoreFfi.bookHandingOver(
        book: book, vault: ffiVaultKey(vault), replacement: ffiPin(replacement), safeNonce: safeNonce)
    }
  }

  func cosigned(_ book: Data, vault: VaultKey) throws -> Data {
    try guardBook { try CoreFfi.bookCosigned(book: book, vault: ffiVaultKey(vault)) }
  }

  func replaced(_ book: Data, vault: VaultKey, reads: [Data]) throws -> Data {
    try guardBook {
      try CoreFfi.bookReplaced(book: book, vault: ffiVaultKey(vault), reads: CoreFfi.VaultSnapshot(results: reads))
    }
  }

  func forget(_ book: Data, vault: VaultKey) throws -> Data {
    try guardBook { try CoreFfi.bookForget(book: book, vault: ffiVaultKey(vault)) }
  }

  func abandon(_ book: Data) throws -> Data { try guardBook { try CoreFfi.bookAbandon(book: book) } }

  func renamed(_ book: Data, pairing: Data, name: String) throws -> Data {
    try guardBook { try CoreFfi.bookRenamed(book: book, pairing: pairing, name: name) }
  }

  func delayNonceReads(_ book: Data, vault: VaultKey) throws -> [ChainCallData] {
    try guardBook {
      try CoreFfi.bookDelayNonceReads(book: book, vault: ffiVaultKey(vault)).map { ChainCallData(to: $0.to, data: $0.data) }
    }
  }

  func maxOwnedVaults() -> Int { Int(CoreFfi.maxOwnedVaults()) }

  func maxGuardedVaults() -> Int { Int(CoreFfi.maxGuardedVaults()) }
}
