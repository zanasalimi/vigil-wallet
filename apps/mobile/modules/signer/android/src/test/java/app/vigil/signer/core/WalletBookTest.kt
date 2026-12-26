package app.vigil.signer.core

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

private fun list(tag: Int) = ByteArray(BookSection.WALLET_LIST_BYTES) { tag.toByte() }

private fun derived(id: UInt, index: UInt, name: String = "Wallet $id") =
  WalletEntryData(id, WalletKindData.Derived(index), name, "0x%040x".format(id.toLong()), canSign = true)

private val MAIN = derived(0u, 0u, "Main")

/** The core's list as a fake sees it: the tag byte names a set of entries. */
private class FakeCore(var entries: Map<Int, List<WalletEntryData>>) : WalletCore {
  override fun maxWallets() = 8

  override fun view(list: ByteArray): WalletListViewData {
    val found = entries[list[0].toInt()] ?: throw WalletFailure(WalletFailureCode.Unreadable)
    return WalletListViewData(found, 0u, 1u, full = false, keysExhausted = false, discoveryPending = false, backupStale = false)
  }

  override fun nameCheck(list: ByteArray, name: String, renaming: UInt?): String = name.trim()

  override fun rename(list: ByteArray, id: UInt, name: String): ByteArray = list(9)

  override fun markBackedUp(list: ByteArray): ByteArray = list(8)

  override fun padAddress(position: Int): String = "pad$position"
}

private class FakeStorage(var stored: BookSection.StoredWallets, var bookFails: Boolean = false) : WalletStorage {
  class Write(val list: ByteArray, val book: ByteArray?, val slotBlob: ByteArray?)

  val writes = mutableListOf<Write>()

  override fun read() = stored

  override fun book(): ByteArray = if (bookFails) throw WalletFailure(WalletFailureCode.Unreadable) else byteArrayOf(7)

  override fun write(list: ByteArray, book: ByteArray?, slotBlob: ByteArray?) {
    writes += Write(list, book, slotBlob)
  }
}

private class FakeSession : WalletSession {
  var reconciled: (ByteArray) -> WalletReconciledData = { WalletReconciledData(it, emptyList(), 0) }
  var created = WalletReconciledData(list(1), emptyList(), 0)
  var fallbackList: ByteArray = list(1)
  var refuse: WalletFailureCode? = null
  val calls = mutableListOf<String>()

  private fun guard(name: String) {
    calls += name
    refuse?.let { throw WalletFailure(it) }
  }

  override fun walletListCreate(book: ByteArray, restored: ByteArray?): WalletReconciledData {
    calls += "create"
    return created
  }

  override fun walletListFallback(): ByteArray {
    calls += "fallback"
    return fallbackList
  }

  override fun walletListReconcile(list: ByteArray, book: ByteArray) = reconciled(list)

  override fun walletListAddOwner(list: ByteArray, index: UInt): WalletChangeSetData = WalletChangeSetData(list(4), emptyList())

  override fun ownerAccountAddresses(): List<String> = List(64) { "owner$it" }

  var firstIndex = 0u

  override fun firstWalletIndex(): UInt = firstIndex

  override fun walletAddresses(list: ByteArray): List<String> = List(8) { "addr${list[0]}-$it" }

  override fun walletAddDerived(list: ByteArray, name: String): WalletChangeData {
    guard("addDerived")
    return WalletChangeData(list(2), derived(1u, 1u, name))
  }

  override fun walletAddWatch(list: ByteArray, address: String, name: String): WalletChangeData {
    guard("addWatch")
    return WalletChangeData(list(2), WalletEntryData(1u, WalletKindData.Watch, name, address, canSign = false))
  }

  override fun walletImportPreview(list: ByteArray, privateKey: ByteArray): String = "0xpreview"

  override fun walletImport(list: ByteArray, privateKey: ByteArray, name: String): WalletImportedData {
    guard("import")
    return WalletImportedData(list(3), WalletEntryData(2u, WalletKindData.Imported(0u), name, "0ximp", canSign = true), byteArrayOf(5, 5))
  }

  override fun walletRemove(list: ByteArray, book: ByteArray, id: UInt, password: ByteArray?, hardware: HardwareDevice): WalletRemovedData {
    guard("remove")
    return WalletRemovedData(WalletReconciledData(list(6), emptyList(), 1), byteArrayOf(9))
  }

  override fun walletDiscoveryAddresses(list: ByteArray): List<String> = List(16) { "disc$it" }

