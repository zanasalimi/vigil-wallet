package app.vigil.signer.core

import app.vigil.signer.logic.AttemptCheck
import app.vigil.signer.logic.AttemptClock
import app.vigil.signer.logic.AttemptCore
import app.vigil.signer.logic.OutcomeKind
import app.vigil.signer.ui.Copy
import app.vigil.signer.ui.guardedReason
import app.vigil.signer.ui.reason
import uniffi.vigil_core_ffi.Asset
import uniffi.vigil_core_ffi.BookException
import uniffi.vigil_core_ffi.DelayReads
import uniffi.vigil_core_ffi.FeeInput
import uniffi.vigil_core_ffi.GuardianCandidate
import uniffi.vigil_core_ffi.GuardianException
import uniffi.vigil_core_ffi.GuardianKey
import uniffi.vigil_core_ffi.PairKey
import uniffi.vigil_core_ffi.Clock as FfiClock
import uniffi.vigil_core_ffi.WordAnswer
import uniffi.vigil_core_ffi.bookAbandon
import uniffi.vigil_core_ffi.bookCosigned
import uniffi.vigil_core_ffi.bookDelayNonceReads
import uniffi.vigil_core_ffi.bookEmpty
import uniffi.vigil_core_ffi.bookForget
import uniffi.vigil_core_ffi.bookFromRecordJson
import uniffi.vigil_core_ffi.bookHandingOver
import uniffi.vigil_core_ffi.bookPlanned
import uniffi.vigil_core_ffi.bookRecord
import uniffi.vigil_core_ffi.bookRenamed
import uniffi.vigil_core_ffi.bookReplaceGuardian
import uniffi.vigil_core_ffi.bookReplaced
import uniffi.vigil_core_ffi.bookSlotPlan
import uniffi.vigil_core_ffi.bookStaged
import uniffi.vigil_core_ffi.bookVerified
import uniffi.vigil_core_ffi.bookView
import uniffi.vigil_core_ffi.BookPairing as FfiBookPairing
import uniffi.vigil_core_ffi.GuardianRequest as FfiGuardianRequest
import uniffi.vigil_core_ffi.PinState as FfiPinState
import uniffi.vigil_core_ffi.RecoveredVault as FfiRecoveredVault
import uniffi.vigil_core_ffi.ReleaseTicket as FfiReleaseTicket
import uniffi.vigil_core_ffi.VaultKey as FfiVaultKey
import uniffi.vigil_core_ffi.VaultRole as FfiVaultRole
import uniffi.vigil_core_ffi.Frame
import uniffi.vigil_core_ffi.FrameException
import uniffi.vigil_core_ffi.PairException
import uniffi.vigil_core_ffi.PairParams
import uniffi.vigil_core_ffi.Pairing
import uniffi.vigil_core_ffi.VaultException
import uniffi.vigil_core_ffi.frameDecode
import uniffi.vigil_core_ffi.frameEncode
import uniffi.vigil_core_ffi.PairedRecord as FfiPairedRecord
import uniffi.vigil_core_ffi.pairReleaseReply
import uniffi.vigil_core_ffi.pairSignMove
import uniffi.vigil_core_ffi.pairVaultCode
import uniffi.vigil_core_ffi.pairSignPlan
import uniffi.vigil_core_ffi.pairSignReleaseRequest
import uniffi.vigil_core_ffi.pairVerifyMove
import uniffi.vigil_core_ffi.pairVerifyPlan
import uniffi.vigil_core_ffi.pairVerifyReleaseReply
import uniffi.vigil_core_ffi.pairVerifyReleaseRequest
import uniffi.vigil_core_ffi.vaultPlan
import uniffi.vigil_core_ffi.vaultVerify
import uniffi.vigil_core_ffi.VaultSnapshot
import uniffi.vigil_core_ffi.AssetInfo
import uniffi.vigil_core_ffi.ChainHead
import uniffi.vigil_core_ffi.HardwareBinding
import uniffi.vigil_core_ffi.HardwareException
import uniffi.vigil_core_ffi.HardwareKind
import uniffi.vigil_core_ffi.Permit2Read
import uniffi.vigil_core_ffi.PolicyOutcome
import uniffi.vigil_core_ffi.ReasonCode
import uniffi.vigil_core_ffi.Requester
import uniffi.vigil_core_ffi.Severity
import uniffi.vigil_core_ffi.SignContext
import uniffi.vigil_core_ffi.SignException
import uniffi.vigil_core_ffi.SignRequest
import uniffi.vigil_core_ffi.SimulationStatus
import uniffi.vigil_core_ffi.SlotId
import uniffi.vigil_core_ffi.SummaryKind
import uniffi.vigil_core_ffi.VaultRef
import uniffi.vigil_core_ffi.Verdict
import uniffi.vigil_core_ffi.VaultActionKind
import uniffi.vigil_core_ffi.SafeOperation
import uniffi.vigil_core_ffi.replaceGuardianRequest
import uniffi.vigil_core_ffi.replaceGuardianRequestMatching
import uniffi.vigil_core_ffi.ReplaceGuardian as FfiReplaceGuardian
import uniffi.vigil_core_ffi.SafeTx as FfiSafeTx
import uniffi.vigil_core_ffi.VaultConfig as FfiVaultConfig
import uniffi.vigil_core_ffi.VaultParams as FfiVaultParams
import uniffi.vigil_core_ffi.Amount as FfiAmount
import uniffi.vigil_core_ffi.ChipKind as FfiChipKind
import uniffi.vigil_core_ffi.Intent as FfiIntent
import uniffi.vigil_core_ffi.IntentResult as FfiIntentResult
import uniffi.vigil_core_ffi.TypedDataKind
import uniffi.vigil_core_ffi.OrderItem as FfiOrderItem
import uniffi.vigil_core_ffi.Confirmation as FfiConfirmation
import uniffi.vigil_core_ffi.KdfParams as FfiKdfParams
import uniffi.vigil_core_ffi.BackupException
import uniffi.vigil_core_ffi.KeyException
import uniffi.vigil_core_ffi.OpenedBackup as FfiBackup
import uniffi.vigil_core_ffi.Prepared as FfiPrepared
import uniffi.vigil_core_ffi.Seed as FfiSeed
import uniffi.vigil_core_ffi.Session as FfiSession
import uniffi.vigil_core_ffi.WalletEntry as FfiWalletEntry
import uniffi.vigil_core_ffi.WalletException
import uniffi.vigil_core_ffi.WalletKind as FfiWalletKind
import uniffi.vigil_core_ffi.WalletReconciled as FfiWalletReconciled
import uniffi.vigil_core_ffi.Reconciled as FfiReconciled
import uniffi.vigil_core_ffi.UnlockException
import uniffi.vigil_core_ffi.VerifyException
import uniffi.vigil_core_ffi.FilterEntry as FfiFilterEntry
import uniffi.vigil_core_ffi.WordCount as FfiWordCount

/**
 * The only file that knows the shapes the uniffi bindings generate. It maps each call onto
 * [KeyCore] and nothing more: no rule, no policy and no key handling is decided here.
 */
class UniffiKeyCore : KeyCore {
  override fun bip39Words(): List<String> = uniffi.vigil_core_ffi.bip39Words()

  override fun generateSeed(wordCount: WordCount): CoreSeed =
    guardKey {
      Held(FfiSeed.generate(if (wordCount == WordCount.TwentyFour) FfiWordCount.TWENTY_FOUR else FfiWordCount.TWELVE))
    }

