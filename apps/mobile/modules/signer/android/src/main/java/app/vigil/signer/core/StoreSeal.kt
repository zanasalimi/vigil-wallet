package app.vigil.signer.core

import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * Writes the app's persona document. It takes the same lock as every wallet-list write, because it reads the stored
 * document, merges and writes it back: run beside a removal or an import, it would write a list the removal had
 * already replaced.
 */
object StoreSeal {
  /** [readStored] gives the stored plain document, which is wiped here; [write] takes the merged one and keeps nothing. */
  suspend fun seal(flow: Mutex, readStored: () -> ByteArray, incoming: ByteArray, write: (ByteArray) -> Unit) {
    flow.withLock {
      val stored = readStored()
      try {
        val document = BookSection.carryOver(stored, incoming)
        try {
          write(document)
        } finally {
          document.fill(0)
        }
      } finally {
        stored.fill(0)
      }
    }
  }
}