  override fun walletDiscover(list: ByteArray, book: ByteArray, activity: List<Boolean>) = WalletChangeSetData(list(5), listOf(derived(3u, 3u)))
}

class WalletBookTest {
  private val core = FakeCore(mapOf(1 to listOf(MAIN), 2 to listOf(MAIN, derived(1u, 1u)), 3 to listOf(MAIN), 4 to listOf(MAIN), 5 to listOf(MAIN), 6 to listOf(MAIN), 8 to listOf(MAIN), 9 to listOf(MAIN)))
  private val session = FakeSession()
  private val storage = FakeStorage(BookSection.StoredWallets.Absent)
  private val events = mutableListOf<List<DroppedWallet>>()
  private var owned = emptySet<UInt>()
  private val book = WalletBook(core, session, storage, { owned }, { events += it })

  private fun opened(stored: BookSection.StoredWallets = BookSection.StoredWallets.List(list(1))) = book.also {
    storage.stored = stored
    it.open()
  }

  private fun ok() = (book.result() as WalletsResult.Ok).overview

  @Test
  fun `an absent list is made and stored once`() {
    opened(BookSection.StoredWallets.Absent)
    assertEquals(1, storage.writes.size)
    assertArrayEquals(list(1), storage.writes[0].list)
    assertEquals(listOf("Main"), ok().wallets.map { it.entry.name })
  }

  @Test
  fun `a list the keys agree with is not written again`() {
    opened()
    assertTrue(storage.writes.isEmpty())
    assertTrue(events.isEmpty())
    assertEquals("addr1-0", book.addressesForRefresh()[0])
    assertEquals(8, book.addressesForRefresh().size)
  }

  @Test
  fun `a reconciled list is stored and a wallet that became the guardian key is reported`() {
    session.reconciled = { WalletReconciledData(list(2), listOf(ReconciledData.BecameGuardian(0u, "Main")), 2) }
    opened()
    assertEquals(1, storage.writes.size)
    assertArrayEquals(list(2), storage.writes[0].list)
    assertEquals(listOf(listOf(DroppedWallet(0u, "Main"))), events)
    assertEquals(2, ok().unlisted)
    assertEquals(2, ok().wallets.size)
  }

  @Test
  fun `a list that cannot be read is never written and signing goes through a list in memory`() {
    opened(BookSection.StoredWallets.Unreadable)
    assertTrue(storage.writes.isEmpty())
    val result = book.result() as WalletsResult.Unreadable
    assertEquals("Main", result.first.entry.name)
    assertArrayEquals(list(1), book.signingList())
    assertEquals(WalletFailureCode.Unreadable, assertThrows(WalletFailure::class.java) { book.add("Savings") }.code)
    assertEquals(WalletFailureCode.Unreadable, assertThrows(WalletFailure::class.java) { book.rename(0u, "x") }.code)
    assertEquals(List(8) { "pad$it" }, book.addressesForRefresh())
    assertTrue(storage.writes.isEmpty())
  }

  @Test
  fun `an unreadable stored list is replaced by the core fallback, never by a list made from a book`() {
    opened(BookSection.StoredWallets.Unreadable)
    assertTrue("fallback" in session.calls)
    assertFalse("create" in session.calls)
  }

  @Test
  fun `a backup is not made from the fallback list`() {
    opened(BookSection.StoredWallets.Unreadable)
    assertEquals(WalletFailureCode.Unreadable, assertThrows(WalletFailure::class.java) { book.backupList() }.code)
  }

  @Test
  fun `a backup is made from the stored list when it can be read`() {
    opened()
    assertTrue(book.backupList().isNotEmpty())
  }

  @Test
  fun `the signing wallet of an unreadable list is the first one the core allows`() {
    session.fallbackList = list(2)
    session.firstIndex = 1u
    opened(BookSection.StoredWallets.Unreadable)
    val result = book.result() as WalletsResult.Unreadable
    assertEquals(1u, (result.first.entry.kind as WalletKindData.Derived).index)
  }

  @Test
  fun `bytes that decode to nothing are treated as an unreadable list`() {
    opened(BookSection.StoredWallets.List(list(77)))
    assertTrue(book.result() is WalletsResult.Unreadable)
    assertTrue(storage.writes.isEmpty())
  }

  @Test
  fun `a book that cannot be read leaves the list alone`() {
    storage.bookFails = true
    opened()
    assertTrue(book.result() is WalletsResult.Unreadable)
    assertTrue(storage.writes.isEmpty())
  }

