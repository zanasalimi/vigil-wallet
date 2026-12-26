package app.vigil.signer.core

/** Where the open persona's book is kept. [read] throws [PairFailure] when there is no usable book. */
interface BookStore {
  fun read(): ByteArray

  fun write(book: ByteArray)
}

/** The stored wallet list, as far as a pairing needs it. */
interface WalletLookup {
  /** The stored list, or throws [PairFailure] with `NotAvailable` when it cannot be read. */
  fun list(): ByteArray

  /** The id of the derived wallet at account [index], or null. */
  fun walletOfAccount(index: UInt): UInt?
}

/**
 * Drives pairings and vault pins for the open persona. Every rule is the core's: this class reads the stored book,
 * hands it to one core transition and stores exactly the bytes that come back. A refused transition stores
 * nothing, so a failure can never leave a book with fewer pins than before.
 */
class BookFlow(
  private val core: BookCore,
  private val session: CoreSession,
  private val store: BookStore,
) {
  private var current: CorePairing? = null

  fun view(): BookView = core.view(store.read())

  /**
   * Accounts that hold an owner's vault. A pairing with no vault yet is an unfinished setup the next pairing
   * replaces, so it does not keep its account from a new one.
   */
  fun ownerAccounts(): Set<UInt> {
    val shown = view()
    return shown.pairings
      .filter { pairing -> pairing.role == VaultRole.Owner && shown.vaults.any { it.pairing.contentEquals(pairing.id) } }
      .mapNotNull { (it.key as? PairKeyRef.Account)?.index }
      .toSet()
  }

  fun beginMain(wallets: ByteArray, wallet: UInt, label: String, ownerName: String, settings: PairingSettings) {
    cancel()
    current = session.beginMain(wallets, wallet, label, ownerName, settings)
  }

  /** [usedOnChain] answers, for each guardian key, whether its address has a nonce or a balance. */
  fun beginGuardian(label: String, usedOnChain: List<Boolean>) {
    cancel()
    current = session.beginGuardian(label, store.read(), usedOnChain)
  }

  /**
   * Owner: pairs the guardian that is to take over [vault]. The account and the settings are those of the pairing
   * that holds it, which the app cannot change, so the new guardian is paired for the same vault terms.
   */
  fun beginReplacement(vault: VaultKey, label: String, wallets: WalletLookup) {
    val view = view()
    val held = view.vault(vault)
    if (held == null || held.role != VaultRole.Owner || held.state != PinStatus.Checked) throw PairFailure(PairFailureCode.NotAvailable)
    val pairing = view.pairing(held.pairing) ?: throw PairFailure(PairFailureCode.NotAvailable)
    val account = (pairing.key as? PairKeyRef.Account)?.index ?: throw PairFailure(PairFailureCode.NotAvailable)
    val wallet = wallets.walletOfAccount(account) ?: throw PairFailure(PairFailureCode.NotAvailable)
    beginMain(wallets.list(), wallet, label, pairing.ownerName, pairing.settings)
  }

  fun frames(): List<String> = step { it.frames() }

  fun accept(parts: List<String>) = step { it.accept(parts) }

  /**
   * The user's answer about the six digits. The digits go to [show] and nowhere else, so the app can neither read
   * them nor say they match. Returns the new pairing's id, or null when the user said the codes differ.
   */
  suspend fun compare(show: suspend (String) -> Boolean): ByteArray? {
    val digits = step { it.code() }
    val matches = try {
      show(digits)
    } catch (gone: Throwable) {
      cancel()
      throw gone
    }
    val confirmed = step { it.confirm(matches, store.read()) }
    cancel()
    if (confirmed == null) return null
    store.write(confirmed.book)
    // A pairing's id in the book is the transcript both phones hold.
    return confirmed.record.transcript
  }

  /**
   * Owner: the frame that tells the guardian which vault to join. Everything in it except the salt comes from the
   * pairing in the book and is signed over it; the salt is kept with the pairing, and a creation is pinned only
   * with it.
   */
  fun plan(pairing: ByteArray, salt: ByteArray): List<String> {
    val book = store.read()
    val held = core.view(book).pairing(pairing) ?: throw PairFailure(PairFailureCode.NotPaired)
    val account = (held.key as? PairKeyRef.Account)?.index ?: throw PairFailure(PairFailureCode.NotAvailable)
    val next = transition { core.planned(book, pairing, salt) }
    val frames = session.signPlan(account, record(book, pairing), salt)
    store.write(next)
    return frames
  }

  /** Guardian: the plan frame names the vault; the core pins it only if it fits the pairing and the plan. */
  fun join(pairing: ByteArray, parts: List<String>): VaultPin {
    val book = store.read()
    val pin = session.readPlan(record(book, pairing), parts).pin(VaultRole.Guardian)
    storeJoined(book, transition { session.bookProvisional(book, pairing, pin) })
    return pin
  }

  /** Guardian: a vault its owner handed over after replacing its old guardian with this phone. */
  fun joinMoved(pairing: ByteArray, parts: List<String>, reads: List<ByteArray>): VaultPin {
    val book = store.read()
    val next = transition { session.bookJoined(book, pairing, parts, reads) }
    storeJoined(book, next)
    return core.view(next).vaults.lastOrNull { it.pairing.contentEquals(pairing) }?.pin ?: throw PairFailure(PairFailureCode.Internal)
  }

  /**
   * The core makes room in a full guardian book by dropping the pairing's oldest unchecked vault. This phone cannot
   * tell whether that vault is already on the chain, and dropping one that is would take away the only way to stop
   * its withdrawals, so the join is refused instead. The user can forget a vault and scan again.
   */
  private fun storeJoined(before: ByteArray, after: ByteArray) {
    if (dropped(before, after, VaultRole.Guardian).isNotEmpty()) throw PairFailure(PairFailureCode.GuardingFull)
    store.write(after)
  }

  /** The unchecked vaults on [role]'s side that [before] holds and [after] does not. */
  private fun dropped(before: ByteArray, after: ByteArray, role: VaultRole): List<VaultKey> {
    val kept = transition { core.view(after) }.activePins().map { it.key }
    return transition { core.view(before) }.vaults
      .filter { it.role == role && it.state == PinStatus.Provisional }
      .map { it.key }
      .filter { old -> kept.none { it.chainId == old.chainId && it.safe.equals(old.safe, ignoreCase = true) } }
  }

  /**
   * Owner: the vault this phone is about to sign the creation of is pinned provisionally, under the pairing with
   * its guardian, until [verified] says the chain holds it as planned. The core checks it against the plan's salt.
   * The book keeps one unchecked vault of its own, so this pin drops an earlier one; it may only drop those in
   * [agreed], which [agreeToReplace] returned.
   */
  fun pinOwn(planned: PlannedVault, agreed: List<VaultKey> = emptyList()) {
    val book = store.read()
    val next = ownPin(book, planned)
    if (dropped(book, next, VaultRole.Owner).any { it !in agreed }) throw PairFailure(PairFailureCode.NotAvailable)
    store.write(next)
  }

  /**
   * Owner: asks, in [confirm], before pinning [planned] would drop an unchecked vault. As in [abandon], that vault
   * may already be on the chain. Returns what the user agreed to lose, empty when nothing is, or null when they keep
   * it. Nothing is stored.
   */
  suspend fun agreeToReplace(planned: PlannedVault, confirm: suspend (String) -> Boolean): List<VaultKey>? {
    val book = store.read()
    val losing = dropped(book, ownPin(book, planned), VaultRole.Owner)
    for (vault in losing) if (!confirm(vault.safe)) return null
    return losing
  }

  private fun ownPin(book: ByteArray, planned: PlannedVault): ByteArray {
    val pairing = transition { core.view(book) }.pairings.firstOrNull {
      it.role == VaultRole.Owner && it.peer.equals(planned.guardian, ignoreCase = true) && it.own.equals(planned.owner, ignoreCase = true)
    } ?: throw PairFailure(PairFailureCode.NotPaired)
    return transition { session.bookProvisional(book, pairing.id, planned.pin(VaultRole.Owner)) }
  }

  /** The guardian of the vault a creation names, as the book holds it, for the sheet. */
  fun creationGuardian(create: VaultRequest.Create, chainId: ULong): VaultGuardian {
    val pairing = view().pairings.firstOrNull {
      it.role == VaultRole.Owner && it.peer.equals(create.guardian, ignoreCase = true) &&
        it.own.equals(create.owner, ignoreCase = true) && it.settings.chainId == chainId &&
        it.settings.cooldownSecs == create.cooldownSecs
    } ?: throw PairFailure(PairFailureCode.NotPaired)
    return VaultGuardian(pairing.peerLabel, pairing.peer)
  }

  /** The core accepts the reads as the pinned vault: its provisional pin becomes permanent. */
  fun verified(vault: VaultKey, reads: List<ByteArray>) {
    val book = store.read()
    store.write(transition { core.verified(book, vault, reads) })
  }

  /**
   * Owner: the frame that puts a vault whose guardian was just replaced in front of the new guardian, built from the
   * pin and its pairing.
   */
  fun moveFrame(vault: VaultKey): List<String> {
    val book = store.read()
    val view = core.view(book)
    val held = view.vault(vault)
    if (held == null || held.role != VaultRole.Owner || held.state != PinStatus.Checked) throw PairFailure(PairFailureCode.PlanMismatch)
    val pairing = view.pairing(held.pairing) ?: throw PairFailure(PairFailureCode.NotPaired)
    if (!held.pin.guardian.equals(pairing.peer, ignoreCase = true)) throw PairFailure(PairFailureCode.PlanMismatch)
    val account = (pairing.key as? PairKeyRef.Account)?.index ?: throw PairFailure(PairFailureCode.NotAvailable)
    return session.signMove(account, record(book, pairing.id), held.pin)
  }

  /**
   * Owner: the guardian replacement of the vault [replace] names, with the vault and the new guardian read from the stored
   * book. The app names only the pairing that holds the new guardian, so it cannot pick a different one or change
   * the vault's terms, and the core builds the transaction from this same book.
   */
  fun ownReplacement(replace: VaultRequest.ReplaceOwn, chainId: ULong): VaultRequest.ReplaceGuardian {
    val book = store.read()
    val view = core.view(book)
    val key = VaultKey(chainId, replace.safe)
    val held = view.vault(key)
    if (held == null || held.role != VaultRole.Owner || held.state != PinStatus.Checked) throw PairFailure(PairFailureCode.NotPaired)
    val holder = view.pairing(held.pairing) ?: throw PairFailure(PairFailureCode.NotAvailable)
    val successor = view.pairing(replace.successor)?.takeIf { it.role == VaultRole.Owner } ?: throw PairFailure(PairFailureCode.NotAvailable)
    val pin = held.pin
    val config = VaultConfigData(pin.safe, pin.delay, pin.canceller, pin.owner, pin.guardian, holder.settings.cooldownSecs, holder.settings.expirationSecs)
    return VaultRequest.ReplaceGuardian(
      config, replace.owners, replace.modules, successor.peer, replace.safeNonce,
      own = OwnReplacement(book, record(book, successor.id)),
    )
  }

  /** Guardian: the code that shows a vault this phone guards, for the owner to scan again after a restore. */
  fun vaultCode(vault: VaultKey): List<String> {
    val book = store.read()
    val held = core.view(book).vault(vault)
    if (held == null || held.role != VaultRole.Guardian || held.state != PinStatus.Checked) throw PairFailure(PairFailureCode.NotAvailable)
    return session.vaultCode(book, vault)
  }

  /** This phone is about to sign a guardian replacement: the pin the vault will have is staged, not applied. */
  fun stageReplacement(after: VaultPin, safeNonce: String) {
    val book = store.read()
    val view = core.view(book)
    val held = view.vault(after.key) ?: throw PairFailure(PairFailureCode.NotPaired)
    val next = when (held.role) {
      VaultRole.Owner -> {
        val successor = view.pairings.firstOrNull {
          it.role == VaultRole.Owner && it.peer.equals(after.guardian, ignoreCase = true) && it.own.equals(after.owner, ignoreCase = true)
        } ?: throw PairFailure(PairFailureCode.NotPaired)
        transition { core.staged(book, after.key, after, record(book, successor.id), safeNonce) }
      }
      VaultRole.Guardian -> transition { core.handingOver(book, after.key, after, safeNonce) }
    }
    store.write(next)
  }

  /** The chain shows one of the staged replacements; the core decides which and applies it. */
  fun replaced(vault: VaultKey, reads: List<ByteArray>) {
    val book = store.read()
    store.write(transition { core.replaced(book, vault, reads) })
  }

  /**
   * A vault found again from the seed. The core compares it against every key of this persona and pins it when a
   * pairing vouches for the other key; otherwise the user vouches in [confirm], a window the app cannot answer.
   * Returns false when the user did not. A guardian vault found on account 0 reseals the slot for [keepSlot].
   */
  suspend fun recovered(
    vault: RecoveredVaultData,
    reads: List<ByteArray>,
    other: String,
    keepSlot: (ByteArray) -> Unit,
    /** Stores the new book. The owner's recovery supplies one that lists the owner wallet in the same write. */
    commit: ((ByteArray) -> Unit)? = null,
    confirm: suspend (String) -> Boolean,
  ): Boolean {
    val book = store.read()
    val first = transition { session.recovered(book, vault, reads, vouched = false) }
    val result = if (first.pinned) {
      first
    } else {
      if (!confirm(other)) return false
      transition { session.recovered(book, vault, reads, vouched = true) }
    }
    if (!result.pinned) return false
    // The slot is resealed before the pin is stored: a pin without the reservation would let the wallet spend from
    // its own guardian key, while a reservation without the pin is harmless.
    if (result.reserveAccountZero) session.reserveAccountZero(vault.config.guardian)?.let(keepSlot)
    (commit ?: store::write)(result.book)
    return true
  }

  /**
   * This phone stops recognising a vault; the chain is not touched. The user confirms in [confirm], told whether this
   * phone still guards it; while it does, [authorize] asks for the password as well, because forgetting then removes
   * the only means this phone has to stop a withdrawal. Returns false when either answer was no.
   */
  suspend fun forgotten(vault: VaultKey, confirm: suspend (stillGuarding: Boolean) -> Boolean, authorize: suspend () -> Boolean): Boolean {
    val held = view().vault(vault) ?: throw PairFailure(PairFailureCode.NotPaired)
    val guarding = held.role == VaultRole.Guardian
    if (!confirm(guarding)) return false
    if (guarding && !authorize()) return false
    val book = store.read()
    store.write(transition { core.forget(book, vault) })
    return true
  }

  /**
   * The setup failed or was given up: every pairing step that has not reached a vault goes. An unchecked vault may
   * already be on the chain, which this phone cannot tell, so it goes only if the user agrees in [confirm], a window
   * the app cannot answer. A refusal stores nothing.
   */
  suspend fun abandon(confirm: suspend (String) -> Boolean) {
    val book = store.read()
    val next = transition { core.abandon(book) }
    val losing = dropped(book, next, VaultRole.Owner)
    for (vault in losing) if (!confirm(vault.safe)) throw PairFailure(PairFailureCode.NotAvailable)
    // The user agreed to this book; one that changed in the meantime is not overwritten.
    if (losing.isNotEmpty() && !store.read().contentEquals(book)) throw PairFailure(PairFailureCode.NotAvailable)
    store.write(next)
  }

  /** Owner: the old guardian's signature for the staged replacement arrived. */
  fun cosigned(vault: VaultKey) {
    val book = store.read()
    store.write(transition { core.cosigned(book, vault) })
  }

  fun cancel() {
    current?.close()
    current = null
  }

  private fun <T> step(call: (CorePairing) -> T): T {
    val pairing = current ?: throw PairFailure(PairFailureCode.NotAvailable)
    return try {
      call(pairing)
    } catch (failure: PairFailure) {
      cancel()
      throw failure
    } catch (failure: BookFailure) {
      cancel()
      throw failure.asPairFailure()
    }
  }

  private inline fun <T> transition(change: () -> T): T =
    try {
      change()
    } catch (failure: BookFailure) {
      throw failure.asPairFailure()
    }

  private fun record(book: ByteArray, pairing: ByteArray): PairingRecord = transition { core.record(book, pairing) }
}