  override fun seedFromWordIndices(packed: ByteArray): CoreSeed = guardKey { Held(FfiSeed.fromWordIndices(packed)) }

  override fun calibrateKdf(): KdfParams =
    guardKey { uniffi.vigil_core_ffi.calibrateKdf().let { KdfParams(it.memoryKib, it.iterations, it.parallelism) } }

  override fun calibrateBackupKdf(): KdfParams =
    guardKey { uniffi.vigil_core_ffi.calibrateBackupKdf().let { KdfParams(it.memoryKib, it.iterations, it.parallelism) } }

  override fun provision(
    seed: CoreSeed,
    password: ByteArray,
    params: KdfParams,
    presenceKeyA: ByteArray?,
    presenceKeyB: ByteArray?,
    hardware: HardwareDevice,
  ): Provisioned =
    guardKey {
      val held = seed as Held
      uniffi.vigil_core_ffi.provision(
        held.seed, password, FfiKdfParams(params.memoryKib, params.iterations, params.parallelism),
        presenceKeyA, presenceKeyB, Binding(hardware),
      ).let { Provisioned(it.slotA, it.slotB, it.storeA, it.storeB, it.installSalt, it.filter) }
    }

  override fun wakeMatches(page: FeedPage, installSalt: ByteArray, filter: ByteArray): Boolean =
    try {
      uniffi.vigil_core_ffi.wakeMatches(page.envelope, page.requestHash, installSalt, filter)
    } catch (_: VerifyException) {
      throw KeyFailure(KeyFailureCode.Internal)
    }

  override fun unlock(password: ByteArray, slotA: ByteArray, slotB: ByteArray, hardware: HardwareDevice): CoreSession =
    guardUnlock { Opened(uniffi.vigil_core_ffi.unlock(password, slotA, slotB, Binding(hardware))) }

  // Normalising and the rules for a new password are the core's alone.
  override fun normalisePassword(text: String): ByteArray = uniffi.vigil_core_ffi.normalisePassword(text)

  override fun passwordSettable(password: ByteArray): Boolean =
    try {
      uniffi.vigil_core_ffi.passwordRules(password).let { it.length && it.notCommon && it.notRepeated }
    } catch (_: KeyException) {
      false
    }

  override fun passwordScore(password: ByteArray): Int =
    try {
      uniffi.vigil_core_ffi.passwordRules(password).score.toInt()
    } catch (_: KeyException) {
      0
    }

  override val book: BookCore = UniffiBookCore

  override val attempts: AttemptCore = UniffiAttemptCore

  override val wallets: WalletCore = UniffiWalletCore

  override fun unlockWithKeys(keyA: ByteArray, keyB: ByteArray, slotA: ByteArray, slotB: ByteArray): CoreSession =
    guardUnlock { Opened(uniffi.vigil_core_ffi.unlockWithKeys(keyA, keyB, slotA, slotB)) }

  override fun passphraseAcceptable(passphrase: ByteArray): Boolean =
    uniffi.vigil_core_ffi.passphraseStrength(passphrase).acceptable

  override fun openBackup(file: ByteArray, passphrase: ByteArray): CoreBackup =
    guardBackup { OpenedFile(uniffi.vigil_core_ffi.openBackup(file, passphrase)) }

  override fun restore(
    backup: CoreBackup,
    password: ByteArray,
    params: KdfParams,
    presenceKeyA: ByteArray?,
    presenceKeyB: ByteArray?,
    hardware: HardwareDevice,
  ): Provisioned =
    guardKey {
      val opened = backup as OpenedFile
      uniffi.vigil_core_ffi.restore(
        opened.backup, password, FfiKdfParams(params.memoryKib, params.iterations, params.parallelism),
        presenceKeyA, presenceKeyB, Binding(hardware),
      ).let { Provisioned(it.slotA, it.slotB, it.storeA, it.storeB, it.installSalt, it.filter) }
    }

  private class OpenedFile(val backup: FfiBackup) : CoreBackup {
    override fun walletList(): ByteArray? = backup.walletList()

    override fun close() = backup.close()
  }

  private class Held(val seed: FfiSeed) : CoreSeed {
    override fun wordIndices(): ByteArray = seed.wordIndices()

    override fun close() = seed.close()
  }

  private class Binding(private val device: HardwareDevice) : HardwareBinding {
    override fun kind(): HardwareKind = HardwareKind.HMAC

    override fun derive(slot: SlotId, input: ByteArray): ByteArray =
      try {
        device.derive(if (slot == SlotId.A) SlotLetter.A else SlotLetter.B, input)
      } catch (failure: HardwareFailure) {
        throw when (failure.code) {
          HardwareFailureCode.Unavailable -> HardwareException.Unavailable()
          HardwareFailureCode.Invalidated -> HardwareException.Invalidated()
          HardwareFailureCode.Failed -> HardwareException.Failed()
        }
      }
  }

  private class Opened(private val session: FfiSession) : CoreSession {
    // The core draws a new salt on every mint, so a replacement is minted once per attempt. Preparing, signing,
    // the re-check after a failed PIN and the staged pin must all name the same canceller.
    private val replacements = AttemptCache<VaultRequest.ReplaceGuardian, FfiReplaceGuardian> { it.ticket.destroy() }

    private fun minted(chainId: ULong, replace: VaultRequest.ReplaceGuardian): FfiReplaceGuardian =
      replacements.get(replace) {
        val own = replace.own
        val proposed = replace.proposed
        // The owner's replacement is built from the stored book and its pairing with the new guardian, so the vault
        // and the guardian are the ones those hold and never ones the app named. The guardian takes the canceller's
        // salt from the owner's transaction and signs nothing the core does not rebuild byte for byte.
        if (own != null) {
          bookReplaceGuardian(own.book, VaultKey(chainId, replace.config.safe).toFfi(), own.successor.toFfi(), replace.owners, replace.modules, replace.safeNonce)
        } else if (proposed == null) {
          replaceGuardianRequest(replace.config.toFfi(chainId), replace.owners, replace.modules, replace.newGuardian, replace.safeNonce)
        } else {
          replaceGuardianRequestMatching(replace.config.toFfi(chainId), replace.owners, replace.modules, replace.newGuardian, replace.safeNonce, proposed.toFfi(chainId))
        }
      }

    // A replacement's request holds the cached ticket, which must outlive this call, so only the others are freed.
    private fun SignRequest.finish(input: SignInput) {
      if (input.kind != RequestKind.ReplaceGuardian) destroy()
    }

    override fun slot(): SlotLetter = if (session.slot() == SlotId.A) SlotLetter.A else SlotLetter.B

    override fun walletListFallback(): ByteArray = guardWallet { session.walletListFallback() }

    override fun walletListCreate(book: ByteArray, restored: ByteArray?): WalletReconciledData =
      guardWallet { session.walletListCreate(book, restored).toData() }

    override fun walletListReconcile(list: ByteArray, book: ByteArray): WalletReconciledData =
      guardWallet { session.walletListReconcile(list, book).toData() }

    override fun walletListAddOwner(list: ByteArray, index: UInt): WalletChangeSetData =
      guardWallet { session.walletListAddOwner(list, index).let { WalletChangeSetData(it.list, it.added.map(FfiWalletEntry::toData)) } }

    override fun ownerAccountAddresses(): List<String> = guardWallet { session.ownerAccountAddresses() }

