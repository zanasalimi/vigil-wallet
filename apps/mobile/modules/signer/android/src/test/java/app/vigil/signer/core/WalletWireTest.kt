package app.vigil.signer.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WalletWireTest {
  private val imported = WalletRow(WalletEntryData(4_000_000_000u, WalletKindData.Imported(3u), "Old", "0xabc", canSign = true), ownsVault = false)
  private val derived = WalletRow(WalletEntryData(0u, WalletKindData.Derived(7u), "Main", "0xdef", canSign = true), ownsVault = true)

  @Test
  fun `a wallet carries only what the app may see`() {
    val wire = WalletWire.wallet(imported)
    assertEquals(setOf("id", "kind", "name", "address", "canSign", "ownsVault", "accountIndex"), wire.keys)
    assertEquals("imported", wire["kind"])
    assertEquals(4_000_000_000L, wire["id"])
    assertFalse(wire.values.any { it is ByteArray })
  }

  @Test
  fun `the key slot never reaches the app and the account index only for a phrase wallet`() {
    assertFalse(WalletWire.wallet(imported).containsKey("slot"))
    assertEquals(true, WalletWire.wallet(derived)["ownsVault"])
    assertEquals(7, WalletWire.wallet(derived)["accountIndex"])
    assertNull(WalletWire.wallet(imported)["accountIndex"])
  }

  @Test
  fun `the three outcomes of the wallets call keep their shape`() {
    val overview = WalletsOverview(listOf(derived), 8, keysExhausted = false, discoveryPending = true, backupStale = false, unlisted = 2)
    val ok = WalletWire.result(WalletsResult.Ok(overview))
    assertEquals("ok", ok["status"])
    assertEquals(8, ok["limit"])
    assertEquals(2, ok["unlisted"])
    assertEquals(1, (ok["wallets"] as List<*>).size)
    val unreadable = WalletWire.result(WalletsResult.Unreadable(derived))
    assertEquals("unreadable", unreadable["status"])
    assertEquals("Main", (unreadable["first"] as Map<*, *>)["name"])
    assertEquals(mapOf("status" to "locked"), WalletWire.result(WalletsResult.Locked))
  }

  @Test
  fun `a change event names the wallets that left`() {
    val event = WalletWire.dropped(listOf(DroppedWallet(0u, "Main")))
    assertEquals(listOf(mapOf("id" to 0L, "name" to "Main")), event["dropped"])
  }

  @Test
  fun `every refusal has a status the app can show or a plain failure`() {
    assertEquals("name_taken", WalletWire.status(WalletFailureCode.NameTaken))
    assertEquals("own_address", WalletWire.status(WalletFailureCode.OwnAddress))
    assertEquals("not_pending", WalletWire.status(WalletFailureCode.DiscoveryDone))
    assertEquals("failed", WalletFailureCode.entries.map(WalletWire::status).first { it !in known })
    assertTrue(WalletFailureCode.entries.all { WalletWire.status(it).isNotEmpty() })
  }

  private val known = setOf(
    "full", "keys_exhausted", "name_empty", "name_too_long", "name_address_like", "name_taken", "address_taken", "own_address",
    "unreadable", "unknown", "not_pending", "locked",
  )

  @Test
  fun `a removal with an id that is no wallet id answers unknown instead of throwing`() {
    assertEquals("unknown", WalletWire.removalStatus { throw InvalidSignInput("wallet id") })
  }

  @Test
  fun `a removal refused by the wallet list answers with that status`() {
    assertEquals("locked", WalletWire.removalStatus { throw WalletFailure(WalletFailureCode.Locked) })
    assertEquals("removed", WalletWire.removalStatus { "removed" })
  }
}
