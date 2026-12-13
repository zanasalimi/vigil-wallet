package app.vigil.signer.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertSame
import org.junit.Test

private class Attempt(val label: String)

private class Minted(val salt: Int)

class AttemptCacheTest {
  private var draws = 0
  private val released = mutableListOf<Minted>()
  private val cache = AttemptCache<Attempt, Minted>(release = { released += it })

  private fun get(attempt: Attempt): Minted = cache.get(attempt) { Minted(++draws) }

  @Test
  fun `one attempt sees the same mint for prepare, sign, re-check and pin`() {
    val attempt = Attempt("replace")
    val prepared = get(attempt)
    val signed = get(attempt)
    val rechecked = get(attempt)
    val pinned = get(attempt)

    assertSame(prepared, signed)
    assertSame(prepared, rechecked)
    assertSame(prepared, pinned)
    assertEquals(1, draws)
  }

  @Test
  fun `a new attempt with identical fields gets a fresh mint`() {
    val first = get(Attempt("replace"))
    val second = get(Attempt("replace"))

    assertNotSame(first, second)
    assertEquals(2, draws)
  }

  @Test
  fun `clearing releases what is held and the next call mints again`() {
    val first = get(Attempt("one"))
    cache.clear()
    cache.clear()

    assertEquals(listOf(first), released)
    get(Attempt("one"))
    assertEquals(2, draws)
  }

  @Test
  fun `the mint of a finished attempt is released when the next one starts`() {
    val first = get(Attempt("one"))
    get(Attempt("two"))

    assertEquals(listOf(first), released)
  }
}
