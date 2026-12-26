package app.vigil.signer.core

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class StoreSealTest {
  private fun document(book: String) = """{"app":"x","native":"$book"}""".toByteArray()

  @Test
  fun `a persona flush that arrives during a wallet removal waits and then keeps the removal`() = runBlocking {
    val flow = Mutex()
    // What the stored document holds; the removal rewrites it after the password window closes.
    var stored = document("book-with-import")
    val prompt = CompletableDeferred<Unit>()
    val removalHolds = CompletableDeferred<Unit>()
    val removal = launch(Dispatchers.Default) {
      flow.withLock {
        removalHolds.complete(Unit)
        prompt.await()
        stored = document("book-without-import")
      }
    }
    removalHolds.await()
    var read: String? = null
    val flush = async(Dispatchers.Default) {
      StoreSeal.seal(flow, { stored }, """{"app":"y"}""".toByteArray()) { merged ->
        read = String(merged)
        stored = merged
      }
    }
    // The flush must not have read anything while the removal still holds the lock.
    Thread.sleep(100)
    assertFalse(flush.isCompleted)
    assertEquals(null, read)
    prompt.complete(Unit)
    removal.join()
    flush.await()
    assertTrue(read!!.contains("book-without-import"))
    assertFalse(String(stored).contains("book-with-import"))
  }

  @Test
  fun `the stored copy is wiped after the flush`() = runBlocking {
    val flow = Mutex()
    val stored = document("b")
    StoreSeal.seal(flow, { stored }, """{"app":"y"}""".toByteArray()) { }
    assertTrue(stored.all { it == 0.toByte() })
  }
}