    override fun firstWalletIndex(): UInt = guardWallet { session.firstWalletIndex() }

    override fun walletAddresses(list: ByteArray): List<String> = guardWallet { session.walletAddresses(list) }

    override fun walletAddDerived(list: ByteArray, name: String): WalletChangeData =
      guardWallet { session.walletAddDerived(list, name).let { WalletChangeData(it.list, it.entry.toData()) } }

    override fun walletAddWatch(list: ByteArray, address: String, name: String): WalletChangeData =
      guardWallet { session.walletAddWatch(list, address, name).let { WalletChangeData(it.list, it.entry.toData()) } }

    override fun walletImportPreview(list: ByteArray, privateKey: ByteArray): String =
      guardWallet { session.walletImportPreview(list, privateKey) }

    override fun walletImport(list: ByteArray, privateKey: ByteArray, name: String): WalletImportedData =
      guardWallet { session.walletImport(list, privateKey, name).let { WalletImportedData(it.list, it.entry.toData(), it.slotBlob) } }

    override fun walletRemove(list: ByteArray, book: ByteArray, id: UInt, password: ByteArray?, hardware: HardwareDevice): WalletRemovedData =
      guardWallet { session.walletRemove(list, book, id, password, Binding(hardware)).let { WalletRemovedData(it.reconciled.toData(), it.slotBlob) } }

    override fun walletDiscoveryAddresses(list: ByteArray): List<String> = guardWallet { session.walletDiscoveryAddresses(list) }

    override fun walletDiscover(list: ByteArray, book: ByteArray, activity: List<Boolean>): WalletChangeSetData =
      guardWallet { session.walletDiscover(list, book, activity).let { WalletChangeSetData(it.list, it.added.map(FfiWalletEntry::toData)) } }

    override fun updateFilter(installSalt: ByteArray, filter: ByteArray, previousInserts: ByteArray, own: List<FilterEntry>): FilterUpdate =
      guardKey {
        session.updateFilter(installSalt, filter, previousInserts, own.map { FfiFilterEntry(it.chainId, it.address) })
          .let { FilterUpdate(it.filter, it.inserts) }
      }

    override fun decoyAddress(index: UInt): String = guardKey { session.decoyAddress(index) }

    override fun reservesAccountZero(): Boolean = guardKey { session.reservesAccountZero() }

    override fun reserveAccountZero(guardian: String): ByteArray? = guardKey { session.reserveAccountZero(guardian) }

    override fun migratedSlot(): ByteArray? = guardKey { session.migratedSlot() }

    override fun guardianAddress(key: GuardianKeyRef): String = guardKey { session.guardianAddress(key.toFfi()) }

    override fun beginMain(wallets: ByteArray, wallet: UInt, label: String, ownerName: String, settings: PairingSettings): CorePairing =
      guardPair {
        Exchange(Pairing.beginMain(session, wallets, wallet, label, ownerName, PairParams(settings.chainId, settings.cooldownSecs, settings.expirationSecs)), session)
      }

    override fun beginGuardian(label: String, book: ByteArray, usedOnChain: List<Boolean>): CorePairing =
      guardPair { Exchange(Pairing.beginGuardian(session, label, book, usedOnChain), session) }

    override fun readPlan(record: PairingRecord, parts: List<String>): PlannedVault =
      guardPair { planned(pairVerifyPlan(record.toFfi(), frameDecode(parts, nowSeconds()))) }

    override fun bookProvisional(book: ByteArray, pairing: ByteArray, pin: VaultPin): ByteArray =
      guardBook { session.bookProvisional(book, pairing, pin.toFfi()) }

    override fun bookJoined(book: ByteArray, pairing: ByteArray, moved: List<String>, reads: List<ByteArray>): ByteArray =
      guardBook {
        val frame = try {
          frameDecode(moved, nowSeconds())
        } catch (_: FrameException) {
          throw BookFailure(BookFailureCode.Mismatch)
        }
        session.bookJoined(book, pairing, frame, VaultSnapshot(reads))
      }

    override fun signMove(account: UInt, record: PairingRecord, pin: VaultPin): List<String> =
      guardPair { frameEncode(pairSignMove(session, account, record.toFfi(), pin.safe, pin.delay, pin.canceller)) }

    override fun vaultCode(book: ByteArray, vault: VaultKey): List<String> =
      guardPair { frameEncode(pairVaultCode(session, book, vault.toFfi())) }

    override fun signPlan(account: UInt, record: PairingRecord, salt: ByteArray): List<String> =
      guardPair { frameEncode(pairSignPlan(session, account, record.toFfi(), salt)) }

    override fun signRelease(account: UInt, record: PairingRecord, chainId: ULong, tx: VaultRequest.Safe, ownerSignature: ByteArray): List<String> =
      guardPair { frameEncode(pairSignReleaseRequest(session, account, record.toFfi(), tx.toFfi(chainId), ownerSignature)) }

    override fun readRelease(book: ByteArray, parts: List<String>): ReleaseTicket =
      guardPair {
        val seen = pairVerifyReleaseRequest(book, frameDecode(parts, nowSeconds()))
        Ticket(seen.ticket, ReleasedRequest(seen.tx.chainId, seen.tx.toNative(), seen.safeTxHash))
      }

    override fun answerRelease(book: ByteArray, ticket: ReleaseTicket, signature: ByteArray): List<String> =
      guardPair { frameEncode(pairReleaseReply(book, (ticket as Ticket).ticket, signature)) }

    override fun readAnswer(record: PairingRecord, chainId: ULong, tx: VaultRequest.Safe, parts: List<String>): ByteArray =
      guardPair {
        // A signature carries no expiry, so the clock does not matter here.
        pairVerifyReleaseReply(record.toFfi(), tx.toFfi(chainId), frameDecode(parts, nowSeconds())).signature
      }

    override fun recovered(book: ByteArray, vault: RecoveredVaultData, reads: List<ByteArray>, vouched: Boolean): RecoveredBook =
      guardBook {
        // Every guardian key this persona could hold, always all of them, so the time taken says nothing about which one matched.
        val candidates = (0 until GUARDIAN_KEYS).map { index -> GuardianKey.Tree(index.toUByte()) } + GuardianKey.Legacy
        val listed = guardKey { candidates.map { GuardianCandidate(it, session.guardianAddress(it)) } }
        val found = session.recoverVault(
          book,
          listed,
          FfiRecoveredVault(vault.role.toFfi(), vault.account, vault.config.toFfi(vault.chainId), vault.foundAt),
          VaultSnapshot(reads),
          vouched,
        )
        RecoveredBook(found.book, found.reserveAccountZero, found.pinned)
      }

    override fun guardianCancel(book: ByteArray, vault: VaultKey, newTxNonce: String, reads: DelayReadsData, fee: FeeFields): GuardianRequest =
      guardGuardian { Built(session.guardianCancel(book, vault.toFfi(), newTxNonce, DelayReads(reads.txNonce, reads.queueNonce), fee.toFfi())) }

    override fun guardianRelease(book: ByteArray, ticket: ReleaseTicket, chainId: ULong, replace: VaultRequest.ReplaceGuardian?): GuardianRequest =
      guardGuardian {
        val admin = replace?.let { guardSign { minted(chainId, it) }.ticket }
        Built(session.guardianRelease(book, (ticket as Ticket).ticket, admin))
      }

