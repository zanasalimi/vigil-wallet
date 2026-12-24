package app.vigil.signer.core

import java.lang.reflect.Proxy
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A stand-in for an interface where only the calls a test names answer. Kotlin adds a suffix to the JVM name of
 * a function that takes an unsigned number, so names are compared without it.
 */
private inline fun <reified T> fake(crossinline answer: (name: String, args: List<Any?>) -> Any?): T =
  Proxy.newProxyInstance(T::class.java.classLoader, arrayOf(T::class.java)) { _, method, args ->
    answer(method.name.substringBefore('-'), args?.toList().orEmpty())
  } as T

private class MemoryBook(var book: ByteArray) : BookStore {
  var writes = 0

  override fun read() = book.copyOf()

  override fun write(book: ByteArray) {
    writes += 1
    this.book = book.copyOf()
  }
}

private val STORED = byteArrayOf(1)
private val LIST = byteArrayOf(2)

private fun lookup(vararg accounts: Pair<UInt, UInt>) = object : WalletLookup {
  override fun list(): ByteArray = LIST

  override fun walletOfAccount(index: UInt): UInt? = accounts.toMap()[index]
}
private val NEXT = byteArrayOf(2)
private val OWNER_ID = ByteArray(32) { 3 }
private val GUARDIAN_ID = ByteArray(32) { 4 }
private val SUCCESSOR_ID = ByteArray(32) { 5 }
private const val OWNER = "0x00000000000000000000000000000000000000a1"
private const val GUARDIAN = "0x00000000000000000000000000000000000000b2"
private const val NEW_GUARDIAN = "0x00000000000000000000000000000000000000b3"
private const val SAFE = "0x00000000000000000000000000000000000000c3"
private val SETTINGS = PairingSettings(11155111u, 86_400u, 604_800u)
private val VAULT = VaultKey(11155111u, SAFE)
private val PIN = VaultPin(VaultRole.Owner, 11155111u, SAFE, "0x00000000000000000000000000000000000000d4", "0x00000000000000000000000000000000000000e5", GUARDIAN, OWNER)

private fun pairing(id: ByteArray, role: VaultRole, own: String, peer: String, account: UInt = 2u) =
  BookPairing(
    id = id,
    role = role,
    key = if (role == VaultRole.Owner) PairKeyRef.Account(account) else PairKeyRef.Guardian(GuardianKeyRef.Tree(0), own),
    own = own,
    peer = peer,
    peerLabel = "Other phone",
    ownerName = "Sam",
    settings = SETTINGS,
    createdAt = 1u,
    restored = false,
  )

private fun record(id: ByteArray) =
  PairingRecord(PairedRole.Main, OWNER, GUARDIAN, ByteArray(33), "Other phone", "Sam", SETTINGS, 1u, id)

private fun view(vararg vaults: BookVault, pairings: List<BookPairing> = listOf(pairing(OWNER_ID, VaultRole.Owner, OWNER, GUARDIAN))) =
  BookView(pairings, vaults.toList(), emptyList())

private fun held(role: VaultRole, state: PinStatus = PinStatus.Checked) =
  BookVault(if (role == VaultRole.Owner) OWNER_ID else GUARDIAN_ID, role, state, PIN, legacyKey = false)

/**
 * A core whose transitions all return [NEXT] unless [refuse] names them; [calls] lists what ran, in order. Written
 * out rather than proxied, because a proxy wraps the core's refusals in an undeclared-exception error.
 */
