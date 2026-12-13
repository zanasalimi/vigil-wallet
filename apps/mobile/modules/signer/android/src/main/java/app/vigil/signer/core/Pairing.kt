package app.vigil.signer.core

import app.vigil.signer.logic.Encoding

/** Why a pairing step failed. A failure of the exchange itself ends the session. */
enum class PairFailureCode {
  NotAvailable, WrongOrder, Expired, Failed, BadLabel, BadParams, SameKey, BadFrame, CommitMismatch,
  BadSignature, Randomness, Locked, Internal,
  // Text-frame errors, raised before the exchange sees the frame.
  BadPart, TooLarge, Incomplete, Inconsistent, UnknownVersion, UnknownKind, Malformed, TrailingData,
  // The vault the main phone described is not the one these two keys agreed to pair for.
  PlanMismatch,
  // This phone already recognises as many vaults as it can hold.
  VaultsFull,
  // Too many guardian replacements were signed for one Safe step and none has run.
  AttemptsExhausted,
}

class PairFailure(val code: PairFailureCode) : Exception(code.name)

/** What both phones build the vault with. The salt arrives later, in the vault plan frame. */
data class PairingSettings(val chainId: ULong, val cooldownSecs: UInt, val expirationSecs: UInt)

/** One exchange in progress, as plain Kotlin types. Closing it drops the nonces and the session. */
interface CorePairing : AutoCloseable {
  /** The text parts to show next; the same ones again while that step lasts. */
  fun frames(): List<String>

  /** Takes every part of the other phone's next frame. Throws [PairFailure]. */
  fun accept(parts: List<String>)

  /** Six digits, once the other phone's frames have checked out. */
  fun code(): String

  /** The user's answer to "do the codes match?". Only `true` yields the agreement. */
  fun confirm(matches: Boolean): PairedPeer?
}

/** A vault as the core computed it from the plan frame's parameters, never from a claim of the app. */
data class PlannedVault(
  val chainId: ULong,
  val owner: String,
  val guardian: String,
  val cooldownSecs: UInt,
  val expirationSecs: UInt,
  val safe: String,
  val delay: String,
  val canceller: String,
) {
  fun pin() = VaultPin(chainId, safe, delay, canceller, guardian, owner)
}

object PairingRules {
  /**
   * The vault a guardian may join: only the one the two paired keys and the agreed settings
   * describe. Without this, a main phone could pair and then name any vault it likes.
   */
  fun joinable(planned: PlannedVault, peer: PairedPeer): VaultPin {
    if (peer.role != PairedRole.Guardian) throw PairFailure(PairFailureCode.NotAvailable)
    val same = planned.owner.equals(peer.peer, ignoreCase = true) &&
      planned.guardian.equals(peer.own, ignoreCase = true) &&
      planned.chainId == peer.chainId &&
      planned.cooldownSecs == peer.cooldownSecs &&
      planned.expirationSecs == peer.expirationSecs
    if (!same) throw PairFailure(PairFailureCode.PlanMismatch)
    return planned.pin()
  }

  /**
   * The vault the main phone may sign the creation of: the one its own pairing agreed on, for this
   * guardian, this owner account, this network and this waiting time. Whatever the app asks for
   * is checked against what native code stored, so a compromised app cannot swap in a guardian
   * the user never paired with. Returns the stored pairing, whose label the sheet shows.
   */
  fun creatable(create: VaultRequest.Create, chainId: ULong, peer: PairedPeer?): PairedPeer {
    if (peer == null || peer.role != PairedRole.Main) throw PairFailure(PairFailureCode.NotAvailable)
    val same = create.guardian.equals(peer.peer, ignoreCase = true) &&
      create.owner.equals(peer.own, ignoreCase = true) &&
      chainId == peer.chainId &&
      create.cooldownSecs == peer.cooldownSecs &&
      // The salt fixes the vault's addresses. The guardian pinned the vault of the salt this phone
      // showed, so any other salt would deploy a vault the guardian cannot cancel from.
      peer.planSalt.isNotEmpty() &&
      peer.planSalt == Encoding.toHex(create.salt)
    if (!same) throw PairFailure(PairFailureCode.PlanMismatch)
    return peer
  }

