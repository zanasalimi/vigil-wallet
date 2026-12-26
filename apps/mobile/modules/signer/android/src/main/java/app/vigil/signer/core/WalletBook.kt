package app.vigil.signer.core

/** Where the open persona's wallet list lives. Each write is one sealed write of the whole document. */
interface WalletStorage {
  fun read(): BookSection.StoredWallets

  /** The pairing book, or an empty one where there is none; throws [WalletFailure] with `Unreadable` for a book that cannot be read. */
  fun book(): ByteArray

  /**
   * Stores [list], with [book] when the book changed too and [slotBlob] when an imported key changed, all in one
   * write so a crash cannot leave a list that names a key which is not there.
   */
  fun write(list: ByteArray, book: ByteArray? = null, slotBlob: ByteArray? = null)
}

/** A wallet as the app sees it. */
data class WalletRow(val entry: WalletEntryData, val ownsVault: Boolean)

class WalletsOverview(
  val wallets: List<WalletRow>,
  val limit: Int,
  val keysExhausted: Boolean,
  val discoveryPending: Boolean,
  val backupStale: Boolean,
  /** Import slots that hold a key and have no entry, as of the last reconcile. */
  val unlisted: Int,
)

sealed interface WalletsResult {
  class Ok(val overview: WalletsOverview) : WalletsResult

  /** The stored list cannot be read; only the first derived wallet signs, from a list kept in memory. */
  class Unreadable(val first: WalletRow) : WalletsResult

  data object Locked : WalletsResult
}

/** A wallet that left the list because its account became the guardian key. */
data class DroppedWallet(val id: UInt, val name: String)

/**
 * The wallet list of the open persona, held in memory while the session is open. Every rule is the core's: this class
 * reads the stored list, hands it to one core transition and stores exactly the bytes that come back. A list that
 * cannot be read is never overwritten; signing then goes through a list made in memory, which holds only the first
 * derived wallet and is never stored.
 */