private class Core(
  private val shown: BookView,
  private val refuse: Set<String> = emptySet(),
  /** What the book a transition returned shows, when the transition changes the vaults. */
  private val changed: BookView = shown,
) {
  val calls = mutableListOf<String>()
  val args = mutableMapOf<String, List<Any?>>()

  private fun <T> call(name: String, vararg given: Any?, answer: () -> T): T {
    calls += name
    args[name] = given.toList()
    if (name in refuse) throw BookFailure(BookFailureCode.Mismatch)
    return answer()
  }

  private fun next(name: String, vararg given: Any?) = call(name, *given) { NEXT }

  val book = object : BookCore {
    override fun empty() = next("empty")

    override fun view(book: ByteArray) = call("view", book) { if (book.contentEquals(NEXT)) changed else shown }

    override fun fromRecordJson(json: ByteArray, accounts: List<String>) = next("fromRecordJson", json, accounts)

    override fun record(book: ByteArray, pairing: ByteArray) = call("record", book, pairing) { record(pairing) }

    override fun slotPlan(book: ByteArray, chainId: ULong): SlotPlanData = error("unused")

    override fun planned(book: ByteArray, pairing: ByteArray, salt: ByteArray) = next("planned", book, pairing, salt)

    override fun verified(book: ByteArray, vault: VaultKey, reads: List<ByteArray>) = next("verified", book, vault, reads)

    override fun staged(book: ByteArray, vault: VaultKey, replacement: VaultPin, successor: PairingRecord, safeNonce: String) =
      next("staged", book, vault, replacement, successor, safeNonce)

    override fun handingOver(book: ByteArray, vault: VaultKey, replacement: VaultPin, safeNonce: String) =
      next("handingOver", book, vault, replacement, safeNonce)

    override fun cosigned(book: ByteArray, vault: VaultKey) = next("cosigned", book, vault)

    override fun replaced(book: ByteArray, vault: VaultKey, reads: List<ByteArray>) = next("replaced", book, vault, reads)

    override fun forget(book: ByteArray, vault: VaultKey) = next("forget", book, vault)

    override fun abandon(book: ByteArray) = next("abandon", book)

    override fun renamed(book: ByteArray, pairing: ByteArray, name: String) = next("renamed", book, pairing, name)

    override fun delayNonceReads(book: ByteArray, vault: VaultKey): List<ChainCallData> = error("unused")

    override fun maxOwnedVaults() = 2

    override fun maxGuardedVaults() = 2
  }
}

class BookFlowTest {
  private fun session(answer: (String, List<Any?>) -> Any? = { name, _ -> error("unexpected $name") }): CoreSession =
    fake { name, args -> if (name == "close") Unit else answer(name, args) }

  @Test
  fun `a refused transition stores nothing`() {
    val store = MemoryBook(STORED)
    val core = Core(view(held(VaultRole.Owner, PinStatus.Provisional)), refuse = setOf("verified"))
    val flow = BookFlow(core.book, session(), store)
    val failure = assertThrows(PairFailure::class.java) { flow.verified(VAULT, listOf(ByteArray(32))) }
    assertEquals(PairFailureCode.PlanMismatch, failure.code)
    assertEquals(0, store.writes)
    assertArrayEquals(STORED, store.book)
  }

  @Test
  fun `only an owner pairing that holds a vault keeps its account`() {
    val pending = pairing(ByteArray(32) { 6 }, VaultRole.Owner, OWNER, NEW_GUARDIAN, account = 5u)
    val shown = view(held(VaultRole.Owner), pairings = listOf(pairing(OWNER_ID, VaultRole.Owner, OWNER, GUARDIAN), pending))
    assertEquals(setOf(2u), BookFlow(Core(shown).book, session(), MemoryBook(STORED)).ownerAccounts())
  }

  @Test
  fun `an accepted transition stores exactly what the core returned`() {
    val store = MemoryBook(STORED)
    BookFlow(Core(view()).book, session(), store).verified(VAULT, emptyList())
    assertArrayEquals(NEXT, store.book)
  }

  @Test
  fun `matching digits store the confirmed book and return the transcript as the pairing id`() = runBlocking {
    val store = MemoryBook(STORED)
    var confirmedWith: Pair<Boolean, ByteArray>? = null
    var closed = false
    val exchange: CorePairing = fake { name, args ->
      when (name) {
        "code" -> "123456"
        "confirm" -> {
          confirmedWith = (args[0] as Boolean) to (args[1] as ByteArray)
          Confirmed(record(OWNER_ID), NEXT)
        }
        "close" -> { closed = true; Unit }
        else -> error(name)
      }
    }
    val flow = BookFlow(Core(view()).book, session { name, _ -> if (name == "beginMain") exchange else error(name) }, store)
    flow.beginMain(LIST, 2u, "This phone", "Sam", SETTINGS)
    var shown: String? = null
    val id = flow.compare { shown = it; true }
    assertEquals("123456", shown)
    assertArrayEquals(OWNER_ID, id)
    assertEquals(true, confirmedWith?.first)
    assertArrayEquals(STORED, confirmedWith?.second)
    assertArrayEquals(NEXT, store.book)
    assertTrue(closed)
  }