    override fun guardianSweep(book: ByteArray, vault: VaultKey, wallets: ByteArray, toWallet: UInt, balance: String, fee: FeeFields): GuardianRequest =
      guardGuardian { Built(session.guardianSweep(book, vault.toFfi(), wallets, toWallet, balance, fee.toFfi())) }

    override fun guardianPrepare(request: GuardianRequest, verdicts: List<VerdictData>, context: ContextData): Prepared =
      guardSign {
        session.guardianPrepare((request as Built).request, verdicts.toFfi(), context.toFfi(emptyList())).let { toPrepared(it, context) }
      }

    override fun guardianSign(
      book: ByteArray,
      request: GuardianRequest,
      verdicts: List<VerdictData>,
      context: ContextData,
      confirmDigest: ByteArray,
      confirmation: Confirmation,
      hardware: HardwareDevice,
    ): ByteArray =
      guardSign {
        session.guardianSign(book, (request as Built).request, verdicts.toFfi(), context.toFfi(emptyList()), confirmDigest, confirmation.toFfi(), Binding(hardware))
      }

    override fun revealGuardianWords(password: ByteArray, hardware: HardwareDevice): ByteArray =
      guardKey { session.revealGuardianWords(password, Binding(hardware)) }

    override fun checkGuardianWords(answers: List<Pair<Int, Int>>): Boolean =
      guardKey { session.checkGuardianWords(answers.map { WordAnswer(it.first.toUByte(), it.second.toUShort()) }) }

    override fun restoreGuardianEntropy(words: CoreSeed, book: ByteArray): ByteArray =
      guardKey { session.restoreGuardianEntropy((words as Held).seed, book) }

    override fun replacement(chainId: ULong, replace: VaultRequest.ReplaceGuardian): GuardianReplacement =
      guardSign {
        val built = minted(chainId, replace)
        val after = built.config
        GuardianReplacement(
          built.tx.toNative(),
          VaultConfigData(after.safe, after.delay, after.canceller, after.owner, after.guardian, after.cooldownSecs, after.expirationSecs),
        )
      }

    override fun vaultHolds(chainId: ULong, config: VaultConfigData, snapshot: List<ByteArray>): Boolean =
      try {
        vaultVerify(config.toFfi(chainId), VaultSnapshot(snapshot))
        true
      } catch (_: VaultException) {
        false
      }

    override fun planVault(chainId: ULong, owner: String, guardian: String, cooldownSecs: UInt, salt: ByteArray): PlannedVault =
      try {
        planned(FfiVaultParams(chainId, owner, guardian, cooldownSecs, salt))
      } catch (error: PairFailure) {
        throw SignFailure(SignFailureCode.Refused)
      }

    override fun prepare(input: SignInput, wallets: ByteArray): Prepared =
      guardSign {
        val request = input.request(::minted)
        try {
          session.prepare(request, input.verdicts.toFfi(), input.context.toFfi(input.vaults), wallets).let { toPrepared(it, input.context) }
        } finally {
          request.finish(input)
        }
      }

    override fun intentOptions(input: SignInput, from: String): IntentOptions? =
      guardSign {
        val request = input.request(::minted)
        try {
          uniffi.vigil_core_ffi.intentOptions(request, from, input.vaults.map { it.toFfi() })?.let { options ->
            IntentOptions(
              chips = options.chips.map {
                IntentChip(
                  it.id,
                  it.label,
                  when (it.kind) {
                    FfiChipKind.DERIVED -> ChipKind.Derived
                    FfiChipKind.DECOY -> ChipKind.Decoy
                    FfiChipKind.NOT_SURE -> ChipKind.NotSure
                  },
                )
              },
              does = options.does,
              row = options.row,
            )
          }
        } finally {
          request.finish(input)
        }
      }

    override fun compareChoice(input: SignInput, wallets: ByteArray, chipId: String): ChoiceResult =
      guardSign {
        val request = input.request(::minted)
        try {
          session.compareChoice(request, input.verdicts.toFfi(), input.context.toFfi(input.vaults), wallets, chipId).let {
            ChoiceResult(
              intent = intentData(it.intent),
              status = it.status?.let(::comparison),
              holdRequired = it.holdRequired,
              blocked = it.blocked,
              prepared = toPrepared(it.prepared, input.context),
            )
          }
        } finally {
          request.finish(input)
        }
      }

    override fun sign(
      input: SignInput,
      wallets: ByteArray,
      confirmDigest: ByteArray,
      confirmation: Confirmation,
      hardware: HardwareDevice,
    ): ByteArray =
      guardSign {
        val ffiConfirmation = when (confirmation) {
          is Confirmation.Presence -> FfiConfirmation.Presence(confirmation.signature)
          is Confirmation.Password -> FfiConfirmation.Password(confirmation.password)
        }
        val request = input.request(::minted)
        try {
          session.sign(request, input.verdicts.toFfi(), input.context.toFfi(input.vaults), wallets, confirmDigest, ffiConfirmation, Binding(hardware))
        } finally {
          request.finish(input)
        }
      }

    override fun storeOpen(sealed: ByteArray): ByteArray = guardKey { session.storeOpen(sealed) }

    override fun storeSeal(document: ByteArray): ByteArray = guardKey { session.storeSeal(document) }

    override fun changePassword(current: ByteArray?, newPassword: ByteArray, otherSlot: ByteArray, hardware: HardwareDevice): ByteArray =
      guardKey { session.changePassword(current, newPassword, otherSlot, Binding(hardware)) }

    override fun biometricKey(): ByteArray = guardKey { session.biometricKey() }

    override fun presenceKey(): ByteArray? = guardKey { session.presenceKey() }

    override fun replacePresenceKey(password: ByteArray, presenceKey: ByteArray?, hardware: HardwareDevice): ByteArray =
      guardKey { session.replacePresenceKey(password, presenceKey, Binding(hardware)) }

    override fun revealSeed(password: ByteArray, hardware: HardwareDevice): ByteArray =
      guardKey { session.revealSeed(password, Binding(hardware)) }

    override fun backupSeal(
      passphrase: ByteArray,
      params: KdfParams,
      file: ByteArray?,
      store: ByteArray,
      wallets: ByteArray,
      hardware: HardwareDevice,
    ): BackupWritten =
      guardKey {
        session.backupSeal(
          passphrase, FfiKdfParams(params.memoryKib, params.iterations, params.parallelism), file, store, wallets, Binding(hardware),
        ).let { BackupWritten(it.file, it.slotBlob) }
      }

    override fun sealOther(current: ByteArray?, newPassword: ByteArray, presenceKey: ByteArray?, hardware: HardwareDevice): SealedPersona =
      guardKey { session.sealOther(current, newPassword, presenceKey, Binding(hardware)).let { SealedPersona(it.slot, it.store) } }

    override fun clearOther(current: ByteArray, hardware: HardwareDevice): SealedPersona =
      guardKey { session.clearOther(current, Binding(hardware)).let { SealedPersona(it.slot, it.store) } }

    override fun lock() {
      replacements.clear()
      session.lock()
    }

    override fun close() {
      replacements.clear()
      session.lock()
      session.close()
    }
  }
}

private inline fun <T> guardWallet(block: () -> T): T =
  try {
    block()
  } catch (error: WalletException) {
    throw WalletFailure(codeOf(error, WalletFailureCode.entries, WalletFailureCode.Internal))
  }

