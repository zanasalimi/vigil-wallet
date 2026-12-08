package app.vigil.signer.flow

import app.vigil.signer.core.FeedPage
import app.vigil.signer.core.FilterEntry
import app.vigil.signer.core.FilterSession
import app.vigil.signer.core.KeyFailure
import app.vigil.signer.core.WakeCore
import app.vigil.signer.hardware.Vault
import app.vigil.signer.logic.Encoding

/**
 * The install's alert state: the public flag cache and the union filter. Both are the same
 * whichever persona is open, so each call here reads and writes the same files in the same
 * way for either one, and the cache and the push handler work with no PIN entered.
 */
class InstallAlerts(private val vault: Vault, private val core: WakeCore) {
  /** The cache as the app serialised it; null on an install that has none yet. */
  fun loadFlags(): String? = vault.installFlags()?.toString(Charsets.UTF_8)

  fun saveFlags(text: String) = vault.writeInstallFlags(text.toByteArray(Charsets.UTF_8))

  /**
   * Whether anything in a fetched feed deserves the fixed notification. The core verifies
   * each page again against the pinned key; a page that does not verify counts as nothing,
   * never as safe or as an alert.
   */
  fun wakeMatches(pages: List<FeedPage>): Boolean {
    val salt = vault.installSalt()
    val filter = vault.filter()
    return pages.any { page ->
      try {
        core.wakeMatches(page, salt, filter)
      } catch (_: KeyFailure) {
        false
      }
    }
  }

  /**
   * Swaps the open persona's inserts in the union filter for [own] and stores the result.
   * Returns the persona's inserts, which it keeps in its own sealed store for the next call.
   */
  fun updateFilter(session: FilterSession, previousInserts: ByteArray, own: List<FilterEntry>): ByteArray {
    val updated = session.updateFilter(vault.installSalt(), vault.filter(), previousInserts, own)
    vault.writeFilter(updated.filter)
    return updated.inserts
  }

  companion object {
    private const val REQUEST_HASH_BYTES = 32

    /**
     * Pages as JavaScript hands them over: the envelope in base64, the request hash in hex.
     * One that does not decode, or whose hash has the wrong length, is left out, which reads
     * as a page that did not verify.
     */
    fun pagesFrom(raw: List<Map<String, Any?>>): List<FeedPage> =
      raw.mapNotNull { entry ->
        val envelope = (entry["envelope"] as? String)?.let(Encoding::base64)
        val requestHash = (entry["requestHash"] as? String)?.let(Encoding::hex)
        if (envelope == null || requestHash == null || requestHash.size != REQUEST_HASH_BYTES) null
        else FeedPage(envelope, requestHash)
      }
  }
}
