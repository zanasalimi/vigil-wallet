package app.vigil.signer.core

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * A vault the core may recognise when it decides what this slot is allowed to sign. [guardian] and [owner]
 * are the two accounts recorded when the vault was paired. The zero address stands for no guardian, which
 * the core matches against nothing, so such a pin refuses guardian requests instead of allowing them. A
 * guardian co-signs a release only for the owner it is paired with.
 */
data class VaultPin(
  val chainId: ULong,
  val safe: String,
  val delay: String,
  val canceller: String,
  val guardian: String,
  val owner: String,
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
) {
  companion object {
    /**
     * A guardian restored from its recovery words never exchanged keys with the main phone, so its pairing holds
     * these all-zero values. No signature can be checked against them, which keeps every request that needs the
     * main phone closed until the two phones pair again.
     */
    val RESTORED_PUBKEY = "02" + "00".repeat(32)
    val RESTORED_TRANSCRIPT = "00".repeat(32)
  }
}

/** An earlier guardian replacement for the same Safe step, with whether the old guardian co-signed it. */
data class StagedAttempt(val pin: VaultPin, val cosigned: Boolean)

/** Vault keys are normalised to lower case, but callers may hand one back in any case. */
private fun sameKey(a: String, b: String): Boolean = a.equals(b, ignoreCase = true)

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
  /** The [VaultPin.key]s of the pins whose vault has not been checked on the chain yet. */
  val provisional: List<String> = emptyList(),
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
  /**
   * Main phone: the old guardian's signature for the staged replacement has been accepted. Without it
   * the chain cannot show the replacement, so nothing that claims it did is believed.
   */
  val cosigned: Boolean = false,
  /** The Safe step [replacement] was staged for, decimal. Attempts for the same step share it. */
  val stagedNonce: String = "",
  /**
   * Earlier attempts for the same Safe step as [replacement]. Each carries its own salt, a reverted attempt
   * does not use the step up, and signatures of an earlier one stay valid, so any of them can be what the
   * chain ends up showing.
   */
  val superseded: List<StagedAttempt> = emptyList(),
) {
  fun isProvisional(key: String): Boolean = provisional.any { sameKey(it, key) }

  /** A pairing for the next guardian; a newer one takes the place of an older one that was never used. */
  fun withSuccessor(pairing: PairedPeer): PairedRecord = copy(successor = pairing)

  /**
   * A full list takes no new pin. Dropping an old one to make room would silently stop this phone
   * recognising a vault that may still hold funds, so the new one is refused instead.
   */
  fun withVault(pin: VaultPin): PairedRecord =
    when {
      vaults.any { sameKey(it.key, pin.key) } -> this
      vaults.size >= MAX_VAULTS -> throw PairFailure(PairFailureCode.VaultsFull)
      else -> copy(vaults = vaults + pin)
    }

  /**
   * A pin for a vault that has not been checked on the chain yet. The main phone keeps one: a new attempt
   * takes the place of the one before it, so abandoned setups cannot fill the list. A guardian keeps every
   * one it was given, because each came in a plan the paired main phone signed and the vault may be deployed
   * already; dropping it would leave a vault the guardian can no longer cancel for. Only when the list is
   * full does the oldest unchecked pin make room, so a few abandoned setups cannot lock the guardian out.
   * A pin that already passed is never replaced, and a list full of such pins refuses a new one.
   */
  fun withProvisional(pin: VaultPin): PairedRecord {
    if (vaults.any { sameKey(it.key, pin.key) }) return this
    if (peer?.role != PairedRole.Guardian) {
      val kept = vaults.filter { !isProvisional(it.key) }
      if (kept.size >= MAX_VAULTS) throw PairFailure(PairFailureCode.VaultsFull)
      return copy(vaults = kept + pin, provisional = listOf(pin.key))
    }
    var kept = vaults
    var marks = provisional
    while (kept.size >= MAX_VAULTS) {
      val oldest = marks.firstOrNull() ?: throw PairFailure(PairFailureCode.VaultsFull)
      kept = kept.filter { !sameKey(it.key, oldest) }
      marks = marks.drop(1)
    }
    return copy(vaults = kept + pin, provisional = marks + pin.key)
  }

  /** The vault passed the chain check, so its pin stays for good and its plan salt is spent. */
  fun promoted(key: String): PairedRecord {
    if (!isProvisional(key)) return this
    return copy(provisional = provisional.filter { !sameKey(it, key) }, peer = peer?.copy(planSalt = ""))
  }

  /**
   * Stages the pin a vault takes after a guardian replacement signed for Safe step [nonce]; only a vault that
   * passed the chain check qualifies. A new step starts afresh. Another attempt for the same step is kept
   * beside the earlier ones, up to [MAX_ATTEMPTS], and the one after that is refused.
   */
  fun withReplacement(pin: VaultPin, nonce: String): PairedRecord {
    val current = vaults.firstOrNull { sameKey(it.key, pin.key) && !isProvisional(it.key) }
      ?: throw PairFailure(PairFailureCode.PlanMismatch)
    if (!pin.delay.equals(current.delay, ignoreCase = true) || !pin.owner.equals(current.owner, ignoreCase = true)) {
      throw PairFailure(PairFailureCode.PlanMismatch)
    }
    val staged = pin.copy(safe = current.safe)
    val previous = replacement
    if (previous == null || !sameKey(previous.key, staged.key) || stagedNonce != nonce) {
      return copy(replacement = staged, cosigned = false, stagedNonce = nonce, superseded = emptyList())
    }
    // The same attempt staged again, as after a wrong PIN.
    if (sameKey(previous.canceller, staged.canceller)) return copy(cosigned = false)
    val earlier = (superseded.filter { !sameKey(it.pin.canceller, staged.canceller) } + StagedAttempt(previous, cosigned))
    if (earlier.size >= MAX_ATTEMPTS) throw PairFailure(PairFailureCode.AttemptsExhausted)
    return copy(replacement = staged, cosigned = false, superseded = earlier)
  }

  /** Every pin staged for the vault [key]: the latest attempt first, then the earlier ones for the same step. */
  fun stagedFor(key: String): List<VaultPin> {
    val latest = replacement?.takeIf { sameKey(it.key, key) } ?: return emptyList()
    return listOf(latest) + superseded.map { it.pin }
  }

  /** The attempt whose canceller the chain shows becomes the staged one, with the co-signature it had. */
  fun choosing(canceller: String): PairedRecord {
    val latest = replacement ?: return this
    if (sameKey(latest.canceller, canceller)) return this
    val other = superseded.firstOrNull { sameKey(it.pin.canceller, canceller) } ?: return this
    return copy(replacement = other.pin, cosigned = other.cosigned, superseded = emptyList())
  }

  /** The old guardian's signature for the transaction of [key] arrived; it counts only for the staged replacement's vault. */
  fun withCosigned(key: String): PairedRecord {
    val staged = replacement ?: return this
    return if (sameKey(staged.key, key)) copy(cosigned = true) else this
  }

  /**
   * The chain shows the staged pin's guardian and canceller on the vault, which the caller has checked
   * against the staged pin itself. Applied only when the old guardian co-signed and the pairing with the
   * new guardian is the one this phone holds beside the pairing in force; anything else changes nothing.
   */
  fun replaced(key: String): PairedRecord {
    val staged = replacement ?: return this
    if (!sameKey(staged.key, key) || !cosigned) return this
    // The pairing with the new guardian takes over with the pin; without one this phone could not
    // reach the guardian the vault now needs.
    val next = successor?.takeIf { it.peer.equals(staged.guardian, ignoreCase = true) } ?: return this
    return copy(
      vaults = vaults.map { if (sameKey(it.key, staged.key)) staged else it },
      replacement = null,
      peer = next.copy(planSalt = ""),
      successor = null,
      cosigned = false,
      stagedNonce = "",
      superseded = emptyList(),
    )
  }

  /**
   * On the guardian that was replaced: the chain shows the staged pin, which names the new guardian. The pin
   * is kept with that guardian, so this phone no longer guards the vault and the core refuses to sign for it,
   * while a claim that it was replaced cannot make this phone forget a vault it still guards.
   */
  fun handedOver(key: String): PairedRecord {
    val staged = replacement ?: return this
    if (!sameKey(staged.key, key)) return this
    return copy(
      vaults = vaults.map { if (sameKey(it.key, staged.key)) staged else it },
      replacement = null,
      stagedNonce = "",
      superseded = emptyList(),
    )
  }

  /** This phone stops recognising the vault; the chain is not touched. A staged replacement of it goes too. */
  fun forgotten(key: String): PairedRecord =
    copy(
      vaults = vaults.filter { !sameKey(it.key, key) },
      provisional = provisional.filter { !sameKey(it, key) },
      replacement = replacement?.takeIf { !sameKey(it.key, key) },
      cosigned = cosigned && replacement?.key?.let { sameKey(it, key) } != true,
      stagedNonce = if (replacement?.key?.let { sameKey(it, key) } == true) "" else stagedNonce,
      superseded = if (replacement?.key?.let { sameKey(it, key) } == true) emptyList() else superseded,
    )

  /** The setup failed or was abandoned on the main phone: the unchecked pin and the plan salt go, a checked pin never does. */
  fun abandoned(): PairedRecord {
    if (peer?.role == PairedRole.Guardian) return this
    return copy(
      vaults = vaults.filter { !isProvisional(it.key) },
      provisional = emptyList(),
      peer = peer?.copy(planSalt = ""),
    )
  }

  companion object {
    val empty = PairedRecord(null, emptyList())

    private const val KEY = "native"
    /**
     * One pairing serves a few vaults, and the app rescans exactly this many addresses when it restores a
     * phone, so a longer list would be a list the restore cannot find again.
     */
    const val MAX_VAULTS = 4

    /** Guardian replacements kept for one Safe step: the latest and the ones before it. */
    const val MAX_ATTEMPTS = 8

    /** 256 hashes of 32 bytes in base64 is 10 924 characters; a little room, no more. */
    const val MAX_INSERTS_CHARS = 11_000
    private val base64 = Regex("^[A-Za-z0-9+/]*={0,2}$")
    private val address = Regex("^0x[0-9a-fA-F]{40}$")
    private val digits = Regex("^[0-9]{1,20}$")
    private val publicKey = Regex("^0[23][0-9a-f]{64}$")
    private val decimal = Regex("^(?:0|[1-9][0-9]*)$")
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

    /** The base64 inserts to take out of the filter, from the sealed section only: the app's own fields never choose them. */
    fun previousInserts(document: ByteArray?): String {
      val root = parse(document) ?: return ""
      return root.optJSONObject(KEY)?.optString("filterInserts", "").orEmpty()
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
      val list = array(section, "vaults") ?: JSONArray()
      require(list.length() <= MAX_VAULTS)
      val vaults = (0 until list.length()).map { index -> pinOf(entryAt(list, index)) }
      val peer = child(section, "peer")?.let(::peerOf)
      val successor = child(section, "successor")?.let(::peerOf)
      val inserts = optionalText(section, "filterInserts") ?: ""
      require(inserts.length <= MAX_INSERTS_CHARS && base64.matches(inserts))
      val unchecked = array(section, "provisional")
      val provisional = (0 until (unchecked?.length() ?: 0)).map { index ->
        (unchecked?.opt(index) as? String).also { require(it != null) }.orEmpty()
      }
      require(provisional.toSet().size == provisional.size && provisional.all { key -> vaults.any { it.key == key } })
      val replacement = child(section, "replacement")?.let(::pinOf)
      require(replacement == null || vaults.any { it.key == replacement.key })
      val cosigned = section.opt("cosigned")?.let { it as? Boolean ?: throw IllegalArgumentException() } ?: false
      require(!cosigned || replacement != null)
      val stagedNonce = optionalText(section, "stagedNonce") ?: ""
      require(stagedNonce.isEmpty() || decimal.matches(stagedNonce))
      val earlier = array(section, "superseded")
      val superseded = (0 until (earlier?.length() ?: 0)).map { index ->
        val entry = entryAt(earlier ?: throw IllegalArgumentException(), index)
        StagedAttempt(pinOf(entry), entry.opt("cosigned")?.let { it as? Boolean ?: throw IllegalArgumentException() } ?: false)
      }
      require(superseded.size < MAX_ATTEMPTS)
      require(superseded.isEmpty() || (replacement != null && superseded.all { it.pin.key == replacement.key && it.pin.canceller != replacement.canceller }))
      return PairedRecord(peer, vaults, inserts, provisional, replacement, successor, cosigned, stagedNonce, superseded)
    }

    private fun peerOf(entry: JSONObject) = PairedPeer(
      role = PairedRole.entries.firstOrNull { it.wire == text(entry, "role") } ?: throw IllegalArgumentException(),
      own = addressOf(text(entry, "own")),
      peer = addressOf(text(entry, "peer")),
      peerLabel = text(entry, "peerLabel"),
      chainId = number(text(entry, "chainId")),
      cooldownSecs = seconds(text(entry, "cooldownSecs")),
      expirationSecs = seconds(text(entry, "expirationSecs")),
      createdAt = number(text(entry, "createdAt")),
      account = number(text(entry, "account")).also { require(it <= MAX_ACCOUNT.toULong()) }.toUInt(),
      peerPubkey = text(entry, "peerPubkey").also { require(publicKey.matches(it)) },
      transcript = text(entry, "transcript").also { require(hash.matches(it)) },
      planSalt = (optionalText(entry, "planSalt") ?: "").also { require(optionalHash.matches(it)) },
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
      chainId = number(text(entry, "chainId")),
      safe = addressOf(text(entry, "safe")),
      delay = addressOf(text(entry, "delay")),
      canceller = addressOf(text(entry, "canceller")),
      guardian = addressOf(text(entry, "guardian")),
      owner = addressOf(text(entry, "owner")),
    )

    private fun pinJson(pin: VaultPin): JSONObject =
      JSONObject()
        .put("chainId", pin.chainId.toString())
        .put("safe", pin.safe)
        .put("delay", pin.delay)
        .put("canceller", pin.canceller)
        .put("guardian", pin.guardian)
        .put("owner", pin.owner)

    private fun encode(record: PairedRecord): JSONObject {
      val vaults = JSONArray()
      record.vaults.forEach { vaults.put(pinJson(it)) }
      val section = JSONObject().put("vaults", vaults)
      record.replacement?.let { section.put("replacement", pinJson(it)) }
      if (record.cosigned) section.put("cosigned", true)
      if (record.stagedNonce.isNotEmpty()) section.put("stagedNonce", record.stagedNonce)
      if (record.superseded.isNotEmpty()) {
        val earlier = JSONArray()
        record.superseded.forEach { earlier.put(pinJson(it.pin).apply { if (it.cosigned) put("cosigned", true) }) }
        section.put("superseded", earlier)
      }
      if (record.filterInserts.isNotEmpty()) section.put("filterInserts", record.filterInserts)
      if (record.provisional.isNotEmpty()) section.put("provisional", JSONArray(record.provisional))
      record.peer?.let { section.put("peer", peerJson(it)) }
      record.successor?.let { section.put("successor", peerJson(it)) }
      return section
    }

    // The readers below take a value only in the type it is written in. The platform's own accessors
    // coerce (a number becomes text, a wrong type becomes absent), and both phones must agree on what is valid.
    private fun text(entry: JSONObject, name: String): String =
      entry.opt(name) as? String ?: throw IllegalArgumentException()

    private fun optionalText(entry: JSONObject, name: String): String? =
      if (entry.has(name)) text(entry, name) else null

    private fun child(entry: JSONObject, name: String): JSONObject? =
      if (entry.has(name)) entry.opt(name) as? JSONObject ?: throw IllegalArgumentException() else null

    private fun array(entry: JSONObject, name: String): JSONArray? =
      if (entry.has(name)) entry.opt(name) as? JSONArray ?: throw IllegalArgumentException() else null

    private fun entryAt(list: JSONArray, index: Int): JSONObject =
      list.opt(index) as? JSONObject ?: throw IllegalArgumentException()

    private fun seconds(text: String): UInt =
      number(text).takeIf { it <= UInt.MAX_VALUE.toULong() }?.toUInt() ?: throw IllegalArgumentException()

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