private fun FfiWalletKind.toData(): WalletKindData =
  when (this) {
    is FfiWalletKind.Derived -> WalletKindData.Derived(index)
    is FfiWalletKind.Imported -> WalletKindData.Imported(slot)
    FfiWalletKind.Watch -> WalletKindData.Watch
  }

private fun FfiWalletEntry.toData(): WalletEntryData = WalletEntryData(id, kind.toData(), name, address, canSign)

private fun FfiReconciled.toData(): ReconciledData =
  when (this) {
    is FfiReconciled.ImportListed -> ReconciledData.ImportListed(id, slot)
    is FfiReconciled.OwnerListed -> ReconciledData.OwnerListed(id, index)
    is FfiReconciled.BecameGuardian -> ReconciledData.BecameGuardian(id, name)
    is FfiReconciled.Unlisted -> ReconciledData.Unlisted(kind.toData())
  }

private fun FfiWalletReconciled.toData(): WalletReconciledData = WalletReconciledData(list, changes.map { it.toData() }, unlisted.toInt())

/** The wallet list's pure functions, mapped onto the generated free functions. */
private object UniffiWalletCore : WalletCore {
  override fun maxWallets(): Int = uniffi.vigil_core_ffi.maxWallets().toInt()

  override fun view(list: ByteArray): WalletListViewData =
    guardWallet {
      uniffi.vigil_core_ffi.walletListView(list).let {
        WalletListViewData(it.entries.map(FfiWalletEntry::toData), it.firstIndex, it.nextIndex, it.full, it.keysExhausted, it.discoveryPending, it.backupStale)
      }
    }

  override fun nameCheck(list: ByteArray, name: String, renaming: UInt?): String =
    guardWallet { uniffi.vigil_core_ffi.walletNameCheck(list, name, renaming) }

  override fun rename(list: ByteArray, id: UInt, name: String): ByteArray =
    guardWallet { uniffi.vigil_core_ffi.walletListRename(list, id, name) }

  override fun markBackedUp(list: ByteArray): ByteArray = guardWallet { uniffi.vigil_core_ffi.walletListMarkBackedUp(list) }

  override fun padAddress(position: Int): String = uniffi.vigil_core_ffi.padWalletAddress(position.toUByte())
}

private inline fun <T> guardKey(block: () -> T): T =
  try {
    block()
  } catch (error: KeyException) {
    throw KeyFailure(codeOf(error, KeyFailureCode.entries, KeyFailureCode.Internal))
  }

private const val MILLIS_PER_SECOND = 1000L

private inline fun <T> guardPair(block: () -> T): T =
  try {
    block()
  } catch (error: PairException.Book) {
    throw BookFailure(codeOf(error.error, BookFailureCode.entries, BookFailureCode.Internal)).asPairFailure()
  } catch (error: PairException) {
    throw PairFailure(codeOf(error, PairFailureCode.entries, PairFailureCode.Internal))
  } catch (error: BookException) {
    throw BookFailure(codeOf(error, BookFailureCode.entries, BookFailureCode.Internal)).asPairFailure()
  } catch (error: FrameException) {
    throw PairFailure(codeOf(error, PairFailureCode.entries, PairFailureCode.Internal))
  }

private fun planned(params: FfiVaultParams): PlannedVault =
  try {
    val config = vaultPlan(params).config
    PlannedVault(
      config.chainId, config.owner, config.guardian, config.cooldownSecs, config.expirationSecs,
      config.safe, config.delay, config.canceller,
    )
  } catch (error: VaultException) {
    throw PairFailure(PairFailureCode.BadParams)
  }

/** The core's exchange object and the session whose key signs its statements, behind plain types. */
private class Exchange(private val pairing: Pairing, private val session: FfiSession) : CorePairing {
  override fun frames(): List<String> = guardPair { frameEncode(pairing.frame(session)) }

  override fun accept(parts: List<String>) = guardPair { pairing.accept(frameDecode(parts, nowSeconds())) }

  override fun code(): String = guardPair { pairing.code() }

  override fun confirm(matches: Boolean, book: ByteArray): Confirmed? =
    guardPair { pairing.confirm(matches, session, book)?.let { Confirmed(it.record.toNative(), it.book) } }

  override fun close() = pairing.close()
}

private class Ticket(val ticket: FfiReleaseTicket, override val request: ReleasedRequest) : ReleaseTicket {
  override val vault: VaultKey get() = ticket.vault().let { VaultKey(it.chainId, it.safe) }

  override val expiresAt: ULong get() = ticket.expiresAt()

  override fun close() = ticket.close()
}

private class Built(val request: FfiGuardianRequest) : GuardianRequest {
  override fun close() = request.close()
}

private fun nowSeconds(): ULong = System.currentTimeMillis().div(MILLIS_PER_SECOND).toULong()

private const val GUARDIAN_KEYS = 64
private const val INTENT_UNSURE = "intent_unsure"

private inline fun <T> guardBackup(block: () -> T): T =
  try {
    block()
  } catch (error: BackupException) {
    throw BackupFailure(codeOf(error, BackupFailureCode.entries, BackupFailureCode.Internal))
  }

private inline fun <T> guardUnlock(block: () -> T): T =
  try {
    block()
  } catch (error: UnlockException) {
    throw UnlockFailure(codeOf(error, UnlockFailureCode.entries, UnlockFailureCode.Internal))
  }

private inline fun <T> guardSign(block: () -> T): T =
  try {
    block()
  } catch (error: SignException) {
    val reasons = when (error) {
      is SignException.Refused -> error.reasons.map(::wire)
      is SignException.Blocked -> error.reasons.map(::wire)
      else -> emptyList()
    }
    throw SignFailure(codeOf(error, SignFailureCode.entries, SignFailureCode.Internal), reasons)
  }

// The generated error classes are named after the Rust variants, as are the codes here. A core
// that still names the secret a PIN reports the same errors under their earlier names.
private fun <E : Enum<E>> codeOf(error: Throwable, codes: List<E>, fallback: E): E {
  val name = error.javaClass.simpleName.let { EARLIER_NAMES[it] ?: it }
  return codes.firstOrNull { it.name == name } ?: fallback
}

private val EARLIER_NAMES = mapOf("WrongPin" to "WrongPassword", "InvalidPin" to "InvalidPassword", "PinsEqual" to "PasswordsEqual")

private fun wire(code: ReasonCode): String = code.name.lowercase()

private fun SignInput.request(replacement: (ULong, VaultRequest.ReplaceGuardian) -> FfiReplaceGuardian): SignRequest =
  when (kind) {
    RequestKind.Transaction -> SignRequest.Transaction(wallet, chainId, payload)
    RequestKind.PersonalMessage -> SignRequest.PersonalMessage(wallet, chainId, payload)
    RequestKind.TypedData -> SignRequest.TypedData(wallet, chainId, payload)
    RequestKind.SafeTx -> {
      val tx = vault as? VaultRequest.Safe ?: throw SignFailure(SignFailureCode.Refused)
      SignRequest.SafeTx(wallet, tx.toFfi(chainId), null)
    }
    RequestKind.VaultCreate -> {
      val create = vault as? VaultRequest.Create ?: throw SignFailure(SignFailureCode.Refused)
      SignRequest.VaultCreate(
        wallet,
        FfiVaultParams(chainId, create.owner, create.guardian, create.cooldownSecs, create.salt),
        create.nonce,
        create.maxFeePerGas,
        create.maxPriorityFeePerGas,
      )
    }
    // Only the core can mint the ticket, and it does so from fresh reads of the vault's owners and modules.
    RequestKind.ReplaceGuardian -> {
      val replace = vault as? VaultRequest.ReplaceGuardian ?: throw SignFailure(SignFailureCode.Refused)
      val built = replacement(chainId, replace)
      SignRequest.SafeTx(wallet, built.tx, built.ticket)
    }
  }

