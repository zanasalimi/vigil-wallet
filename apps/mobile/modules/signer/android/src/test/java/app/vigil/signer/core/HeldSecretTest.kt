package app.vigil.signer.core

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class HeldSecretTest {
  private fun held() = HeldSecret<ByteArray> { it.fill(0) }

  @Test
  fun `a secret taken by a commit is not wiped by the expiry that comes after`() {
    val cell = held()
    val key = byteArrayOf(1, 2, 3)
    cell.put(key)
    val taken = cell.take()
    cell.discard()
    assertArrayEquals(byteArrayOf(1, 2, 3), taken)
  }

  @Test
  fun `a secret the expiry took first is gone for the commit and was wiped`() {
    val cell = held()
    val key = byteArrayOf(1, 2, 3)
    cell.put(key)
    cell.discard()
    assertNull(cell.take())
    assertTrue(key.all { it == 0.toByte() })
  }

  @Test
  fun `putting a second secret wipes the first`() {
    val cell = held()
    val first = byteArrayOf(9)
    cell.put(first)
    cell.put(byteArrayOf(8))
    assertEquals(0, first[0].toInt())
  }
}