  @Test
  fun `digits that differ store nothing`() = runBlocking {
    val store = MemoryBook(STORED)
    val exchange: CorePairing = fake { name, _ ->
      when (name) {
        "code" -> "123456"
        "confirm" -> null
        else -> Unit
      }
    }
    val flow = BookFlow(Core(view()).book, session { _, _ -> exchange }, store)
    flow.beginMain(LIST, 2u, "This phone", "Sam", SETTINGS)
    assertNull(flow.compare { false })
    assertEquals(0, store.writes)
  }

  @Test
  fun `a plan is stored only once it is signed`() {
    val store = MemoryBook(STORED)
    val core = Core(view())
    val flow = BookFlow(core.book, session { name, _ -> if (name == "signPlan") throw IllegalStateException("refused") else error(name) }, store)
    assertThrows(IllegalStateException::class.java) { flow.plan(OWNER_ID, ByteArray(32)) }
    assertEquals(0, store.writes)

    val signed = BookFlow(core.book, session { name, args -> if (name == "signPlan") listOf("frame:${args[0]}") else error(name) }, store)
    assertEquals(listOf("frame:2"), signed.plan(OWNER_ID, ByteArray(32)))
    assertArrayEquals(NEXT, store.book)
  }

  @Test
  fun `a plan for a pairing the book does not hold is refused before anything is signed`() {
    val store = MemoryBook(STORED)
    val flow = BookFlow(Core(view()).book, session(), store)
    val failure = assertThrows(PairFailure::class.java) { flow.plan(GUARDIAN_ID, ByteArray(32)) }
    assertEquals(PairFailureCode.NotPaired, failure.code)
  }

  @Test
  fun `a created vault is pinned under the pairing with its owner and guardian`() {
    val other = pairing(SUCCESSOR_ID, VaultRole.Owner, OWNER, NEW_GUARDIAN)
    val core = Core(view(pairings = listOf(other, pairing(OWNER_ID, VaultRole.Owner, OWNER, GUARDIAN))))
    val store = MemoryBook(STORED)
    val planned = PlannedVault(11155111u, OWNER, GUARDIAN.uppercase().replace("0X", "0x"), 86_400u, 604_800u, SAFE, PIN.delay, PIN.canceller)
    var pinned: List<Any?> = emptyList()
    BookFlow(core.book, session { name, args -> if (name == "bookProvisional") NEXT.also { pinned = args } else error(name) }, store).pinOwn(planned)
    assertArrayEquals(OWNER_ID, pinned[1] as ByteArray)
    assertEquals(VaultRole.Owner, (pinned[2] as VaultPin).role)
    assertArrayEquals(NEXT, store.book)
  }

  @Test
  fun `a created vault with no matching pairing is not pinned`() {
    val store = MemoryBook(STORED)
    val planned = PlannedVault(11155111u, OWNER, NEW_GUARDIAN, 86_400u, 604_800u, SAFE, PIN.delay, PIN.canceller)
    val failure = assertThrows(PairFailure::class.java) { BookFlow(Core(view()).book, session(), store).pinOwn(planned) }
    assertEquals(PairFailureCode.NotPaired, failure.code)
    assertEquals(0, store.writes)
  }

  @Test
  fun `forgetting an owned vault asks once and never for the password`() = runBlocking {
    val store = MemoryBook(STORED)
    var guarding: Boolean? = null
    var authorized = false
    val forgotten = BookFlow(Core(view(held(VaultRole.Owner))).book, session(), store)
      .forgotten(VAULT, confirm = { guarding = it; true }, authorize = { authorized = true; true })
    assertTrue(forgotten)
    assertEquals(false, guarding)
    assertFalse(authorized)
    assertArrayEquals(NEXT, store.book)
  }

  @Test
  fun `forgetting a guarded vault needs the password and keeps the pin without it`() = runBlocking {
    val store = MemoryBook(STORED)
    val core = Core(view(held(VaultRole.Guardian), pairings = listOf(pairing(GUARDIAN_ID, VaultRole.Guardian, GUARDIAN, OWNER))))
    var guarding: Boolean? = null
    val forgotten = BookFlow(core.book, session(), store).forgotten(VAULT, confirm = { guarding = it; true }, authorize = { false })
    assertFalse(forgotten)
    assertEquals(true, guarding)
    assertEquals(0, store.writes)
  }