class WalletBook(
  private val core: WalletCore,
  private val session: WalletSession,
  private val storage: WalletStorage,
  private val owners: () -> Set<UInt>,
  private val onChanged: (List<DroppedWallet>) -> Unit,
) {
  private class Loaded(val list: ByteArray, val view: WalletListViewData, val addresses: List<String>, val unlisted: Int)

  private var loaded: Loaded? = null
  private var fallback: Pair<ByteArray, WalletEntryData>? = null
  private var open = false

  /**
   * Reads the stored list and reconciles it with the keys. Writes only when the reconciliation changed it. An absent
   * list is made here as well, for a persona whose first-open write did not land.
   */
  @Synchronized
  fun open() {
    open = true
    loaded = null
    fallback = null
    try {
      when (val stored = storage.read()) {
        BookSection.StoredWallets.Unreadable -> useFallback()
        BookSection.StoredWallets.Absent -> adopt(session.walletListCreate(storage.book(), null), previous = null)
        is BookSection.StoredWallets.List -> reconcile(stored.bytes)
      }
    } catch (failure: WalletFailure) {
      if (failure.code != WalletFailureCode.Unreadable) throw failure
      useFallback()
    }
  }

  @Synchronized
  fun close() {
    open = false
    loaded = null
    fallback = null
  }

  private fun reconcile(stored: ByteArray) {
    try {
      core.view(stored)
      val book = storage.book()
      adopt(session.walletListReconcile(stored, book), previous = stored)
    } catch (failure: WalletFailure) {
      if (failure.code != WalletFailureCode.Unreadable) throw failure
      useFallback()
    }
  }

  private fun adopt(reconciled: WalletReconciledData, previous: ByteArray?) {
    val changed = previous == null || !reconciled.list.contentEquals(previous)
    if (changed) storage.write(reconciled.list)
    install(reconciled.list, reconciled.unlisted)
    if (changed) notify(reconciled.changes)
  }

  private fun install(list: ByteArray, unlisted: Int) {
    loaded = Loaded(list, core.view(list), session.walletAddresses(list), unlisted)
    fallback = null
  }

  private fun useFallback() {
    loaded = null
    // The core builds a list of the first wallet and nothing else, so no other wallet id can sign while the stored
    // list cannot be trusted.
    val list = session.walletListFallback()
    val firstIndex = session.firstWalletIndex()
    val first = core.view(list).entries.first { it.kind is WalletKindData.Derived && it.kind.index == firstIndex }
    fallback = list to first
  }

  private fun notify(changes: List<ReconciledData>) {
    onChanged(changes.filterIsInstance<ReconciledData.BecameGuardian>().map { DroppedWallet(it.id, it.name) })
  }

  private fun row(entry: WalletEntryData): WalletRow =
    WalletRow(entry, entry.kind is WalletKindData.Derived && entry.kind.index in owners())

  @Synchronized
  fun result(): WalletsResult {
    if (!open) return WalletsResult.Locked
    val now = loaded
    if (now == null) return fallback?.let { WalletsResult.Unreadable(row(it.second)) } ?: WalletsResult.Locked
    val owned = owners()
    return WalletsResult.Ok(
      WalletsOverview(
        wallets = now.view.entries.map { WalletRow(it, it.kind is WalletKindData.Derived && it.kind.index in owned) },
        limit = core.maxWallets(),
        keysExhausted = now.view.keysExhausted,
        discoveryPending = now.view.discoveryPending,
        backupStale = now.view.backupStale,
        unlisted = now.unlisted,
      ),
    )
  }

  /** The list a signature is resolved against: the stored one, or the in-memory one while the stored list is unreadable. */
  @Synchronized
  fun signingList(): ByteArray {
    if (!open) throw WalletFailure(WalletFailureCode.Locked)
    return loaded?.list ?: fallback?.first ?: throw WalletFailure(WalletFailureCode.Locked)
  }

  /** What a backup file is made from. Never the in-memory list: a file made from it would drop every other wallet. */
  @Synchronized
  fun backupList(): ByteArray = storedList()

  /** The stored list for a call that must not run on the in-memory one: everything that changes the list. */
  @Synchronized
  fun storedList(): ByteArray {
    if (!open) throw WalletFailure(WalletFailureCode.Locked)
    return loaded?.list ?: throw WalletFailure(WalletFailureCode.Unreadable)
  }

  @Synchronized
  fun full(): Boolean = loaded?.view?.full ?: false

  /** The wallet id of the derived wallet at account [index], or null. */
  @Synchronized
  fun walletOfAccount(index: UInt): UInt? =
    loaded?.view?.entries?.firstOrNull { (it.kind as? WalletKindData.Derived)?.index == index }?.id

  /** Always eight addresses: the listed wallets' and inert ones for the empty positions. */
  @Synchronized
  fun addressesForRefresh(): List<String> {
    if (!open) throw WalletFailure(WalletFailureCode.Locked)
    val now = loaded ?: return List(ADDRESSES) { core.padAddress(it) }
    return now.addresses
  }

  @Synchronized
  fun checkName(name: String, renaming: UInt?): String = core.nameCheck(storedList(), name, renaming)

  @Synchronized
  fun add(name: String): WalletRow {
    val change = session.walletAddDerived(storedList(), name)
    return stored(change.list, change.entry)
  }

  @Synchronized
  fun addWatch(address: String, name: String): WalletRow {
    val change = session.walletAddWatch(storedList(), address, name)
    return stored(change.list, change.entry)
  }

  @Synchronized
  fun rename(id: UInt, name: String) {
    val list = core.rename(storedList(), id, name)
    storage.write(list)
    install(list, loaded?.unlisted ?: 0)
    notify(emptyList())
  }

  /** The address [privateKey] belongs to, for the user to confirm. Nothing is stored. */
  @Synchronized
  fun previewImport(privateKey: ByteArray): String = session.walletImportPreview(storedList(), privateKey)

  /** Imports the key and stores the list and the slot blob in one write. */
  @Synchronized
  fun import(privateKey: ByteArray, name: String): WalletRow {
    val imported = session.walletImport(storedList(), privateKey, name)
    storage.write(imported.list, slotBlob = imported.slotBlob)
    install(imported.list, loaded?.unlisted ?: 0)
    notify(emptyList())
    return row(imported.entry)
  }

  /**
   * Removes [id]. The core reconciles in the same call, so the work is the same whatever was removed, and the result
   * goes into the one write with the slot blob of a deleted key.
   */
  @Synchronized
  fun remove(id: UInt, password: ByteArray?, hardware: HardwareDevice) {
    val removed = session.walletRemove(storedList(), storage.book(), id, password, hardware)
    storage.write(removed.reconciled.list, slotBlob = removed.slotBlob)
    install(removed.reconciled.list, removed.reconciled.unlisted)
    notify(removed.reconciled.changes)
  }

  /** Sixteen addresses while discovery is pending, else null. */
  @Synchronized
  fun discoveryAddresses(): List<String>? {
    val now = loaded ?: throw WalletFailure(if (open) WalletFailureCode.Unreadable else WalletFailureCode.Locked)
    return if (now.view.discoveryPending) session.walletDiscoveryAddresses(now.list) else null
  }

  /**
   * [activity] answers for [addresses]. A lock and unlock while they were read may have opened the other persona,
   * whose addresses differ, so the answers are refused unless the addresses are still this list's.
   */
  @Synchronized
  fun discover(addresses: List<String>, activity: List<Boolean>): List<WalletRow> {
    val list = storedList()
    if (session.walletDiscoveryAddresses(list) != addresses) throw WalletFailure(WalletFailureCode.Locked)
    val found = session.walletDiscover(list, storage.book(), activity)
    storage.write(found.list)
    install(found.list, loaded?.unlisted ?: 0)
    notify(emptyList())
    return found.added.map(::row)
  }

  /** A guardian pairing recovered from the seed: the owner wallet joins the list, and the book is stored with it. */
  @Synchronized
  fun addOwner(index: UInt, book: ByteArray) {
    val change = session.walletListAddOwner(storedList(), index)
    storage.write(change.list, book = book)
    install(change.list, loaded?.unlisted ?: 0)
    notify(emptyList())
  }

  /**
   * Stores [book] from a recovered vault with the list it needs, in one write: the owner wallet at [ownerIndex] joins
   * the list, or the reconciliation drops account 0 after [slotBlob] reserved it for guarding.
   */
  @Synchronized
  fun recovered(book: ByteArray, ownerIndex: UInt?, slotBlob: ByteArray?) {
    var list = storedList()
    if (ownerIndex != null) list = session.walletListAddOwner(list, ownerIndex).list
    val reconciled = session.walletListReconcile(list, book)
    storage.write(reconciled.list, book = book, slotBlob = slotBlob)
    install(reconciled.list, reconciled.unlisted)
    notify(reconciled.changes)
  }

  /** Marks the list as backed up after a backup was written. */
  @Synchronized
  fun markBackedUp() {
    val list = core.markBackedUp(storedList())
    storage.write(list)
    install(list, loaded?.unlisted ?: 0)
    notify(emptyList())
  }

  private fun stored(list: ByteArray, entry: WalletEntryData): WalletRow {
    storage.write(list)
    install(list, loaded?.unlisted ?: 0)
    notify(emptyList())
    return row(entry)
  }

  private companion object {
    const val ADDRESSES = 8
  }
}
