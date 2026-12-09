package app.vigil.signer.core

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * A vault the core may recognise when it decides what this slot is allowed to sign. [guardian] is the
 * guardian recorded when the vault was paired; the zero address stands for none, which the core
 * matches against nothing, so a pin without one refuses guardian requests instead of allowing them.
 */
data class VaultPin(
  val chainId: ULong,
  val safe: String,
  val delay: String,
  val canceller: String,
  val guardian: String = NO_GUARDIAN,
) {
  val key: String get() = "$chainId:${safe.lowercase()}"

  companion object {
    const val NO_GUARDIAN = "0x0000000000000000000000000000000000000000"
  }
}

/** The sealed document has a native section that cannot be read. Writing over it would drop the pairing. */
class PairedRecordUnreadable : Exception("The native section of the store is unreadable")

/** The app handed over a store document that is not a JSON object. */
class UnreadableDocument : Exception("The store document is not a JSON object")

enum class PairedRole(val wire: String) { Main("main"), Guardian("guardian") }

/** What the code check on both phones agreed on. Public data: addresses, a label and the settings. */
data class PairedPeer(
  val role: PairedRole,
  val own: String,
  val peer: String,
  val peerLabel: String,
  val chainId: ULong,
  val cooldownSecs: UInt,
  val expirationSecs: UInt,
  val createdAt: ULong,
  /** The derived account that made the pairing on a main phone; 0 on a guardian. */
  val account: UInt,
  /** The other phone's compressed key in hex, which a vault plan's signature is checked against. */
  val peerPubkey: String,
  /** What both phones hashed of the exchange, in hex; a vault plan is signed over it. */
  val transcript: String,
  /**
   * Main phone only: the salt of the vault plan this phone showed its guardian, in hex, or empty when
   * none is outstanding. A creation is signed only with this salt, so the vault that gets deployed is
   * the one the guardian joined.
   */
  val planSalt: String = "",
)

/**
 * The part of a persona's sealed document that only native code writes: who this phone is paired
 * with and which vaults it recognises. The signing context is filled from here, never from
 * anything JavaScript sends, so a compromised app cannot add a vault the core would then trust.
 * Anything unreadable reads as nothing paired, which makes the core refuse more, not less.
 *
 * It also keeps this persona's share of the install's alert filter, in base64. The core removes
 * exactly these entries when the share is replaced, so a list JavaScript could choose would let
 * it strip another persona's entries out of the shared filter and mute that persona's alerts.
 */
