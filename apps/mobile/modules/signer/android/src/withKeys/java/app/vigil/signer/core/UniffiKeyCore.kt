package app.vigil.signer.core

import app.vigil.signer.logic.Encoding
import app.vigil.signer.logic.OutcomeKind
import app.vigil.signer.ui.Copy
import app.vigil.signer.ui.guardedReason
import app.vigil.signer.ui.reason
import uniffi.vigil_core_ffi.Asset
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
import uniffi.vigil_core_ffi.Signer as FfiSigner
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

  override fun provision(
    seed: CoreSeed,
    mode: InstallMode,
    password: ByteArray,
    params: KdfParams,
    presenceKeyA: ByteArray?,
    presenceKeyB: ByteArray?,
    hardware: HardwareDevice,
  ): Provisioned =
    guardKey {
      val held = seed as Held
      uniffi.vigil_core_ffi.provision(
        held.seed, if (mode == InstallMode.Guardian) uniffi.vigil_core_ffi.SlotMode.GUARDIAN else uniffi.vigil_core_ffi.SlotMode.WALLET, password, FfiKdfParams(params.memoryKib, params.iterations, params.parallelism),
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

  // Normalising and the rules for a new password are the core's alone. A core built without
  // them reports them as not available, and the module refuses to set a password.
  override fun normalisePassword(text: String): ByteArray = throw KeyFailure(KeyFailureCode.NotAvailable)

  override fun passwordSettable(password: ByteArray): Boolean = throw KeyFailure(KeyFailureCode.NotAvailable)

  override fun unlockWithKeys(keyA: ByteArray, keyB: ByteArray, slotA: ByteArray, slotB: ByteArray): CoreSession =
    guardUnlock { Opened(uniffi.vigil_core_ffi.unlockWithKeys(keyA, keyB, slotA, slotB)) }

  override fun passphraseAcceptable(passphrase: ByteArray): Boolean =
    uniffi.vigil_core_ffi.passphraseStrength(passphrase).acceptable

  override fun openBackup(file: ByteArray, passphrase: ByteArray): CoreBackup =
    guardBackup { OpenedFile(uniffi.vigil_core_ffi.openBackup(file, passphrase)) }

  override fun restore(
    backup: CoreBackup,
    mode: InstallMode,
    password: ByteArray,
    params: KdfParams,
    presenceKeyA: ByteArray?,
    presenceKeyB: ByteArray?,
    hardware: HardwareDevice,
  ): Provisioned =
    guardKey {
      val opened = backup as OpenedFile
      uniffi.vigil_core_ffi.restore(
        opened.backup, if (mode == InstallMode.Guardian) uniffi.vigil_core_ffi.SlotMode.GUARDIAN else uniffi.vigil_core_ffi.SlotMode.WALLET, password, FfiKdfParams(params.memoryKib, params.iterations, params.parallelism),
        presenceKeyA, presenceKeyB, Binding(hardware),
      ).let { Provisioned(it.slotA, it.slotB, it.storeA, it.storeB, it.installSalt, it.filter) }
    }

  private class OpenedFile(val backup: FfiBackup) : CoreBackup {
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
        val config = replace.config.toFfi(chainId)
        val proposed = replace.proposed
        // The owner draws the canceller's salt; the guardian takes it from the owner's transaction and signs
        // nothing the core does not rebuild byte for byte.
        if (proposed == null) {
          replaceGuardianRequest(config, replace.owners, replace.modules, replace.newGuardian, replace.safeNonce)
        } else {
          replaceGuardianRequestMatching(config, replace.owners, replace.modules, replace.newGuardian, replace.safeNonce, proposed.toFfi(chainId))
        }
      }

    // A replacement's request holds the cached ticket, which must outlive this call, so only the others are freed.
    private fun SignRequest.finish(input: SignInput) {
      if (input.kind != RequestKind.ReplaceGuardian) destroy()
    }

    override fun slot(): SlotLetter = if (session.slot() == SlotId.A) SlotLetter.A else SlotLetter.B

    override fun address(index: UInt): String = guardKey { session.address(index) }

    override fun installMode(): InstallMode =
      guardKey { if (session.slotMode() == uniffi.vigil_core_ffi.SlotMode.GUARDIAN) InstallMode.Guardian else InstallMode.Wallet }

    override fun updateFilter(installSalt: ByteArray, filter: ByteArray, previousInserts: ByteArray, own: List<FilterEntry>): FilterUpdate =
      guardKey {
        session.updateFilter(installSalt, filter, previousInserts, own.map { FfiFilterEntry(it.chainId, it.address) })
          .let { FilterUpdate(it.filter, it.inserts) }
      }

    override fun decoyAddress(index: UInt): String = guardKey { session.decoyAddress(index) }

    override fun beginPairing(role: PairedRole, account: UInt, label: String, settings: PairingSettings?): CorePairing =
      guardPair {
        val pairing = when (role) {
          PairedRole.Main -> {
            val agreed = settings ?: throw PairFailure(PairFailureCode.BadParams)
            Pairing.beginMain(session, account, label, PairParams(agreed.chainId, agreed.cooldownSecs, agreed.expirationSecs))
          }
          PairedRole.Guardian -> Pairing.beginGuardian(session, label)
        }
        Exchange(pairing, session, account)
      }

    override fun readPlan(peer: PairedPeer, parts: List<String>): PlannedVault =
      guardPair {
        val frame = frameDecode(parts, System.currentTimeMillis().div(MILLIS_PER_SECOND).toULong())
        if (frame is Frame.VaultMove) {
          val moved = pairVerifyMove(peer.record(), frame)
          PlannedVault(moved.chainId, moved.owner, moved.guardian, peer.cooldownSecs, peer.expirationSecs, moved.safe, moved.delay, moved.canceller)
        } else {
          planned(pairVerifyPlan(peer.record(), frame))
        }
      }

    override fun signMove(peer: PairedPeer, pin: VaultPin): List<String> =
      guardPair { frameEncode(pairSignMove(session, peer.account, peer.record(), pin.safe, pin.delay, pin.canceller)) }

    override fun signPlan(peer: PairedPeer, salt: ByteArray): List<String> =
      guardPair { frameEncode(pairSignPlan(session, peer.account, peer.record(), salt)) }

    override fun signRelease(peer: PairedPeer, chainId: ULong, tx: VaultRequest.Safe, ownerSignature: ByteArray): List<String> =
      guardPair { frameEncode(pairSignReleaseRequest(session, peer.account, peer.record(), tx.toFfi(chainId), ownerSignature)) }

    override fun readRelease(peer: PairedPeer, parts: List<String>, vaults: List<VaultPin>): ReleasedRequest =
      guardPair {
        val frame = frameDecode(parts, System.currentTimeMillis().div(MILLIS_PER_SECOND).toULong())
        val refs = vaults.map { VaultRef(it.chainId, it.safe, it.delay, it.canceller, it.guardian, it.owner) }
        val seen = pairVerifyReleaseRequest(peer.record(), frame, refs)
        ReleasedRequest(seen.tx.chainId, seen.tx.toNative(), seen.safeTxHash)
      }

    override fun answerRelease(peer: PairedPeer, chainId: ULong, tx: VaultRequest.Safe, signature: ByteArray): List<String> =
      guardPair { frameEncode(pairReleaseReply(peer.record(), tx.toFfi(chainId), signature)) }

    override fun readAnswer(peer: PairedPeer, chainId: ULong, tx: VaultRequest.Safe, parts: List<String>): ByteArray =
      guardPair {
        // A signature carries no expiry, so the clock does not matter here.
        val frame = frameDecode(parts, System.currentTimeMillis().div(MILLIS_PER_SECOND).toULong())
        pairVerifyReleaseReply(peer.record(), tx.toFfi(chainId), frame).signature
      }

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

    override fun prepare(input: SignInput): Prepared =
      guardSign {
        val request = input.request(::minted)
        try {
          session.prepare(request, input.verdicts(), input.context()).let { toPrepared(it, input.context) }
        } finally {
          request.finish(input)
        }
      }

    override fun sign(
      input: SignInput,
      confirmDigest: ByteArray,
      confirmation: Confirmation,
      hardware: HardwareDevice,
    ): ByteArray =
      guardSign {
        val ffiConfirmation = when (confirmation) {
          is Confirmation.Presence -> FfiConfirmation.Presence(confirmation.signature)
          is Confirmation.Password -> FfiConfirmation.Pin(confirmation.password)
        }
        val request = input.request(::minted)
        try {
          session.sign(request, input.verdicts(), input.context(), confirmDigest, ffiConfirmation, Binding(hardware))
        } finally {
          request.finish(input)
        }
      }

    override fun storeOpen(sealed: ByteArray): ByteArray = guardKey { session.storeOpen(sealed) }

    override fun storeSeal(document: ByteArray): ByteArray = guardKey { session.storeSeal(document) }

    override fun changePassword(newPassword: ByteArray, otherSlot: ByteArray, hardware: HardwareDevice): ByteArray =
      guardKey { session.changePin(newPassword, otherSlot, Binding(hardware)) }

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
      hardware: HardwareDevice,
    ): BackupWritten =
      guardKey {
        session.backupSeal(
          passphrase, FfiKdfParams(params.memoryKib, params.iterations, params.parallelism), file, store, Binding(hardware),
        ).let { BackupWritten(it.file, it.slotBlob) }
      }

    override fun sealOther(newPassword: ByteArray, presenceKey: ByteArray?, hardware: HardwareDevice): SealedPersona =
      guardKey { session.sealDecoy(newPassword, presenceKey, Binding(hardware)).let { SealedPersona(it.slot, it.store) } }

    override fun clearOther(hardware: HardwareDevice): SealedPersona = throw KeyFailure(KeyFailureCode.NotAvailable)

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
  } catch (error: PairException) {
    throw PairFailure(codeOf(error, PairFailureCode.entries, PairFailureCode.Internal))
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

/** What the core needs of a stored pairing to check or sign a plan: the key and transcript native code kept. */
private fun PairedPeer.record() = FfiPairedRecord(
  role = if (role == PairedRole.Main) uniffi.vigil_core_ffi.PairRole.MAIN else uniffi.vigil_core_ffi.PairRole.GUARDIAN,
  own = own,
  peer = peer,
  peerPubkey = Encoding.hex(peerPubkey) ?: ByteArray(0),
  peerLabel = peerLabel,
  params = PairParams(chainId, cooldownSecs, expirationSecs),
  createdAt = createdAt,
  transcript = Encoding.hex(transcript) ?: ByteArray(0),
)

/** The core's exchange object and the session whose key signs its statements, behind plain types. */
private class Exchange(private val pairing: Pairing, private val session: FfiSession, private val account: UInt) : CorePairing {
  override fun frames(): List<String> = guardPair { frameEncode(pairing.frame(session)) }

  override fun accept(parts: List<String>) = guardPair {
    pairing.accept(frameDecode(parts, System.currentTimeMillis().div(MILLIS_PER_SECOND).toULong()))
  }

  override fun code(): String = guardPair { pairing.code() }

  override fun confirm(matches: Boolean): PairedPeer? =
    guardPair {
      pairing.confirm(matches)?.let {
        PairedPeer(
          role = if (it.role == uniffi.vigil_core_ffi.PairRole.MAIN) PairedRole.Main else PairedRole.Guardian,
          own = it.own,
          peer = it.peer,
          peerLabel = it.peerLabel,
          chainId = it.params.chainId,
          cooldownSecs = it.params.cooldownSecs,
          expirationSecs = it.params.expirationSecs,
          createdAt = it.createdAt,
          account = account,
          peerPubkey = Encoding.toHex(it.peerPubkey),
          transcript = Encoding.toHex(it.transcript),
        )
      }
    }

  override fun close() = pairing.close()
}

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

private fun SignInput.signerRef(): FfiSigner =
  when (val s = signer) {
    is SignerRef.Derived -> FfiSigner.Derived(s.index)
    is SignerRef.Imported -> FfiSigner.Imported(s.slot)
  }

private fun SignInput.request(replacement: (ULong, VaultRequest.ReplaceGuardian) -> FfiReplaceGuardian): SignRequest =
  when (kind) {
    RequestKind.Transaction -> SignRequest.Transaction(signerRef(), chainId, payload)
    RequestKind.PersonalMessage -> SignRequest.PersonalMessage(signerRef(), chainId, payload)
    RequestKind.TypedData -> SignRequest.TypedData(signerRef(), chainId, payload)
    RequestKind.SafeTx -> {
      val tx = vault as? VaultRequest.Safe ?: throw SignFailure(SignFailureCode.Refused)
      SignRequest.SafeTx(signerRef(), tx.toFfi(chainId), null)
    }
    RequestKind.VaultCreate -> {
      val create = vault as? VaultRequest.Create ?: throw SignFailure(SignFailureCode.Refused)
      SignRequest.VaultCreate(
        signerRef(),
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
      SignRequest.SafeTx(signerRef(), built.tx, built.ticket)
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

private fun SignInput.verdicts(): List<Verdict> = verdicts.map { Verdict(it.envelope, it.requestHash, it.minBlock) }

private fun SignInput.context(): SignContext =
  SignContext(
    requester = when (val r = context.requester) {
      RequesterData.Wallet -> Requester.Wallet
      is RequesterData.Dapp -> Requester.Dapp(r.domain)
    },
    clientCautions = context.clientCautions.map { ReasonCode.valueOf(it.uppercase()) },
    assets = context.assets.map { AssetInfo(it.token, it.symbol, it.decimals, it.listed) },
    head = context.head?.let { ChainHead(it.baseFeePerGas, it.gasLimit, it.timestamp) },
    l1FeeEstimate = context.l1FeeEstimate,
    intent = context.intent?.let(::ffiIntent),
    vaults = vaults.map { VaultRef(it.chainId, it.safe, it.delay, it.canceller, it.guardian, it.owner) },
    permit2Reads = context.permit2Reads.map { Permit2Read(it.token, it.spender, it.result) },
  )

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
  }

/** The echoed answer, read back into the shape the sheet describes. The core already validated it. */
private fun intentData(intent: FfiIntent): IntentData =
  when (intent) {
    is FfiIntent.Send -> IntentData.Send(viewAsset(intent.asset), intent.recipient, intent.amount)
    is FfiIntent.Swap -> IntentData.Swap(viewAsset(intent.sell), intent.sellAmount, viewAsset(intent.buy), intent.buyMin)
    is FfiIntent.Approve -> IntentData.Approve(viewAsset(intent.asset), intent.amount)
    FfiIntent.SignIn -> IntentData.SignIn
    FfiIntent.NotSure -> IntentData.NotSure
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
  val reasons = codes.filter { it !in covered }.map {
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
    from = summary.from,
    chainId = summary.chainId,
    chainName = summary.chainName,
    lines = lines,
    reasons = reasons,
    simulation = simulation,
    transaction = summary.transaction?.let { tx ->
      TransactionView(
        to = tx.to,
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
    delegations = summary.delegations.map { DelegationView(it.delegate, it.chainId, it.nonce, it.clears) },
    calls = summary.calls.map {
      CallView(it.depth.toInt(), it.to, app.vigil.signer.logic.Encoding.toHex(it.selector), it.name, it.args.map(::field))
    },
  )
  // The phrase is built from the core's echo, so what the user reads is what the core compared.
  val said = summary.intent?.let {
    IntentText.describe(intentData(it), context.assets, SheetFacts.nativeSymbol(sheet))
  }
  val result = summary.intentStatus?.let {
    when (it) {
      FfiIntentResult.MATCHED -> IntentComparison.Matched
      FfiIntentResult.MISMATCH -> IntentComparison.Mismatch
      FfiIntentResult.UNSURE -> IntentComparison.Unsure
      FfiIntentResult.NOT_COMPARED -> IntentComparison.NotCompared
    }
  }
  return Prepared(sheet.copy(intent = said, intentResult = result), outcome, prepared.digest, prepared.confirmDigest)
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