  @Test
  fun `a guardian shows the code of a checked vault it guards`() {
    val core = Core(view(held(VaultRole.Guardian)))
    val parts = BookFlow(core.book, session { name, args -> if (name == "vaultCode") listOf("a", "b").also { assertArrayEquals(STORED, args[0] as ByteArray) } else error(name) }, MemoryBook(STORED)).vaultCode(VAULT)
    assertEquals(listOf("a", "b"), parts)
  }

  @Test
  fun `an owner or a vault that is not checked has no vault code`() {
    for (held in listOf(held(VaultRole.Owner), held(VaultRole.Guardian, PinStatus.Provisional))) {
      val failure = assertThrows(PairFailure::class.java) { BookFlow(Core(view(held)).book, session(), MemoryBook(STORED)).vaultCode(VAULT) }
      assertEquals(PairFailureCode.NotAvailable, failure.code)
    }
  }

  private val found = RecoveredVaultData(
    VaultRole.Owner, 2u, VaultConfigData(SAFE, PIN.delay, PIN.canceller, OWNER, GUARDIAN, 86_400u, 604_800u), 11155111u, 9u,
  )

  @Test
  fun `a recovered vault a pairing vouches for is pinned without asking`() = runBlocking {
    val store = MemoryBook(STORED)
    val flow = BookFlow(Core(view()).book, session { name, _ ->
      if (name == "recovered") RecoveredBook(NEXT, reserveAccountZero = false, pinned = true) else error(name)
    }, store)
    assertTrue(flow.recovered(found, emptyList(), GUARDIAN, {}) { error("must not ask") })
    assertArrayEquals(NEXT, store.book)
  }

  @Test
  fun `a vault whose owner the account does not derive is refused and nothing is stored`() {
    val store = MemoryBook(STORED)
    // The core answers Mismatch when the account index named for the vault does not derive its owner.
    val wrongAccount = RecoveredVaultData(found.role, 7u, found.config, found.chainId, found.foundAt)
    val flow = BookFlow(Core(view()).book, session { name, _ ->
      if (name == "recovered") throw BookFailure(BookFailureCode.Mismatch) else error(name)
    }, store)
    val failure = assertThrows(PairFailure::class.java) {
      runBlocking { flow.recovered(wrongAccount, emptyList(), GUARDIAN, {}) { error("must not ask") } }
    }
    assertEquals(PairFailureCode.PlanMismatch, failure.code)
    assertArrayEquals(STORED, store.book)
  }

  @Test
  fun `a recovered vault is pinned only after the user vouches for the other key`() = runBlocking {
    val vouched = mutableListOf<Boolean>()
    val answer = { name: String, args: List<Any?> ->
      if (name != "recovered") error(name)
      val asked = args[3] as Boolean
      vouched += asked
      RecoveredBook(NEXT, reserveAccountZero = false, pinned = asked)
    }
    val declined = MemoryBook(STORED)
    var askedAbout: String? = null
    assertFalse(BookFlow(Core(view()).book, session(answer), declined).recovered(found, emptyList(), GUARDIAN, {}) { askedAbout = it; false })
    assertEquals(GUARDIAN, askedAbout)
    assertEquals(0, declined.writes)

    val accepted = MemoryBook(STORED)
    assertTrue(BookFlow(Core(view()).book, session(answer), accepted).recovered(found, emptyList(), GUARDIAN, {}) { true })
    assertEquals(listOf(false, false, true), vouched)
    assertArrayEquals(NEXT, accepted.book)
  }

  @Test
  fun `a recovery that needs account 0 reserved stores the resealed slot before the pin`() = runBlocking {
    val events = mutableListOf<String>()
    val store = object : BookStore {
      override fun read() = STORED
      override fun write(book: ByteArray) { events += "book" }
    }
    val slot = byteArrayOf(9)
    val flow = BookFlow(Core(view()).book, session { name, args ->
      when (name) {
        "recovered" -> RecoveredBook(NEXT, reserveAccountZero = true, pinned = true)
        "reserveAccountZero" -> { assertEquals(GUARDIAN, args[0]); slot }
        else -> error(name)
      }
    }, store)
    assertTrue(flow.recovered(found, emptyList(), GUARDIAN, { events += "slot:${it[0]}" }) { true })
    assertEquals(listOf("slot:9", "book"), events)
  }