private fun VaultRequest.Safe.toFfi(chainId: ULong): FfiSafeTx =
  FfiSafeTx(
    chainId, safe, to, value, data,
    when (operation) {
      SafeOperationData.Call -> SafeOperation.CALL
      SafeOperationData.DelegateCall -> SafeOperation.DELEGATE_CALL
    },
    nonce,
  )

private fun FfiSafeTx.toNative(): VaultRequest.Safe =
  VaultRequest.Safe(
    safe, to, value, data,
    when (operation) {
      SafeOperation.CALL -> SafeOperationData.Call
      SafeOperation.DELEGATE_CALL -> SafeOperationData.DelegateCall
    },
    nonce,
  )

private fun VaultConfigData.toFfi(chainId: ULong): FfiVaultConfig =
  FfiVaultConfig(chainId, safe, delay, canceller, owner, guardian, cooldownSecs, expirationSecs)

private fun List<VerdictData>.toFfi(): List<Verdict> = map { Verdict(it.envelope, it.requestHash, it.minBlock) }

private fun ContextData.toFfi(vaults: List<VaultPin>): SignContext =
  SignContext(
    requester = when (val r = requester) {
      RequesterData.Wallet -> Requester.Wallet
      is RequesterData.Dapp -> Requester.Dapp(r.domain)
    },
    clientCautions = clientCautions.map { ReasonCode.valueOf(it.uppercase()) },
    assets = assets.map { AssetInfo(it.token, it.symbol, it.decimals, it.listed) },
    head = head?.let { ChainHead(it.baseFeePerGas, it.gasLimit, it.timestamp) },
    l1FeeEstimate = l1FeeEstimate,
    intent = intent?.let(::ffiIntent),
    vaults = vaults.map { it.toFfi() },
    permit2Reads = permit2Reads.map { Permit2Read(it.token, it.spender, it.result) },
  )

private fun Confirmation.toFfi(): FfiConfirmation =
  when (this) {
    is Confirmation.Presence -> FfiConfirmation.Presence(signature)
    is Confirmation.Password -> FfiConfirmation.Password(password)
  }

private fun VaultPin.toFfi() = VaultRef(role.toFfi(), chainId, safe, delay, canceller, guardian, owner)

private fun VaultRef.toNative() = VaultPin(role.toNative(), chainId, safe, delay, canceller, guardian, owner)

private fun VaultKey.toFfi() = FfiVaultKey(chainId, safe)

private fun FeeFields.toFfi() = FeeInput(nonce, maxFeePerGas, maxPriorityFeePerGas, gasLimit)

private fun GuardianKeyRef.toFfi(): GuardianKey =
  when (this) {
    GuardianKeyRef.Legacy -> GuardianKey.Legacy
    is GuardianKeyRef.Tree -> GuardianKey.Tree(index.toUByte())
  }

private fun GuardianKey.toNative(): GuardianKeyRef =
  when (this) {
    GuardianKey.Legacy -> GuardianKeyRef.Legacy
    is GuardianKey.Tree -> GuardianKeyRef.Tree(index.toInt())
  }

private fun PairParams.toNative() = PairingSettings(chainId, cooldownSecs, expirationSecs)

private fun PairedRole.toFfi() = if (this == PairedRole.Main) uniffi.vigil_core_ffi.PairRole.MAIN else uniffi.vigil_core_ffi.PairRole.GUARDIAN

private fun PairingRecord.toFfi() = FfiPairedRecord(
  role = role.toFfi(),
  own = own,
  peer = peer,
  peerPubkey = peerPubkey,
  peerLabel = peerLabel,
  ownerName = ownerName,
  params = PairParams(settings.chainId, settings.cooldownSecs, settings.expirationSecs),
  createdAt = createdAt,
  transcript = transcript,
)

private fun FfiPairedRecord.toNative() = PairingRecord(
  role = if (role == uniffi.vigil_core_ffi.PairRole.MAIN) PairedRole.Main else PairedRole.Guardian,
  own = own,
  peer = peer,
  peerPubkey = peerPubkey,
  peerLabel = peerLabel,
  ownerName = ownerName,
  settings = params.toNative(),
  createdAt = createdAt,
  transcript = transcript,
)

private fun FfiVaultRole.toNative() = if (this == FfiVaultRole.OWNER) VaultRole.Owner else VaultRole.Guardian

private fun VaultRole.toFfi() = if (this == VaultRole.Owner) FfiVaultRole.OWNER else FfiVaultRole.GUARDIAN

private fun FfiBookPairing.toNative() = BookPairing(
  id = id,
  role = role.toNative(),
  key = when (val k = key) {
    is PairKey.Account -> PairKeyRef.Account(k.index)
    is PairKey.Guardian -> PairKeyRef.Guardian(k.key.toNative(), k.address)
  },
  own = own,
  peer = peer,
  peerLabel = peerLabel,
  ownerName = ownerName,
  settings = params.toNative(),
  createdAt = createdAt,
  restored = restored,
)

private inline fun <T> guardBook(block: () -> T): T =
  try {
    block()
  } catch (error: BookException) {
    throw BookFailure(codeOf(error, BookFailureCode.entries, BookFailureCode.Internal))
  }

private inline fun <T> guardGuardian(block: () -> T): T =
  try {
    block()
  } catch (error: GuardianException) {
    throw GuardianFailure(codeOf(error, GuardianFailureCode.entries, GuardianFailureCode.Internal))
  }

/** The book's transitions. Each takes the stored bytes and hands back new ones, or throws [BookFailure]. */
private object UniffiBookCore : BookCore {
  override fun empty(): ByteArray = bookEmpty()

  override fun view(book: ByteArray): BookView =
    guardBook {
      val view = bookView(book)
      BookView(
        pairings = view.pairings.map { it.toNative() },
        vaults = view.vaults.map {
          BookVault(
            pairing = it.pairing,
            role = it.role.toNative(),
            state = when (val state = it.state) {
              FfiPinState.Provisional -> PinStatus.Provisional
              FfiPinState.Checked -> PinStatus.Checked
              is FfiPinState.Inactive -> PinStatus.Inactive(state.successor)
            },
            pin = it.vault.toNative(),
            legacyKey = it.legacyKey,
          )
        },
        successors = view.successors.map { BookSuccessor(VaultKey(it.vault.chainId, it.vault.safe), it.pairing.toNative()) },
      )
    }

  override fun fromRecordJson(json: ByteArray, accounts: List<String>): ByteArray = guardBook { bookFromRecordJson(json, accounts) }

  override fun record(book: ByteArray, pairing: ByteArray): PairingRecord = guardBook { bookRecord(book, pairing).toNative() }

  override fun slotPlan(book: ByteArray, chainId: ULong): SlotPlanData =
    guardBook {
      bookSlotPlan(book, chainId).let { plan ->
        SlotPlanData(plan.slots.map { VaultSlotData(it.chainId, it.safe, it.delay, it.real) }, plan.reserves)
      }
    }

