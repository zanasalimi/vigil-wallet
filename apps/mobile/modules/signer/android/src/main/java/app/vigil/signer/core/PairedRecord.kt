package app.vigil.signer.core

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** A vault the core may recognise when it decides what this slot is allowed to sign. */
data class VaultPin(val chainId: ULong, val safe: String, val delay: String, val canceller: String) {
  val key: String get() = "$chainId:${safe.lowercase()}"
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
)

/**
 * The part of a persona's sealed document that only native code writes: who this phone is paired
 * with and which vaults it recognises. The signing context is filled from here, never from
 * anything JavaScript sends, so a compromised app cannot add a vault the core would then trust.
 * Anything unreadable reads as nothing paired, which makes the core refuse more, not less.
 */
data class PairedRecord(val peer: PairedPeer?, val vaults: List<VaultPin>) {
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

  companion object {
    val empty = PairedRecord(null, emptyList())

    private const val KEY = "native"
    const val MAX_VAULTS = 8
    private val address = Regex("^0x[0-9a-fA-F]{40}$")
    private val digits = Regex("^[0-9]{1,20}$")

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
      val vaults = (0 until list.length()).map { index ->
        val entry = list.getJSONObject(index)
        VaultPin(
          chainId = number(entry.getString("chainId")),
          safe = addressOf(entry.getString("safe")),
          delay = addressOf(entry.getString("delay")),
          canceller = addressOf(entry.getString("canceller")),
        )
      }
      val peer = section.optJSONObject("peer")?.let { entry ->
        PairedPeer(
          role = PairedRole.entries.first { it.wire == entry.getString("role") },
          own = addressOf(entry.getString("own")),
          peer = addressOf(entry.getString("peer")),
          peerLabel = entry.getString("peerLabel"),
          chainId = number(entry.getString("chainId")),
          cooldownSecs = number(entry.getString("cooldownSecs")).toUInt(),
          expirationSecs = number(entry.getString("expirationSecs")).toUInt(),
          createdAt = number(entry.getString("createdAt")),
        )
      }
      return PairedRecord(peer, vaults)
    }

    private fun encode(record: PairedRecord): JSONObject {
      val vaults = JSONArray()
      record.vaults.forEach {
        vaults.put(
          JSONObject()
            .put("chainId", it.chainId.toString())
            .put("safe", it.safe)
            .put("delay", it.delay)
            .put("canceller", it.canceller),
        )
      }
      val section = JSONObject().put("vaults", vaults)
      record.peer?.let {
        section.put(
          "peer",
          JSONObject()
            .put("role", it.role.wire)
            .put("own", it.own)
            .put("peer", it.peer)
            .put("peerLabel", it.peerLabel)
            .put("chainId", it.chainId.toString())
            .put("cooldownSecs", it.cooldownSecs.toString())
            .put("expirationSecs", it.expirationSecs.toString())
            .put("createdAt", it.createdAt.toString()),
        )
      }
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