  /**
   * The guardian replacement this phone may sign, on either side of it. The vault, its owners and its modules
   * come from the pin and the pairings native code stored, so the app can only name the new guardian and the
   * order the Safe lists owners and modules in, which a stored record cannot know. A pin that has not passed
   * the chain check is not a vault to change.
   *
   * The old owner set is the main account and the guardian the pin recorded, never what the newest pairing says:
   * the new guardian pairs first, and its pairing must not stand in for the one being replaced.
   */
  fun replaceable(replace: VaultRequest.ReplaceGuardian, chainId: ULong, record: PairedRecord): VaultRequest.ReplaceGuardian {
    val peer = record.peer
    if (peer == null || chainId != peer.chainId) throw PairFailure(PairFailureCode.NotAvailable)
    val pin = record.vaults.firstOrNull {
      it.chainId == chainId && it.safe.equals(replace.config.safe, ignoreCase = true) && !record.isProvisional(it.key)
    } ?: throw PairFailure(PairFailureCode.PlanMismatch)
    // Which side this phone is decides how the replacement is built, so a request cannot choose it: the owner
    // builds its own, the guardian only accepts the one it was sent.
    if ((peer.role == PairedRole.Guardian) != (replace.proposed != null)) throw PairFailure(PairFailureCode.PlanMismatch)
    val (owner, guardian) = when (peer.role) {
      PairedRole.Main -> peer.own to mainReplacing(replace, peer, record.successor, pin)
      PairedRole.Guardian -> peer.peer to guardianReplacing(replace, peer, pin)
    }
    val owners = inOrderOf(replace.owners, listOf(owner, guardian))
    val modules = inOrderOf(replace.modules, listOf(pin.delay, pin.canceller))
    val config = VaultConfigData(pin.safe, pin.delay, pin.canceller, owner, guardian, peer.cooldownSecs, peer.expirationSecs)
    return VaultRequest.ReplaceGuardian(config, owners, modules, replace.newGuardian, replace.safeNonce, replace.proposed)
  }

  /** Main phone: the guardian in force, which the pin must record, and the new one must be the one that paired for it. */
  private fun mainReplacing(replace: VaultRequest.ReplaceGuardian, peer: PairedPeer, successor: PairedPeer?, pin: VaultPin): String {
    if (successor == null) throw PairFailure(PairFailureCode.NotAvailable)
    val sameAccount = successor.role == PairedRole.Main &&
      successor.account == peer.account &&
      successor.own.equals(peer.own, ignoreCase = true) &&
      successor.chainId == peer.chainId &&
      successor.cooldownSecs == peer.cooldownSecs &&
      successor.expirationSecs == peer.expirationSecs
    val recorded = pin.guardian.equals(peer.peer, ignoreCase = true) && !pin.guardian.equals(VaultPin.NO_GUARDIAN, ignoreCase = true)
    val newOne = replace.newGuardian
    val fresh = newOne.equals(successor.peer, ignoreCase = true) &&
      !newOne.equals(pin.guardian, ignoreCase = true) &&
      !newOne.equals(peer.own, ignoreCase = true)
    if (!sameAccount || !recorded || !fresh) throw PairFailure(PairFailureCode.PlanMismatch)
    return pin.guardian
  }

  /** Guardian being replaced: it must be the guardian the pin records, and the new one cannot be itself or the owner. */
  private fun guardianReplacing(replace: VaultRequest.ReplaceGuardian, peer: PairedPeer, pin: VaultPin): String {
    val newOne = replace.newGuardian
    val ok = pin.guardian.equals(peer.own, ignoreCase = true) &&
      !newOne.equals(peer.own, ignoreCase = true) &&
      !newOne.equals(peer.peer, ignoreCase = true) &&
      !newOne.equals(VaultPin.NO_GUARDIAN, ignoreCase = true)
    if (!ok) throw PairFailure(PairFailureCode.PlanMismatch)
    return peer.own
  }