  override fun planned(book: ByteArray, pairing: ByteArray, salt: ByteArray): ByteArray = guardBook { bookPlanned(book, pairing, salt) }

  override fun verified(book: ByteArray, vault: VaultKey, reads: List<ByteArray>): ByteArray =
    guardBook { bookVerified(book, vault.toFfi(), VaultSnapshot(reads)) }

  override fun staged(book: ByteArray, vault: VaultKey, replacement: VaultPin, successor: PairingRecord, safeNonce: String): ByteArray =
    guardBook { bookStaged(book, vault.toFfi(), replacement.toFfi(), successor.toFfi(), safeNonce) }

  override fun handingOver(book: ByteArray, vault: VaultKey, replacement: VaultPin, safeNonce: String): ByteArray =
    guardBook { bookHandingOver(book, vault.toFfi(), replacement.toFfi(), safeNonce) }

  override fun cosigned(book: ByteArray, vault: VaultKey): ByteArray = guardBook { bookCosigned(book, vault.toFfi()) }

  override fun replaced(book: ByteArray, vault: VaultKey, reads: List<ByteArray>): ByteArray =
    guardBook { bookReplaced(book, vault.toFfi(), VaultSnapshot(reads)) }

  override fun forget(book: ByteArray, vault: VaultKey): ByteArray = guardBook { bookForget(book, vault.toFfi()) }

  override fun abandon(book: ByteArray): ByteArray = guardBook { bookAbandon(book) }

  override fun renamed(book: ByteArray, pairing: ByteArray, name: String): ByteArray = guardBook { bookRenamed(book, pairing, name) }

  override fun delayNonceReads(book: ByteArray, vault: VaultKey): List<ChainCallData> =
    guardBook { bookDelayNonceReads(book, vault.toFfi()).map { ChainCallData(it.to, it.data) } }

  override fun maxOwnedVaults(): Int = uniffi.vigil_core_ffi.maxOwnedVaults().toInt()

  override fun maxGuardedVaults(): Int = uniffi.vigil_core_ffi.maxGuardedVaults().toInt()
}

private fun ffiAsset(asset: IntentAsset): Asset =
  when (asset) {
    IntentAsset.Native -> Asset.Native
    is IntentAsset.Erc20 -> Asset.Erc20(asset.token)
    is IntentAsset.Nft -> when (asset.standard) {
      NftStandard.Erc721 -> Asset.Erc721(asset.token, asset.tokenId)
      NftStandard.Erc1155 -> Asset.Erc1155(asset.token, asset.tokenId)
    }
  }

private fun ffiIntent(intent: IntentData): FfiIntent =
  when (intent) {
    is IntentData.Send -> FfiIntent.Send(ffiAsset(intent.asset), intent.recipient, intent.amount)
    is IntentData.Swap -> FfiIntent.Swap(ffiAsset(intent.sell), intent.sellAmount, ffiAsset(intent.buy), intent.buyMin)
    is IntentData.Approve -> FfiIntent.Approve(ffiAsset(intent.asset), intent.amount)
    IntentData.SignIn -> FfiIntent.SignIn
    IntentData.NotSure -> FfiIntent.NotSure
    IntentData.Derived -> FfiIntent.Derived
    is IntentData.Decoy -> FfiIntent.Decoy(
      when (intent.pretext) {
        Pretext.Claim -> uniffi.vigil_core_ffi.Pretext.CLAIM
        Pretext.SignIn -> uniffi.vigil_core_ffi.Pretext.SIGN_IN
        Pretext.Send -> uniffi.vigil_core_ffi.Pretext.SEND
        Pretext.Validate -> uniffi.vigil_core_ffi.Pretext.VALIDATE
      },
    )
  }

/** The echoed answer, read back into the shape the sheet describes. The core already validated it. */
private fun intentData(intent: FfiIntent): IntentData =
  when (intent) {
    is FfiIntent.Send -> IntentData.Send(viewAsset(intent.asset), intent.recipient, intent.amount)
    is FfiIntent.Swap -> IntentData.Swap(viewAsset(intent.sell), intent.sellAmount, viewAsset(intent.buy), intent.buyMin)
    is FfiIntent.Approve -> IntentData.Approve(viewAsset(intent.asset), intent.amount)
    FfiIntent.SignIn -> IntentData.SignIn
    FfiIntent.NotSure -> IntentData.NotSure
    FfiIntent.Derived -> IntentData.Derived
    is FfiIntent.Decoy -> IntentData.Decoy(
      when (intent.pretext) {
        uniffi.vigil_core_ffi.Pretext.CLAIM -> Pretext.Claim
        uniffi.vigil_core_ffi.Pretext.SIGN_IN -> Pretext.SignIn
        uniffi.vigil_core_ffi.Pretext.SEND -> Pretext.Send
        uniffi.vigil_core_ffi.Pretext.VALIDATE -> Pretext.Validate
      },
    )
  }

private fun viewAsset(asset: Asset): IntentAsset =
  when (asset) {
    Asset.Native -> IntentAsset.Native
    is Asset.Erc20 -> IntentAsset.Erc20(asset.token)
    is Asset.Erc721 -> IntentAsset.Nft(NftStandard.Erc721, asset.token, asset.tokenId)
    is Asset.Erc1155 -> IntentAsset.Nft(NftStandard.Erc1155, asset.token, asset.tokenId)
  }

private fun assetLabel(asset: Asset): String =
  when (asset) {
    Asset.Native -> "Native currency"
    is Asset.Erc20 -> asset.token
    is Asset.Erc721 -> "NFT #${asset.tokenId} of ${asset.token}"
    is Asset.Erc1155 -> "Token #${asset.tokenId} of ${asset.token}"
  }

private fun orderItem(item: FfiOrderItem) =
  OrderItemView(assetLabel(item.asset), item.amount?.let(::amount), item.anyOfCollection, item.recipient)

private fun field(field: uniffi.vigil_core_ffi.TypedField) = SheetField(field.path, field.value)

private fun typedKind(kind: TypedDataKind): TypedKind =
  when (kind) {
    TypedDataKind.EIP2612_PERMIT -> TypedKind.Eip2612Permit
    TypedDataKind.PERMIT2_SINGLE -> TypedKind.Permit2Single
    TypedDataKind.PERMIT2_BATCH -> TypedKind.Permit2Batch
    TypedDataKind.PERMIT2_TRANSFER_FROM -> TypedKind.Permit2TransferFrom
    TypedDataKind.PERMIT2_BATCH_TRANSFER_FROM -> TypedKind.Permit2BatchTransferFrom
    TypedDataKind.SEAPORT_ORDER -> TypedKind.SeaportOrder
    TypedDataKind.CONTRACT_ACCOUNT_MESSAGE -> TypedKind.ContractAccountMessage
  }

