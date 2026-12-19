package app.vigil.signer.logic

import org.junit.Assert.assertEquals
import org.junit.Test

class FlowRowsTest {
  @Test
  fun `chips that fit share a row and the rest wrap in order`() {
    assertEquals(listOf(listOf(0, 1), listOf(2)), FlowRows.rows(listOf(100, 100, 100), 250, 8))
  }

  @Test
  fun `the gap counts toward the width`() {
    assertEquals(listOf(listOf(0), listOf(1)), FlowRows.rows(listOf(100, 100), 205, 8))
    assertEquals(listOf(listOf(0, 1)), FlowRows.rows(listOf(100, 100), 208, 8))
  }

  @Test
  fun `a chip wider than the row still gets a row of its own`() {
    assertEquals(listOf(listOf(0), listOf(1, 2)), FlowRows.rows(listOf(400, 50, 50), 300, 8))
  }

  @Test
  fun `no chips give no rows`() {
    assertEquals(emptyList<List<Int>>(), FlowRows.rows(emptyList(), 300, 8))
  }
}
