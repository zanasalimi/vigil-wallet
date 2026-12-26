package app.vigil.signer.core

import java.util.concurrent.atomic.AtomicReference

/**
 * Holds one secret between two steps. Whoever takes it owns it and wipes it: an expiry timer on one thread and a
 * commit on another can never both use it, because taking is a single atomic step.
 */
class HeldSecret<T : Any>(private val wipe: (T) -> Unit) {
  private val cell = AtomicReference<T?>(null)

  /** Keeps [secret], wiping any earlier one. */
  fun put(secret: T) {
    cell.getAndSet(secret)?.let(wipe)
  }

  fun peek(): T? = cell.get()

  /** Hands the secret to the caller, who now has to wipe it. */
  fun take(): T? = cell.getAndSet(null)

  fun discard() {
    take()?.let(wipe)
  }
}