  /** The stored addresses, listed as [theirs] lists them; anything that is not the same set is refused. */
  private fun inOrderOf(theirs: List<String>, stored: List<String>): List<String> {
    val sameSet = theirs.size == stored.size &&
      stored.all { address -> theirs.count { it.equals(address, ignoreCase = true) } == 1 }
    if (!sameSet) throw PairFailure(PairFailureCode.PlanMismatch)
    return theirs.map { item -> stored.first { it.equals(item, ignoreCase = true) } }
  }
}

/** Where the agreement and the pins are kept: the open persona's sealed document. */
interface PairedStore {
  fun read(): PairedRecord

  fun write(record: PairedRecord)
}

/**
 * Drives one pairing at a time and writes what it learns into the persona's store. The agreement
 * is stored only after both users confirmed the code; the vault pin is stored only from the core's
 * own computation of a plan that matches that agreement.
 */
class PairingFlow(
  private val begin: (PairedRole, UInt, String, PairingSettings?) -> CorePairing,
  private val store: PairedStore,
  /** The vault a plan frame describes, once its signature checks out against the stored pairing. */
  private val plan: (PairedPeer, List<String>) -> PlannedVault,
  /** The plan frame for the stored pairing, signed by the account that made it. */
  private val signPlan: (PairedPeer, ByteArray) -> List<String>,
  /** The frame that hands a vault to the guardian of the stored pairing, signed by the account that made it. */
  private val signMove: (PairedPeer, VaultPin) -> List<String> = { _, _ -> throw PairFailure(PairFailureCode.NotAvailable) },
  /**
   * Whether the core accepts [snapshot], the raw results of its reads, as the vault [config] on [chainId]. The
   * app only carries the bytes; the verdict is the core's. Without a core nothing holds.
   */
  private val holds: (ULong, VaultConfigData, List<ByteArray>) -> Boolean = { _, _, _ -> false },
  /** The address of this phone's derived account, which a recovered vault must name as its owner. */
  private val ownerOf: (UInt) -> String = { throw PairFailure(PairFailureCode.NotAvailable) },
) {
  private var current: CorePairing? = null

  /** The exchange in progress pairs the guardian that is to take over, not the first guardian. */
  private var replacing = false

  fun begin(role: PairedRole, account: UInt, label: String, settings: PairingSettings?) {
    cancel()
    current = begin.invoke(role, account, label, settings)
  }

  /**
   * Main phone: pairs the guardian that is to take over a vault. The account and the settings are those of the pairing
   * in force, which the app cannot change, so the new guardian is paired for the same vault terms. The result is kept
   * beside that pairing; the old guardian is still the one to co-sign the replacement.
   */
  fun beginReplacement(label: String) {
    val record = store.read()
    val peer = record.peer
    val hasCheckedVault = record.vaults.any { !record.isProvisional(it.key) }
    if (peer == null || peer.role != PairedRole.Main || !hasCheckedVault) throw PairFailure(PairFailureCode.NotAvailable)
    cancel()
    current = begin.invoke(PairedRole.Main, peer.account, label, PairingSettings(peer.chainId, peer.cooldownSecs, peer.expirationSecs))
    replacing = true
  }

  fun frames(): List<String> = step { it.frames() }

  fun accept(parts: List<String>) = step { it.accept(parts) }

  /**
   * The user's answer about the six digits. The digits go to [show] and nowhere else: this class has
   * no call that returns them or confirms for the user, so the app can neither read them nor say they
   * match. Null when the user said the codes differ or walked away; the exchange is over either way.
   */
  suspend fun compare(show: suspend (String) -> Boolean): PairedPeer? {
    val digits = step { it.code() }
    val matches = try {
      show(digits)
    } catch (gone: Throwable) {
      cancel()
      throw gone
    }
    return confirm(matches)
  }

  private fun confirm(matches: Boolean): PairedPeer? {
    val forSuccessor = replacing
    val peer = step { it.confirm(matches) }
    cancel()
    if (peer == null) return null
    val record = store.read()
    if (!forSuccessor) {
      // A pairing with someone else would strand every checked vault: the guardian refuses releases for an owner it
      // is not paired with, and the main phone has no way left to reach the guardian its pins name. The way to change
      // guardian is the replacement; the same counterparty pairing again, for example on a restored phone, is fine.
      val current = record.peer
      val strands = current != null &&
        !current.peer.equals(peer.peer, ignoreCase = true) &&
        record.vaults.any { !record.isProvisional(it.key) }
      if (strands) throw PairFailure(PairFailureCode.NotAvailable)
      store.write(record.copy(peer = peer))
      return peer
    }
    // The same phone again is no replacement; saying so now spares the user the rest of the flow.
    if (peer.peer.equals(record.peer?.peer, ignoreCase = true)) throw PairFailure(PairFailureCode.SameKey)
    store.write(record.withSuccessor(peer))
    return peer
  }

  /** Guardian side: the plan frame names the vault; it is pinned only if it fits the agreement. */
  fun join(parts: List<String>): VaultPin {
    val peer = store.read().peer ?: throw PairFailure(PairFailureCode.NotAvailable)
    val pin = PairingRules.joinable(plan(peer, parts), peer)
    store.write(store.read().withProvisional(pin))
    return pin
  }

  /**
   * Main side: the frame that tells the guardian which vault to join. Everything in it except the
   * salt comes from the pairing this phone stored, and it is signed over that pairing, so neither
   * the app nor anyone who copies the frame can put a different vault in front of the guardian.
   * The salt is kept with the pairing: the creation is signed only with it.
   */
  fun plan(salt: ByteArray): List<String> {
    val peer = store.read().peer ?: throw PairFailure(PairFailureCode.NotAvailable)
    if (peer.role != PairedRole.Main) throw PairFailure(PairFailureCode.NotAvailable)
    val frames = signPlan(peer, salt)
    val record = store.read()
    store.write(record.copy(peer = peer.copy(planSalt = Encoding.toHex(salt))))
    return frames
  }

  /**
   * Main side, after a guardian replacement: the frame that puts the vault in front of the new guardian. Only a
   * vault whose checked pin names the guardian this phone is now paired with is handed over, so the frame cannot
   * carry a vault the pin does not record or a guardian other than the paired one.
   */
  fun moveFrame(chainId: ULong, safe: String): List<String> {
    val record = store.read()
    val peer = record.peer
    if (peer == null || peer.role != PairedRole.Main || peer.chainId != chainId) throw PairFailure(PairFailureCode.NotAvailable)
    val key = keyOf(chainId, safe)
    val pin = record.vaults.firstOrNull { it.key.equals(key, ignoreCase = true) && !record.isProvisional(it.key) }
      ?: throw PairFailure(PairFailureCode.PlanMismatch)
    if (!pin.guardian.equals(peer.peer, ignoreCase = true)) throw PairFailure(PairFailureCode.PlanMismatch)
    return signMove(peer, pin)
  }

  /**
   * Main side: the vault this phone is about to sign the creation of is one it must recognise, but
   * only provisionally, until [verified] says the chain holds it as planned.
   */
  fun pinOwn(planned: PlannedVault) {
    store.write(store.read().withProvisional(planned.pin()))
  }

  /**
   * The app's reads of the vault show it as planned; the pin is kept for good only if the core agrees. What the app
   * claims about the chain is never enough: the core checks the bytes against the pin this phone stored. A vault
   * that is no longer unchecked passes again without a change, so a retry is harmless.
   */
  fun verified(chainId: ULong, safe: String, snapshot: List<ByteArray>) {
    val record = store.read()
    val key = keyOf(chainId, safe)
    val pin = record.vaults.firstOrNull { it.key.equals(key, ignoreCase = true) } ?: throw PairFailure(PairFailureCode.PlanMismatch)
    if (!holds(chainId, configOf(pin, record.peer), snapshot)) throw PairFailure(PairFailureCode.PlanMismatch)
    val next = record.promoted(key)
    if (next != record) store.write(next)
  }

  /** This phone is about to sign a guardian replacement: the pin the vault will have is staged, not applied. */
  fun stageReplacement(after: VaultPin, nonce: String) {
    store.write(store.read().withReplacement(after, nonce))
  }

  /**
   * The app's reads show the vault as the staged pin says it will be once the replacement has run; the core
   * confirms that against the staged pin, and the staged pin is applied. On the main phone the old guardian's
   * signature must have arrived as well, because without it the replacement cannot have run. A retry after the
   * pin was applied succeeds when the reads match the pin now held.
   */
  fun replaced(chainId: ULong, safe: String, snapshot: List<ByteArray>) {
    val record = store.read()
    val key = keyOf(chainId, safe)
    // Several attempts can be signed for one Safe step and any of them can be the one that ran, so the chain
    // decides which staged pin applies.
    val candidates = record.stagedFor(key)
    val staged = candidates.firstOrNull { holds(chainId, configOf(it, record.peer), snapshot) }
    if (candidates.isNotEmpty() && staged == null) throw PairFailure(PairFailureCode.PlanMismatch)
    val target = staged ?: record.vaults.firstOrNull { it.key.equals(key, ignoreCase = true) && !record.isProvisional(it.key) }
      ?: throw PairFailure(PairFailureCode.PlanMismatch)
    if (staged == null && !holds(chainId, configOf(target, record.peer), snapshot)) throw PairFailure(PairFailureCode.PlanMismatch)
    if (staged == null) {
      // A guardian whose own address the pin still names has not been replaced, whatever the reads show.
      if (record.peer?.role == PairedRole.Guardian && target.guardian.equals(record.peer.own, ignoreCase = true)) {
        throw PairFailure(PairFailureCode.PlanMismatch)
      }
      return
    }
    // The guardian that was replaced no longer guards the vault; the main phone takes the new pairing with the pin.
    val chosen = record.choosing(staged.canceller)
    val next = if (record.peer?.role == PairedRole.Guardian) chosen.handedOver(key) else chosen.replaced(key)
    if (next == record) throw PairFailure(PairFailureCode.PlanMismatch)
    store.write(next)
  }

  /**
   * A vault found again from the seed alone. The core must accept the reads as exactly this vault with [owner] and
   * [guardian]; then the guardian is vouched for, either by the pairing this phone holds with it or by the user in
   * [confirm], a window the app cannot answer. Only then is it pinned, so the core applies its vault rules to it.
   * Returns null when the user did not confirm.
   */
  suspend fun recovered(
    chainId: ULong,
    account: UInt,
    safe: String,
    delay: String,
    canceller: String,
    guardian: String,
    cooldownSecs: UInt,
    snapshot: List<ByteArray>,
    confirm: suspend (String) -> Boolean,
  ): VaultPin? {
    val record = store.read()
    val peer = record.peer
    if (peer?.role == PairedRole.Guardian) throw PairFailure(PairFailureCode.NotAvailable)
    val owner = ownerOf(account)
    val pin = VaultPin(chainId, safe, delay, canceller, guardian, owner)
    val config = VaultConfigData(safe, delay, canceller, owner, guardian, cooldownSecs, RECOVERED_EXPIRATION_SECS)
    if (!holds(chainId, config, snapshot)) throw PairFailure(PairFailureCode.PlanMismatch)
    val known = record.vaults.firstOrNull { it.key.equals(pin.key, ignoreCase = true) }
    if (known != null) {
      if (!known.guardian.equals(guardian, ignoreCase = true) || !known.owner.equals(owner, ignoreCase = true)) throw PairFailure(PairFailureCode.PlanMismatch)
      return known
    }
    val paired = peer != null && peer.peer.equals(guardian, ignoreCase = true) && peer.own.equals(owner, ignoreCase = true)
    if (!paired && !confirm(guardian)) return null
    store.write(store.read().withVault(pin))
    return pin
  }

  /**
   * The guardian phone restored from its own words. This phone's derived account is the guardian; the owner is the
   * other key of the vault, and the core must accept the reads as exactly that vault. The user then vouches for the
   * owner's address in [confirm], because nothing else here can: the pairing with the main phone did not survive.
   * What is stored is the pin and a pairing that carries the terms but no keys, so stopping a withdrawal works and
   * anything that needs the main phone's signature stays closed. Returns null when the user did not confirm.
   */
  suspend fun recoveredAsGuardian(
    chainId: ULong,
    safe: String,
    delay: String,
    canceller: String,
    owner: String,
    cooldownSecs: UInt,
    snapshot: List<ByteArray>,
    confirm: suspend (String) -> Boolean,
  ): VaultPin? {
    val record = store.read()
    val peer = record.peer
    if (peer?.role == PairedRole.Main) throw PairFailure(PairFailureCode.NotAvailable)
    val own = ownerOf(0u)
    if (owner.equals(own, ignoreCase = true)) throw PairFailure(PairFailureCode.PlanMismatch)
    if (peer != null && (!peer.own.equals(own, ignoreCase = true) || !peer.peer.equals(owner, ignoreCase = true))) {
      throw PairFailure(PairFailureCode.PlanMismatch)
    }
    val pin = VaultPin(chainId, safe, delay, canceller, own, owner)
    val config = VaultConfigData(safe, delay, canceller, owner, own, cooldownSecs, RECOVERED_EXPIRATION_SECS)
    if (!holds(chainId, config, snapshot)) throw PairFailure(PairFailureCode.PlanMismatch)
    val known = record.vaults.firstOrNull { it.key.equals(pin.key, ignoreCase = true) }
    if (known != null) {
      if (!known.guardian.equals(own, ignoreCase = true) || !known.owner.equals(owner, ignoreCase = true)) throw PairFailure(PairFailureCode.PlanMismatch)
      return known
    }
    if (!confirm(owner)) return null
    val pairing = peer ?: PairedPeer(
      role = PairedRole.Guardian,
      own = own,
      peer = owner,
      peerLabel = "",
      chainId = chainId,
      cooldownSecs = cooldownSecs,
      expirationSecs = RECOVERED_EXPIRATION_SECS,
      createdAt = (System.currentTimeMillis() / 1000).toULong(),
      account = 0u,
      peerPubkey = PairedPeer.RESTORED_PUBKEY,
      transcript = PairedPeer.RESTORED_TRANSCRIPT,
    )
    store.write(record.copy(peer = pairing).withVault(pin))
    return pin
  }

  /**
   * This phone stops recognising a vault; the chain is not touched, and the vault still needs this phone's key. The
   * user confirms in [confirm], which is told whether this phone still guards the vault so it can say the truth. While this phone is the vault's guardian the PIN is asked as well in [authorize],
   * because forgetting then removes the only means this phone has to stop a withdrawal. A vault already handed to a
   * new guardian needs no PIN. Returns false when either answer was no and nothing changed.
   */
  suspend fun forgotten(
    chainId: ULong,
    safe: String,
    confirm: suspend (stillGuarding: Boolean) -> Boolean,
    authorize: suspend () -> Boolean,
  ): Boolean {
    val record = store.read()
    val key = keyOf(chainId, safe)
    val pin = record.vaults.firstOrNull { it.key.equals(key, ignoreCase = true) } ?: throw PairFailure(PairFailureCode.NotAvailable)
    val peer = record.peer
    val guarding = peer != null && peer.own.equals(pin.guardian, ignoreCase = true)
    if (!confirm(guarding)) return false
    if (guarding && !authorize()) return false
    store.write(store.read().forgotten(pin.key))
    return true
  }

  private fun configOf(pin: VaultPin, peer: PairedPeer?): VaultConfigData {
    if (peer == null) throw PairFailure(PairFailureCode.NotAvailable)
    return VaultConfigData(pin.safe, pin.delay, pin.canceller, pin.owner, pin.guardian, peer.cooldownSecs, peer.expirationSecs)
  }

  companion object {
    /** The expiration every vault of this app is built with; a vault found again from the chain is read against it. */
    const val RECOVERED_EXPIRATION_SECS = 604_800u
  }

  /** The setup failed or was given up: the unchecked pin and the plan salt are dropped. */
  fun abandon() {
    store.write(store.read().abandoned())
  }

  fun cancel() {
    current?.close()
    current = null
    replacing = false
  }

  private fun <T> step(call: (CorePairing) -> T): T {
    val pairing = current ?: throw PairFailure(PairFailureCode.NotAvailable)
    return try {
      call(pairing)
    } catch (failure: PairFailure) {
      cancel()
      throw failure
    }
  }
}

private fun keyOf(chainId: ULong, safe: String) = "$chainId:${safe.lowercase()}"

/** The code as the app sees it: snake case, like every other reason that crosses to JavaScript. */
val PairFailureCode.wire: String
  get() = name.replace(Regex("([a-z])([A-Z])"), "$1_$2").lowercase()