private fun toPrepared(prepared: FfiPrepared, context: ContextData): Prepared {
  val summary = prepared.summary
  val (outcome, codes) = when (val o = prepared.outcome) {
    PolicyOutcome.Allowed -> OutcomeKind.Safe to emptyList()
    is PolicyOutcome.Caution -> OutcomeKind.Caution to o.reasons.map(::wire)
    is PolicyOutcome.Blocked -> OutcomeKind.Blocked to o.reasons.map(::wire)
    is PolicyOutcome.Guarded -> OutcomeKind.Guarded to o.reasons.map(::wire)
  }
  val lines = summary.lines.map { line ->
    SheetLine(
      when (line.severity) {
        Severity.INFO -> LineSeverity.Info
        Severity.CAUTION -> LineSeverity.Caution
        Severity.RED -> LineSeverity.Red
      },
      line.reason?.let(::wire),
      line.text,
    )
  }
  val covered = lines.mapNotNull { it.code }.toSet()
  // "Not sure" is the user's own answer, which the sheet already says in its amber line and its row.
  val reasons = codes.filter { it !in covered && it != INTENT_UNSURE }.map {
    if (outcome == OutcomeKind.Guarded) Copy.guardedReason(it) else Copy.reason(it) ?: if (outcome == OutcomeKind.Blocked) Copy.GENERIC_BLOCKED else Copy.GENERIC_CAUTION
  }
  val simulation = summary.simulation?.let { simulation ->
    when (val status = simulation.status) {
      SimulationStatus.Success -> SimulationView.Success(
        simulation.deltas.map(::amount),
        simulation.approvals.map {
          SheetApproval(it.spender, it.token, it.amount?.let(::amount), it.unlimited, it.granted)
        },
      )
      is SimulationStatus.Reverted -> SimulationView.Reverted(status.reason)
      SimulationStatus.Failed -> SimulationView.Failed
    }
  } ?: SimulationView.None
  val sheet = SheetModel(
    kind = when (summary.kind) {
      SummaryKind.TRANSACTION -> RequestKind.Transaction
      SummaryKind.PERSONAL_MESSAGE -> RequestKind.PersonalMessage
      SummaryKind.TYPED_DATA -> RequestKind.TypedData
    },
    requester = (summary.requester as? Requester.Dapp)?.domain,
    from = summary.from.address,
    fromName = summary.from.name,
    chainId = summary.chainId,
    chainName = summary.chainName,
    lines = lines,
    reasons = reasons,
    simulation = simulation,
    transaction = summary.transaction?.let { tx ->
      TransactionView(
        to = tx.to,
        toName = tx.toName,
        value = amount(tx.value),
        transfer = tx.transfer?.let { SheetTransfer(it.recipient, amount(it.amount)) },
        nonce = tx.nonce,
        gasLimit = tx.gasLimit,
        feeCap = amount(tx.feeCap),
        l1FeeEstimate = tx.l1FeeEstimate?.let(::amount),
        dataHex = app.vigil.signer.logic.Encoding.toHex(tx.data),
      )
    },
    message = summary.message,
    verdictExpiresAt = summary.simulation?.expiresAt,
    codes = codes,
    typedData = summary.typedData?.let { typed ->
      TypedDataView(
        kind = typedKind(typed.kind),
        primaryType = typed.primaryType,
        domain = DomainView(
          typed.domain.name, typed.domain.version, typed.domain.chainId, typed.domain.verifyingContract,
          typed.domain.verifyingContractLabel,
        ),
        grants = typed.grants.map {
          GrantView(it.token, it.spender, amount(it.amount), it.unlimited, it.expiresAt, it.singleUse)
        },
        order = typed.order?.let { order ->
          OrderView(
            order.gives.map(::orderItem), order.gets.map(::orderItem), order.othersGet.map(::orderItem),
            order.expiresAt, order.zone,
          )
        },
        fields = typed.fields.map(::field),
      )
    },
    vault = summary.vault?.let {
      VaultView(
        it.safe,
        when (it.kind) {
          VaultActionKind.CREATE -> VaultKind.Create
          VaultActionKind.REPLACE_GUARDIAN -> VaultKind.ReplaceGuardian
          VaultActionKind.TRANSFER -> VaultKind.Transfer
          VaultActionKind.QUEUE -> VaultKind.Queue
          VaultActionKind.OTHER -> VaultKind.Other
        },
      )
    },
    operatorGrant = summary.operatorGrant?.let {
      OperatorGrantView(it.operator, it.operatorLabel, it.operatorVerified, it.collection, it.collectionLabel, it.allItems, it.lasts, it.leavesNothingNow)
    },
    delegations = summary.delegations.map { DelegationView(it.delegate, it.chainId, it.nonce, it.clears) },
    calls = summary.calls.map {
      CallView(it.depth.toInt(), it.to, app.vigil.signer.logic.Encoding.toHex(it.selector), it.name, it.args.map(::field))
    },
  )
  // The phrase is built from the core's echo, so what the user reads is what the core compared.
  // A chip answer has no phrase here; the sheet shows the label the core wrote for it.
  val said = summary.intent?.takeIf { it !is FfiIntent.Derived && it !is FfiIntent.Decoy }?.let {
    IntentText.describe(intentData(it), context.assets, SheetFacts.nativeSymbol(sheet))
  }
  val result = summary.intentStatus?.let(::comparison)
  return Prepared(sheet.copy(intent = said, intentResult = result), outcome, prepared.digest, prepared.confirmDigest)
}

private fun comparison(status: FfiIntentResult): IntentComparison =
  when (status) {
    FfiIntentResult.MATCHED -> IntentComparison.Matched
    FfiIntentResult.ACKNOWLEDGED -> IntentComparison.Acknowledged
    FfiIntentResult.DESCRIBED -> IntentComparison.Described
    FfiIntentResult.MISMATCH -> IntentComparison.Mismatch
    FfiIntentResult.UNSURE -> IntentComparison.Unsure
    FfiIntentResult.NOT_COMPARED -> IntentComparison.NotCompared
  }

// An amount the core could not format is shown in base units with its asset, never as a guess.
private fun amount(value: FfiAmount): SheetAmount {
  val display = value.display
  if (display != null) return SheetAmount(display, readable = true, verified = value.metadataVerified)
  val asset = when (val a = value.asset) {
    Asset.Native -> "native units"
    is Asset.Erc20 -> a.token
    is Asset.Erc721 -> "${a.token} #${a.tokenId}"
    is Asset.Erc1155 -> "${a.token} #${a.tokenId}"
  }
  return SheetAmount("${value.raw} ($asset)", readable = false)
}

/** The attempt counter's functions; the core owns every rule, so this only converts types. */
private object UniffiAttemptCore : AttemptCore {
  private fun AttemptClock.ffi() = FfiClock(wallSecs.toULong(), bootId.toULong(), uptimeSecs.toULong())

  override fun stateNew(): ByteArray = uniffi.vigil_core_ffi.attemptStateNew()

  override fun begin(state: ByteArray, clock: AttemptClock): AttemptCheck =
    uniffi.vigil_core_ffi.attemptBegin(state, clock.ffi()).let { AttemptCheck(it.state, it.waitSecs.toLong()) }

  override fun waitSecs(state: ByteArray, clock: AttemptClock): Long =
    uniffi.vigil_core_ffi.attemptWaitSecs(state, clock.ffi()).toLong()

  override fun passwordUnlocked(state: ByteArray, clock: AttemptClock): ByteArray =
    uniffi.vigil_core_ffi.attemptPasswordUnlocked(state, clock.ffi())

  override fun biometricResult(state: ByteArray, matched: Boolean): ByteArray =
    uniffi.vigil_core_ffi.attemptBiometricResult(state, matched)

  override fun passwordRequired(state: ByteArray, clock: AttemptClock): Boolean =
    uniffi.vigil_core_ffi.passwordRequired(state, clock.ffi())

  override fun failures(state: ByteArray): Long = uniffi.vigil_core_ffi.attemptFailures(state).toLong()
}
