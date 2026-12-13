package app.vigil.signer.core

/**
 * Holds what was minted for the attempt in progress, so every step of one signing attempt sees the same
 * value. A key is an attempt by identity: a later attempt with equal fields is still a different one and
 * mints again. Only the latest attempt is kept; the one it replaces is released.
 */
class AttemptCache<K : Any, V : Any>(private val release: (V) -> Unit) {
  private var current: Pair<K, V>? = null

  @Synchronized
  fun get(attempt: K, mint: () -> V): V {
    current?.let { (key, value) ->
      if (key === attempt) return value
      release(value)
    }
    return mint().also { current = attempt to it }
  }

  /** Releases what is held, as when the session that minted it ends. */
  @Synchronized
  fun clear() {
    current?.let { (_, value) -> release(value) }
    current = null
  }
}
