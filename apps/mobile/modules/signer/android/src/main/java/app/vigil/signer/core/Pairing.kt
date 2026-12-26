package app.vigil.signer.core

/** Why a pairing step failed. A failure of the exchange itself ends the session. */
enum class PairFailureCode {
  NotAvailable, WrongOrder, Expired, Failed, BadLabel, BadName, BadParams, SameKey, BadFrame, CommitMismatch,
  BadSignature, Randomness, Locked, Internal,
  // Text-frame errors, raised before the exchange sees the frame.
  BadPart, TooLarge, Incomplete, Inconsistent, UnknownVersion, UnknownKind, Malformed, TrailingData,
  // The vault the other phone described is not the one these two keys agreed to pair for.
  PlanMismatch,
  // The book's refusals.
  OwnedFull, GuardingFull, AlreadyPaired, SelfGuarding, NoMatchingKey, KeysExhausted, NotPaired,
  // Too many guardian replacements were signed for one Safe step and none has run.
  AttemptsExhausted,
  // The wallet list has no room for the owner wallet a recovered vault needs.
  WalletsFull,
}

class PairFailure(val code: PairFailureCode) : Exception(code.name)

enum class PairedRole(val wire: String) { Main("main"), Guardian("guardian") }

/** What both phones build the vault with. The salt arrives later, in the vault plan frame. */
data class PairingSettings(val chainId: ULong, val cooldownSecs: UInt, val expirationSecs: UInt)

/**
 * A vault the core may recognise when it decides what this slot is allowed to sign. The zero address stands for
 * no guardian, which the core matches against nothing.
 */
data class VaultPin(
  val role: VaultRole,
  val chainId: ULong,
  val safe: String,
  val delay: String,
  val canceller: String,
  val guardian: String,
  val owner: String,
) {
  val key: VaultKey get() = VaultKey(chainId, safe)

  companion object {
    const val NO_GUARDIAN = "0x0000000000000000000000000000000000000000"
  }
}

/** A confirmed pairing: what both phones agreed on and the book with it added, to store together. */
class Confirmed(val record: PairingRecord, val book: ByteArray)

/** One exchange in progress, as plain Kotlin types. Closing it drops the nonces and the session. */
interface CorePairing : AutoCloseable {
  /** The text parts to show next; the same ones again while that step lasts. */
  fun frames(): List<String>

  /** Takes every part of the other phone's next frame. Throws [PairFailure]. */
  fun accept(parts: List<String>)

  /** Six digits, once the other phone's frames have checked out. */
  fun code(): String

  /**
   * The user's answer to "do the codes match?". Only `true` yields the agreement, with [book] as it is once the
   * pairing is added. A peer that holds a key of this phone's words is refused. Throws [PairFailure].
   */
  fun confirm(matches: Boolean, book: ByteArray): Confirmed?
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
  fun pin(role: VaultRole) = VaultPin(role, chainId, safe, delay, canceller, guardian, owner)
}

object PairingRules {
  /**
   * The guardian replacement this phone may sign, on either side of it. The vault, its owners and its modules
   * come from the pin and the pairing in the book, so the app can only name the new guardian and the order the
   * Safe lists owners and modules in, which the book cannot know. A pin that has not passed the chain check is
   * not a vault to change. Which side this phone is decides how the replacement is built: the owner builds its
   * own, the guardian only accepts the one it was sent.
   */
  fun replaceable(replace: VaultRequest.ReplaceGuardian, chainId: ULong, view: BookView): VaultRequest.ReplaceGuardian {
    val vault = view.vault(VaultKey(chainId, replace.config.safe))
    if (vault == null || vault.state != PinStatus.Checked) throw PairFailure(PairFailureCode.PlanMismatch)
    val pairing = view.pairing(vault.pairing) ?: throw PairFailure(PairFailureCode.NotAvailable)
    if ((vault.role == VaultRole.Guardian) != (replace.proposed != null)) throw PairFailure(PairFailureCode.PlanMismatch)
    val pin = vault.pin
    val newOne = replace.newGuardian
    val fresh = !newOne.equals(pin.guardian, ignoreCase = true) &&
      !newOne.equals(pin.owner, ignoreCase = true) &&
      !newOne.equals(VaultPin.NO_GUARDIAN, ignoreCase = true)
    if (!fresh || pin.guardian.equals(VaultPin.NO_GUARDIAN, ignoreCase = true)) throw PairFailure(PairFailureCode.PlanMismatch)
    if (vault.role == VaultRole.Owner) {
      // The new guardian must be one this owner paired with for this vault's terms.
      val paired = view.pairings.any {
        it.role == VaultRole.Owner && it.peer.equals(newOne, ignoreCase = true) && it.own.equals(pin.owner, ignoreCase = true) &&
          it.settings == pairing.settings
      }
      if (!paired) throw PairFailure(PairFailureCode.NotAvailable)
    }
    val owners = inOrderOf(replace.owners, listOf(pin.owner, pin.guardian))
    val modules = inOrderOf(replace.modules, listOf(pin.delay, pin.canceller))
    val settings = pairing.settings
    val config = VaultConfigData(pin.safe, pin.delay, pin.canceller, pin.owner, pin.guardian, settings.cooldownSecs, settings.expirationSecs)
    return VaultRequest.ReplaceGuardian(config, owners, modules, newOne, replace.safeNonce, replace.proposed, replace.own)
  }

  /** The stored addresses, listed as [theirs] lists them; anything that is not the same set is refused. */
  private fun inOrderOf(theirs: List<String>, stored: List<String>): List<String> {
    val sameSet = theirs.size == stored.size &&
      stored.all { address -> theirs.count { it.equals(address, ignoreCase = true) } == 1 }
    if (!sameSet) throw PairFailure(PairFailureCode.PlanMismatch)
    return theirs.map { item -> stored.first { it.equals(item, ignoreCase = true) } }
  }
}

/** The code as the app sees it: snake case, like every other reason that crosses to JavaScript. */
val PairFailureCode.wire: String
  get() = name.replace(Regex("([a-z])([A-Z])"), "$1_$2").lowercase()

/** A book refusal as a pairing failure, so the app sees one list of reasons. */
fun BookFailure.asPairFailure(): PairFailure =
  PairFailure(
    when (code) {
      BookFailureCode.OwnedFull -> PairFailureCode.OwnedFull
      BookFailureCode.GuardingFull -> PairFailureCode.GuardingFull
      BookFailureCode.AlreadyPaired -> PairFailureCode.AlreadyPaired
      BookFailureCode.SelfGuarding -> PairFailureCode.SelfGuarding
      BookFailureCode.NoMatchingKey -> PairFailureCode.NoMatchingKey
      BookFailureCode.KeysExhausted -> PairFailureCode.KeysExhausted
      BookFailureCode.NotPaired -> PairFailureCode.NotPaired
      BookFailureCode.AttemptsExhausted -> PairFailureCode.AttemptsExhausted
      BookFailureCode.Mismatch -> PairFailureCode.PlanMismatch
      BookFailureCode.Malformed -> PairFailureCode.Malformed
      BookFailureCode.WrongState, BookFailureCode.Unreadable -> PairFailureCode.NotAvailable
      BookFailureCode.Internal -> PairFailureCode.Internal
    },
  )
