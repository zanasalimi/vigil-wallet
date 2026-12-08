package app.vigil.signer.core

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
  fun pin() = VaultPin(chainId, safe, delay, canceller)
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
      create.cooldownSecs == peer.cooldownSecs
    if (!same) throw PairFailure(PairFailureCode.PlanMismatch)
    return peer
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
) {
  private var current: CorePairing? = null

  fun begin(role: PairedRole, account: UInt, label: String, settings: PairingSettings?) {
    cancel()
    current = begin.invoke(role, account, label, settings)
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
    val peer = step { it.confirm(matches) }
    cancel()
    if (peer != null) store.write(store.read().copy(peer = peer))
    return peer
  }

  /** Guardian side: the plan frame names the vault; it is pinned only if it fits the agreement. */
  fun join(parts: List<String>): VaultPin {
    val peer = store.read().peer ?: throw PairFailure(PairFailureCode.NotAvailable)
    val pin = PairingRules.joinable(plan(peer, parts), peer)
    store.write(store.read().withVault(pin))
    return pin
  }

  /**
   * Main side: the frame that tells the guardian which vault to join. Everything in it except the
   * salt comes from the pairing this phone stored, and it is signed over that pairing, so neither
   * the app nor anyone who copies the frame can put a different vault in front of the guardian.
   */
  fun plan(salt: ByteArray): List<String> {
    val peer = store.read().peer ?: throw PairFailure(PairFailureCode.NotAvailable)
    if (peer.role != PairedRole.Main) throw PairFailure(PairFailureCode.NotAvailable)
    return signPlan(peer, salt)
  }

  /** Main side: the vault this phone just asked the core to create is one it must recognise. */
  fun pinOwn(planned: PlannedVault) {
    store.write(store.read().withVault(planned.pin()))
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
    }
  }
}

/** The code as the app sees it: snake case, like every other reason that crosses to JavaScript. */
val PairFailureCode.wire: String
  get() = name.replace(Regex("([a-z])([A-Z])"), "$1_$2").lowercase()