  @Test
  fun `nothing is available before the session opens and after it closes`() {
    assertTrue(book.result() is WalletsResult.Locked)
    assertEquals(WalletFailureCode.Locked, assertThrows(WalletFailure::class.java) { book.signingList() }.code)
    opened()
    book.close()
    assertTrue(book.result() is WalletsResult.Locked)
    assertEquals(WalletFailureCode.Locked, assertThrows(WalletFailure::class.java) { book.addressesForRefresh() }.code)
  }

  @Test
  fun `adding a wallet stores the list the core returned in one write`() {
    opened()
    val added = book.add("Savings")
    assertEquals("Savings", added.entry.name)
    assertEquals(1, storage.writes.size)
    assertArrayEquals(list(2), storage.writes[0].list)
    assertEquals(1, events.size)
    assertEquals(2, ok().wallets.size)
  }

  @Test
  fun `a refused add stores nothing and says nothing`() {
    opened()
    session.refuse = WalletFailureCode.Full
    assertEquals(WalletFailureCode.Full, assertThrows(WalletFailure::class.java) { book.add("Savings") }.code)
    assertTrue(storage.writes.isEmpty())
    assertTrue(events.isEmpty())
  }

  @Test
  fun `a watched address is stored as an entry that cannot sign`() {
    opened()
    assertEquals(false, book.addWatch("0xabc", "Friend").entry.canSign)
    assertEquals(1, storage.writes.size)
  }

  @Test
  fun `an imported key goes into the same write as its list`() {
    opened()
    val imported = book.import(ByteArray(32) { 1 }, "Old")
    assertEquals("Old", imported.entry.name)
    assertEquals(1, storage.writes.size)
    assertArrayEquals(list(3), storage.writes[0].list)
    assertArrayEquals(byteArrayOf(5, 5), storage.writes[0].slotBlob)
  }

  @Test
  fun `a refused import stores nothing`() {
    opened()
    session.refuse = WalletFailureCode.KeyHeld
    assertThrows(WalletFailure::class.java) { book.import(ByteArray(32), "Old") }
    assertTrue(storage.writes.isEmpty())
  }

  @Test
  fun `removing stores the reconciled list with the deleted key's slot and reports the unlisted count`() {
    opened()
    book.remove(1u, null, NoDevice)
    assertEquals(1, storage.writes.size)
    assertArrayEquals(list(6), storage.writes[0].list)
    assertArrayEquals(byteArrayOf(9), storage.writes[0].slotBlob)
    assertEquals(1, ok().unlisted)
  }

  @Test
  fun `a rename stores the renamed list`() {
    opened()
    book.rename(0u, "Everyday")
    assertArrayEquals(list(9), storage.writes.single().list)
  }

  @Test
  fun `discovery lists addresses only while pending and stores what it finds`() {
    opened()
    assertNull(book.discoveryAddresses())
    assertEquals(listOf(3u), book.discover(List(16) { "disc$it" }, List(16) { it == 3 }).map { it.entry.id })
    assertArrayEquals(list(5), storage.writes.single().list)
  }

  @Test
  fun `answers read for another persona's addresses are refused and nothing is stored`() {
    opened()
    val failure = assertThrows(WalletFailure::class.java) { book.discover(List(16) { "other$it" }, List(16) { true }) }
    assertEquals(WalletFailureCode.Locked, failure.code)
    assertTrue(storage.writes.isEmpty())
  }

  @Test
  fun `a recovered owner is stored with the book in one write`() {
    opened()
    book.addOwner(5u, byteArrayOf(1, 2, 3))
    assertArrayEquals(list(4), storage.writes.single().list)
    assertArrayEquals(byteArrayOf(1, 2, 3), storage.writes.single().book)
  }

  @Test
  fun `a backup marks the list backed up`() {
    opened()
    book.markBackedUp()
    assertArrayEquals(list(8), storage.writes.single().list)
  }

  @Test
  fun `a wallet that keys an owner pairing is marked`() {
    owned = setOf(0u)
    opened()
    assertEquals(listOf(true), ok().wallets.map { it.ownsVault })
    assertEquals(0u, book.walletOfAccount(0u))
    assertNull(book.walletOfAccount(4u))
  }

  @Test
  fun `names are checked against the stored list`() {
    opened()
    assertEquals("Hi", book.checkName(" Hi ", null))
  }
}

private object NoDevice : HardwareDevice {
  override fun derive(slot: SlotLetter, input: ByteArray): ByteArray = error("unused")
}