data class PairedRecord(
  val peer: PairedPeer?,
  val vaults: List<VaultPin>,
  val filterInserts: String = "",
  /** The [VaultPin.key] of the one pin whose vault has not been checked on the chain yet, or empty. */
  val provisional: String = "",
  /**
   * What the pin of one checked vault becomes once the guardian replacement this phone signed has run
   * on the chain, or null. It is written before signing and applied only by [replaced], so a replacement
   * that was never confirmed leaves the old guardian in place.
   */
  val replacement: VaultPin? = null,
  /**
   * The pairing made with the guardian that is to take over, on a main phone. The pairing in force stays
   * [peer] until [replaced] confirms the chain holds the new guardian, because the old guardian is still
   * the one that has to co-sign the replacement itself.
   */
  val successor: PairedPeer? = null,
) {
  /** A pairing for the next guardian; a newer one takes the place of an older one that was never used. */
  fun withSuccessor(pairing: PairedPeer): PairedRecord = copy(successor = pairing)

  /**
   * A full list takes no new pin. Dropping an old one to make room would silently stop this phone
   * recognising a vault that may still hold funds, so the new one is refused instead.
   */
  fun withVault(pin: VaultPin): PairedRecord =
    when {
      vaults.any { it.key == pin.key } -> this
      vaults.size >= MAX_VAULTS -> throw PairFailure(PairFailureCode.VaultsFull)
      else -> copy(vaults = vaults + pin)
    }

  /**
   * A pin for a vault that has not been checked on the chain yet. There is one per pairing: a new
   * attempt takes the place of the one before it, because only a vault that never passed the check
   * is replaced, so abandoned setups cannot fill the list. A pin that already passed is never
   * replaced, and a full list of such pins still refuses a new one.
   */
  fun withProvisional(pin: VaultPin): PairedRecord {
    if (vaults.any { it.key == pin.key }) return this
    val kept = if (provisional.isEmpty()) vaults else vaults.filter { it.key != provisional }
    if (kept.size >= MAX_VAULTS) throw PairFailure(PairFailureCode.VaultsFull)
    return copy(vaults = kept + pin, provisional = pin.key)
  }

  /** The vault passed the chain check, so its pin stays for good and its plan salt is spent. */
  fun promoted(key: String): PairedRecord {
    if (provisional.isEmpty() || !provisional.equals(key, ignoreCase = true)) return this
    return copy(provisional = "", peer = peer?.copy(planSalt = ""))
  }

  /** Stages the pin a vault takes after a guardian replacement; only a vault that passed the chain check qualifies. */
  fun withReplacement(pin: VaultPin): PairedRecord {
    val current = vaults.firstOrNull { it.key == pin.key && !it.key.equals(provisional, ignoreCase = true) }
      ?: throw PairFailure(PairFailureCode.PlanMismatch)
    if (!pin.delay.equals(current.delay, ignoreCase = true)) throw PairFailure(PairFailureCode.PlanMismatch)
    return copy(replacement = pin.copy(safe = current.safe))
  }

  /**
   * The chain shows [guardian] and [canceller] on the vault. The staged pin is applied only when it is for
   * this vault and names exactly these two; anything else leaves the record untouched.
   */
  fun replaced(key: String, guardian: String, canceller: String): PairedRecord {
    val staged = replacement ?: return this
    if (!matches(staged, key, guardian, canceller)) return this
    // The pairing with the new guardian takes over with the pin; without one this phone could not
    // reach the guardian the vault now needs.
    val next = successor?.takeIf { it.peer.equals(guardian, ignoreCase = true) } ?: return this
    return copy(
      vaults = vaults.map { if (it.key == staged.key) staged else it },
      replacement = null,
      peer = next.copy(planSalt = ""),
      successor = null,
    )
  }

  /**
   * On the guardian that was replaced: the chain shows the new guardian and canceller the staged pin
   * names, so this phone no longer guards the vault and forgets it. Anything else changes nothing.
   */
  fun handedOver(key: String, guardian: String, canceller: String): PairedRecord {
    val staged = replacement ?: return this
    if (!matches(staged, key, guardian, canceller)) return this
    return copy(vaults = vaults.filter { it.key != staged.key }, replacement = null)
  }

  private fun matches(staged: VaultPin, key: String, guardian: String, canceller: String) =
    staged.key.equals(key, ignoreCase = true) &&
      staged.guardian.equals(guardian, ignoreCase = true) &&
      staged.canceller.equals(canceller, ignoreCase = true)

  /** The setup failed or was abandoned: the unchecked pin and the plan salt go, a checked pin never does. */
  fun abandoned(): PairedRecord =
    copy(
      vaults = if (provisional.isEmpty()) vaults else vaults.filter { it.key != provisional },
      provisional = "",
      peer = peer?.copy(planSalt = ""),
    )

  companion object {
    val empty = PairedRecord(null, emptyList())

    private const val KEY = "native"
    const val MAX_VAULTS = 8

    /** 256 hashes of 32 bytes in base64 is 10 924 characters; a little room, no more. */
    const val MAX_INSERTS_CHARS = 11_000
    private val base64 = Regex("^[A-Za-z0-9+/]*={0,2}$")
    private val address = Regex("^0x[0-9a-fA-F]{40}$")
    private val digits = Regex("^[0-9]{1,20}$")
    private val publicKey = Regex("^0[23][0-9a-f]{64}$")
    private val hash = Regex("^[0-9a-f]{64}$")
    private val optionalHash = Regex("^([0-9a-f]{64})?$")
    private const val MAX_ACCOUNT = 0x7fff_ffffL

    /** For deciding what to sign: anything unreadable reads as nothing paired, so the core refuses more. */
    fun read(document: ByteArray?): PairedRecord =
      try {
        readStrict(document)
      } catch (unreadable: PairedRecordUnreadable) {
        empty
      }

    /**
     * For changing the record: a native section that exists but cannot be read is an error, because
     * treating it as empty and writing back would wipe the peer and every pin.
     */
    fun readStrict(document: ByteArray?): PairedRecord {
      val root = parse(document) ?: return empty
      if (!root.has(KEY)) return empty
      val section = root.optJSONObject(KEY) ?: throw PairedRecordUnreadable()
      return try {
        decode(section)
      } catch (invalid: JSONException) {
        throw PairedRecordUnreadable()
      } catch (invalid: IllegalArgumentException) {
        throw PairedRecordUnreadable()
      }
    }

    fun write(document: ByteArray?, record: PairedRecord): ByteArray {
      // The store starts as an empty CBOR map; the app's own reader takes the version tag as its sign of a document it wrote.
      val root = parse(document) ?: JSONObject().put("v", 1)
      return root.put(KEY, encode(record)).toString().toByteArray(Charsets.UTF_8)
    }

    /**
     * The document the app wants to store, with its own claim to the native section replaced by what is stored.
     * Anything that is not a JSON object is refused: written as it is, it would leave the stored document
     * without a native section and the next read would see a phone that is paired with nobody.
     */
    fun carryOver(stored: ByteArray?, incoming: ByteArray): ByteArray {
      val root = parse(incoming) ?: throw UnreadableDocument()
      val section = parse(stored)?.optJSONObject(KEY)
      root.remove(KEY)
      if (section != null) root.put(KEY, section)
      return root.toString().toByteArray(Charsets.UTF_8)
    }

    /**
     * The base64 inserts to take out of the filter. The sealed ones win. A store from before they
     * moved here still has them among the app's own fields, and those are read once, by this side
     * from the stored document, so a later request from the app cannot choose them.
     */
    fun previousInserts(document: ByteArray?): String {
      val root = parse(document) ?: return ""
      val sealed = root.optJSONObject(KEY)?.optString("filterInserts", "").orEmpty()
      if (sealed.isNotEmpty()) return sealed
      val legacy = root.optJSONObject("persona")?.optString("filterInserts", "").orEmpty()
      return if (legacy.length <= MAX_INSERTS_CHARS && base64.matches(legacy)) legacy else ""
    }

    private fun parse(document: ByteArray?): JSONObject? {
      if (document == null || document.isEmpty()) return null
      return try {
        JSONObject(document.toString(Charsets.UTF_8))
      } catch (invalid: JSONException) {
        null
      }
    }

    private fun decode(section: JSONObject): PairedRecord {
      val list = section.optJSONArray("vaults") ?: JSONArray()
      require(list.length() <= MAX_VAULTS)
      val vaults = (0 until list.length()).map { index -> pinOf(list.getJSONObject(index)) }
      val peer = section.optJSONObject("peer")?.let(::peerOf)
      val successor = section.optJSONObject("successor")?.let(::peerOf)
      val inserts = section.optString("filterInserts", "")
      require(inserts.length <= MAX_INSERTS_CHARS && base64.matches(inserts))
      val provisional = section.optString("provisional", "")
      require(provisional.isEmpty() || vaults.any { it.key == provisional })
      val replacement = section.optJSONObject("replacement")?.let(::pinOf)
      require(replacement == null || vaults.any { it.key == replacement.key })
      return PairedRecord(peer, vaults, inserts, provisional, replacement, successor)
    }

    private fun peerOf(entry: JSONObject) = PairedPeer(
      role = PairedRole.entries.first { it.wire == entry.getString("role") },
      own = addressOf(entry.getString("own")),
      peer = addressOf(entry.getString("peer")),
      peerLabel = entry.getString("peerLabel"),
      chainId = number(entry.getString("chainId")),
      cooldownSecs = number(entry.getString("cooldownSecs")).toUInt(),
      expirationSecs = number(entry.getString("expirationSecs")).toUInt(),
      createdAt = number(entry.getString("createdAt")),
      account = number(entry.getString("account")).also { require(it <= MAX_ACCOUNT.toULong()) }.toUInt(),
      peerPubkey = entry.getString("peerPubkey").also { require(publicKey.matches(it)) },
      transcript = entry.getString("transcript").also { require(hash.matches(it)) },
      planSalt = entry.optString("planSalt", "").also { require(optionalHash.matches(it)) },
    )

    private fun peerJson(it: PairedPeer): JSONObject =
      JSONObject()
        .put("role", it.role.wire)
        .put("own", it.own)
        .put("peer", it.peer)
        .put("peerLabel", it.peerLabel)
        .put("chainId", it.chainId.toString())
        .put("cooldownSecs", it.cooldownSecs.toString())
        .put("expirationSecs", it.expirationSecs.toString())
        .put("createdAt", it.createdAt.toString())
        .put("account", it.account.toString())
        .put("peerPubkey", it.peerPubkey)
        .put("transcript", it.transcript)
        .apply { if (it.planSalt.isNotEmpty()) put("planSalt", it.planSalt) }

    private fun pinOf(entry: JSONObject) = VaultPin(
      chainId = number(entry.getString("chainId")),
      safe = addressOf(entry.getString("safe")),
      delay = addressOf(entry.getString("delay")),
      canceller = addressOf(entry.getString("canceller")),
      guardian = addressOf(entry.optString("guardian", VaultPin.NO_GUARDIAN)),
    )

    private fun pinJson(pin: VaultPin): JSONObject =
      JSONObject()
        .put("chainId", pin.chainId.toString())
        .put("safe", pin.safe)
        .put("delay", pin.delay)
        .put("canceller", pin.canceller)
        .put("guardian", pin.guardian)

    private fun encode(record: PairedRecord): JSONObject {
      val vaults = JSONArray()
      record.vaults.forEach { vaults.put(pinJson(it)) }
      val section = JSONObject().put("vaults", vaults)
      record.replacement?.let { section.put("replacement", pinJson(it)) }
      if (record.filterInserts.isNotEmpty()) section.put("filterInserts", record.filterInserts)
      if (record.provisional.isNotEmpty()) section.put("provisional", record.provisional)
      record.peer?.let { section.put("peer", peerJson(it)) }
      record.successor?.let { section.put("successor", peerJson(it)) }
      return section
    }

    // Amounts and ids travel as decimal strings so no value ever passes through a double.
    private fun number(text: String): ULong {
      require(digits.matches(text))
      return text.toULongOrNull() ?: throw IllegalArgumentException()
    }

    private fun addressOf(text: String): String {
      require(address.matches(text))
      return text
    }
  }
}