  @Test
  fun `an owner stages a replacement with the record of the pairing with the new guardian`() {
    val successor = pairing(SUCCESSOR_ID, VaultRole.Owner, OWNER, NEW_GUARDIAN)
    val core = Core(view(held(VaultRole.Owner), pairings = listOf(pairing(OWNER_ID, VaultRole.Owner, OWNER, GUARDIAN), successor)))
    val store = MemoryBook(STORED)
    BookFlow(core.book, session(), store).stageReplacement(PIN.copy(guardian = NEW_GUARDIAN), "7")
    assertTrue("staged" in core.calls)
    assertFalse("handingOver" in core.calls)
    assertArrayEquals(SUCCESSOR_ID, (core.args.getValue("staged")[3] as PairingRecord).transcript)
    assertArrayEquals(NEXT, store.book)
  }

  @Test
  fun `an owner with no pairing for the new guardian stages nothing`() {
    val store = MemoryBook(STORED)
    val failure = assertThrows(PairFailure::class.java) {
      BookFlow(Core(view(held(VaultRole.Owner))).book, session(), store).stageReplacement(PIN.copy(guardian = NEW_GUARDIAN), "7")
    }
    assertEquals(PairFailureCode.NotPaired, failure.code)
    assertEquals(0, store.writes)
  }

  @Test
  fun `a guardian stages the hand-over of the vault it guards`() {
    val core = Core(view(held(VaultRole.Guardian), pairings = listOf(pairing(GUARDIAN_ID, VaultRole.Guardian, GUARDIAN, OWNER))))
    val store = MemoryBook(STORED)
    BookFlow(core.book, session(), store).stageReplacement(PIN.copy(guardian = NEW_GUARDIAN), "7")
    assertTrue("handingOver" in core.calls)
    assertFalse("staged" in core.calls)
  }

  private fun ownReplace(successor: ByteArray = SUCCESSOR_ID) =
    VaultRequest.ReplaceOwn(SAFE, successor, listOf(OWNER, GUARDIAN), listOf(PIN.delay, PIN.canceller), "7")

  @Test
  fun `an owner replacement is named by the pairing with the new guardian and nothing else`() {
    val successor = pairing(SUCCESSOR_ID, VaultRole.Owner, OWNER, NEW_GUARDIAN)
    val core = Core(view(held(VaultRole.Owner), pairings = listOf(pairing(OWNER_ID, VaultRole.Owner, OWNER, GUARDIAN), successor)))
    val built = BookFlow(core.book, session(), MemoryBook(STORED)).ownReplacement(ownReplace(), 11155111u)
    assertEquals(NEW_GUARDIAN, built.newGuardian)
    assertEquals(GUARDIAN, built.config.guardian)
    assertEquals(OWNER, built.config.owner)
    assertEquals(SETTINGS.cooldownSecs, built.config.cooldownSecs)
    assertArrayEquals(STORED, built.own?.book)
    assertArrayEquals(SUCCESSOR_ID, built.own?.successor?.transcript)
    assertNull(built.proposed)
  }

  @Test
  fun `an owner replacement with an unknown or guardian side pairing is refused`() {
    val guardianSide = pairing(SUCCESSOR_ID, VaultRole.Guardian, OWNER, NEW_GUARDIAN)
    val core = Core(view(held(VaultRole.Owner), pairings = listOf(pairing(OWNER_ID, VaultRole.Owner, OWNER, GUARDIAN), guardianSide)))
    val flow = BookFlow(core.book, session(), MemoryBook(STORED))
    assertEquals(PairFailureCode.NotAvailable, assertThrows(PairFailure::class.java) { flow.ownReplacement(ownReplace(), 11155111u) }.code)
    assertEquals(PairFailureCode.NotAvailable, assertThrows(PairFailure::class.java) { flow.ownReplacement(ownReplace(ByteArray(32) { 9 }), 11155111u) }.code)
  }

  @Test
  fun `an owner replacement of a vault this phone only guards or has not checked is refused`() {
    val successor = pairing(SUCCESSOR_ID, VaultRole.Owner, OWNER, NEW_GUARDIAN)
    val both = listOf(pairing(OWNER_ID, VaultRole.Owner, OWNER, GUARDIAN), successor)
    for (vault in listOf(held(VaultRole.Guardian), held(VaultRole.Owner, PinStatus.Provisional))) {
      val flow = BookFlow(Core(view(vault, pairings = both)).book, session(), MemoryBook(STORED))
      assertEquals(PairFailureCode.NotPaired, assertThrows(PairFailure::class.java) { flow.ownReplacement(ownReplace(), 11155111u) }.code)
    }
  }

