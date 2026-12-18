package app.vigil.signer.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class AddressGroupsTest {
  private val address = "0x4C7d2E91b0A3f58C6d1E9a72B4c03F8e51aD92c7"

  @Test
  fun `the address splits into the prefix with four digits, then groups of four, in two rows of five`() {
    val rows = AddressGroups.rows(address)
    assertEquals(
      listOf(
        listOf("0x4C7d", "2E91", "b0A3", "f58C", "6d1E"),
        listOf("9a72", "B4c0", "3F8e", "51aD", "92c7"),
      ),
      rows.map { row -> row.map { it.text } },
    )
  }

  @Test
  fun `only the first and the last group are emphasised`() {
    val groups = AddressGroups.rows(address).flatten()
    assertTrue(groups.first().emphasised)
    assertTrue(groups.last().emphasised)
    assertEquals(2, groups.count { it.emphasised })
  }

  @Test
  fun `the groups put back together are the address`() {
    assertEquals(address, AddressGroups.rows(address).flatten().joinToString("") { it.text })
  }

  @Test
  fun `something that is not an address is left whole`() {
    assertEquals(listOf(listOf("hello")), AddressGroups.rows("hello").map { row -> row.map { it.text } })
  }
}