  @Test
  fun `a replacement pairing takes the account and terms of the pairing that holds the vault`() {
    var begun: List<Any?>? = null
    val core = Core(view(held(VaultRole.Owner), pairings = listOf(pairing(OWNER_ID, VaultRole.Owner, OWNER, GUARDIAN, account = 5u))))
    val flow = BookFlow(core.book, session { name, args ->
      if (name == "beginMain") {
        begun = args
        fake<CorePairing> { _, _ -> Unit }
      } else {
        error(name)
      }
    }, MemoryBook(STORED))
    flow.beginReplacement(VAULT, "New phone", lookup(5u to 9u))
    assertEquals(listOf<Any?>(9, "New phone", "Sam", SETTINGS), begun?.drop(1))
    assertArrayEquals(LIST, begun?.get(0) as ByteArray)
  }

  @Test
  fun `a replacement for an account no wallet holds is refused`() {
    val core = Core(view(held(VaultRole.Owner), pairings = listOf(pairing(OWNER_ID, VaultRole.Owner, OWNER, GUARDIAN, account = 5u))))
    val flow = BookFlow(core.book, session(), MemoryBook(STORED))
    val failure = assertThrows(PairFailure::class.java) { flow.beginReplacement(VAULT, "New phone", lookup(6u to 9u)) }
    assertEquals(PairFailureCode.NotAvailable, failure.code)
  }

  @Test
  fun `a vault not yet checked on chain cannot get a replacement guardian`() {
    val flow = BookFlow(Core(view(held(VaultRole.Owner, PinStatus.Provisional))).book, session(), MemoryBook(STORED))
    val failure = assertThrows(PairFailure::class.java) { flow.beginReplacement(VAULT, "New phone", lookup(5u to 9u)) }
    assertEquals(PairFailureCode.NotAvailable, failure.code)
  }

  @Test
  fun `a step with no exchange in progress is refused`() {
    val failure = assertThrows(PairFailure::class.java) { BookFlow(Core(view()).book, session(), MemoryBook(STORED)).frames() }
    assertEquals(PairFailureCode.NotAvailable, failure.code)
  }

  private val guarded = listOf(pairing(GUARDIAN_ID, VaultRole.Guardian, GUARDIAN, OWNER))
  private val older = held(VaultRole.Guardian, PinStatus.Provisional)
  private val newer = BookVault(
    GUARDIAN_ID, VaultRole.Guardian, PinStatus.Provisional, PIN.copy(role = VaultRole.Guardian, safe = NEW_GUARDIAN), legacyKey = false,
  )

  private fun planSession() = session { name, _ ->
    when (name) {
      "readPlan" -> PlannedVault(11155111u, OWNER, GUARDIAN, 86_400u, 604_800u, NEW_GUARDIAN, PIN.delay, PIN.canceller)
      "bookProvisional", "bookJoined" -> NEXT
      else -> error(name)
    }
  }

  @Test
  fun `a guardian key this phone no longer derives joins nothing`() {
    // Written out, because a proxy wraps the core's refusals in an undeclared-exception error.
    val refusing = object : CoreSession by planSession() {
      override fun bookProvisional(book: ByteArray, pairing: ByteArray, pin: VaultPin): ByteArray = throw BookFailure(BookFailureCode.NoMatchingKey)

      override fun bookJoined(book: ByteArray, pairing: ByteArray, moved: List<String>, reads: List<ByteArray>): ByteArray =
        throw BookFailure(BookFailureCode.NoMatchingKey)
    }
    val core = Core(view(older, pairings = guarded))
    for (join in listOf<BookFlow.() -> Unit>({ join(GUARDIAN_ID, emptyList()) }, { joinMoved(GUARDIAN_ID, emptyList(), emptyList()) })) {
      val store = MemoryBook(STORED)
      val failure = assertThrows(PairFailure::class.java) { BookFlow(core.book, refusing, store).join() }
      assertEquals(PairFailureCode.NoMatchingKey, failure.code)
      assertEquals(0, store.writes)
    }
  }

  @Test
  fun `a vault that would push out an unchecked one is refused and nothing is stored`() {
    val core = Core(view(older, pairings = guarded), changed = view(newer, pairings = guarded))
    for (join in listOf<BookFlow.() -> Unit>({ join(GUARDIAN_ID, emptyList()) }, { joinMoved(GUARDIAN_ID, emptyList(), emptyList()) })) {
      val store = MemoryBook(STORED)
      val failure = assertThrows(PairFailure::class.java) { BookFlow(core.book, planSession(), store).join() }
      assertEquals(PairFailureCode.GuardingFull, failure.code)
      assertEquals(0, store.writes)
    }
  }

  @Test
  fun `a vault joined beside the ones already held is stored`() {
    val core = Core(view(older, pairings = guarded), changed = view(older, newer, pairings = guarded))
    val store = MemoryBook(STORED)
    BookFlow(core.book, planSession(), store).join(GUARDIAN_ID, emptyList())
    assertArrayEquals(NEXT, store.book)
  }

  private val unchecked = view(held(VaultRole.Owner, PinStatus.Provisional))

  @Test
  fun `giving up a setup with no unchecked vault asks nothing`() = runBlocking {
    val store = MemoryBook(STORED)
    BookFlow(Core(view(held(VaultRole.Owner))).book, session(), store).abandon { error("must not ask") }
    assertArrayEquals(NEXT, store.book)
  }

  @Test
  fun `an unchecked vault is dropped only after the user agrees`() = runBlocking {
    val store = MemoryBook(STORED)
    var askedAbout: String? = null
    BookFlow(Core(unchecked, changed = view()).book, session(), store).abandon { askedAbout = it; true }
    assertEquals(SAFE, askedAbout)
    assertArrayEquals(NEXT, store.book)
  }

  @Test
  fun `an unchecked vault the user keeps is not dropped`() {
    val store = MemoryBook(STORED)
    val flow = BookFlow(Core(unchecked, changed = view()).book, session(), store)
    val failure = assertThrows(PairFailure::class.java) { runBlocking { flow.abandon { false } } }
    assertEquals(PairFailureCode.NotAvailable, failure.code)
    assertEquals(0, store.writes)
  }

  @Test
  fun `a book that changed while the user was asked is left alone`() {
    val store = MemoryBook(STORED)
    val flow = BookFlow(Core(unchecked, changed = view()).book, session(), store)
    assertThrows(PairFailure::class.java) {
      runBlocking { flow.abandon { store.book = byteArrayOf(7); true } }
    }
    assertEquals(0, store.writes)
  }

  @Test
  fun `a book the core cannot show is refused as a pairing failure`() {
    val store = MemoryBook(STORED)
    val flow = BookFlow(Core(unchecked, refuse = setOf("view")).book, session(), store)
    val failure = assertThrows(PairFailure::class.java) { runBlocking { flow.abandon { true } } }
    assertEquals(PairFailureCode.PlanMismatch, failure.code)
    assertEquals(0, store.writes)
  }

  private val replacing = view(
    BookVault(OWNER_ID, VaultRole.Owner, PinStatus.Provisional, PIN.copy(safe = NEW_GUARDIAN), legacyKey = false),
  )
  private val next = PlannedVault(11155111u, OWNER, GUARDIAN, 86_400u, 604_800u, NEW_GUARDIAN, PIN.delay, PIN.canceller)

  private fun planning() = session { name, _ -> if (name == "bookProvisional") NEXT else error(name) }

  @Test
  fun `a new vault that would drop an unchecked one is pinned only after the user agrees`() = runBlocking {
    val store = MemoryBook(STORED)
    val flow = BookFlow(Core(unchecked, changed = replacing).book, planning(), store)
    var askedAbout: String? = null
    val agreed = flow.agreeToReplace(next) { askedAbout = it; true }
    assertEquals(SAFE, askedAbout)
    assertEquals(listOf(VAULT), agreed)
    assertEquals(0, store.writes)
    flow.pinOwn(next, agreed.orEmpty())
    assertArrayEquals(NEXT, store.book)
  }

  @Test
  fun `an unchecked vault the user keeps is not replaced`() = runBlocking {
    val store = MemoryBook(STORED)
    val flow = BookFlow(Core(unchecked, changed = replacing).book, planning(), store)
    assertNull(flow.agreeToReplace(next) { false })
    val failure = assertThrows(PairFailure::class.java) { flow.pinOwn(next) }
    assertEquals(PairFailureCode.NotAvailable, failure.code)
    assertEquals(0, store.writes)
  }

  @Test
  fun `a new vault that drops nothing asks nothing`() = runBlocking {
    val flow = BookFlow(Core(view()).book, planning(), MemoryBook(STORED))
    assertEquals(emptyList<VaultKey>(), flow.agreeToReplace(next) { error("must not ask") })
  }
}
