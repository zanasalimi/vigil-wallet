import XCTest

@testable import VigilSigner

private struct Unexpected: Error { let name: String }

private final class MemoryBook: BookStore {
  var book: Data
  var writes = 0

  init(_ book: Data) { self.book = book }

  func read() throws -> Data { book }

  func write(_ book: Data) throws {
    writes += 1
    self.book = book
  }
}

/// A core whose transitions all return `next` unless `refuse` names them; `calls` lists what ran, in order.
private final class FakeBookCore: BookCore {
  static let accepted = Data([2])

  let shown: BookView
  let refuse: Set<String>
  var calls: [String] = []
  var args: [String: [Any]] = [:]

  /// What the book a transition returned shows, when the transition changes the vaults.
  let changed: BookView

  init(_ shown: BookView, refuse: Set<String> = [], changed: BookView? = nil) {
    self.shown = shown
    self.refuse = refuse
    self.changed = changed ?? shown
  }

  private func call<T>(_ name: String, _ given: [Any], _ answer: () -> T) throws -> T {
    calls.append(name)
    args[name] = given
    if refuse.contains(name) { throw BookFailure(code: .mismatch) }
    return answer()
  }

  private func next(_ name: String, _ given: [Any]) throws -> Data { try call(name, given) { Self.accepted } }

  func empty() -> Data { Self.accepted }
  func view(_ book: Data) throws -> BookView { try call("view", [book]) { book == Self.accepted ? changed : shown } }
  func fromRecordJson(_ json: Data, accounts: [String]) throws -> Data { try next("fromRecordJson", [json, accounts]) }
  func record(_ book: Data, pairing: Data) throws -> PairingRecord {
    try call("record", [book, pairing]) { pairingRecord(pairing) }
  }
  func slotPlan(_ book: Data, chainId: UInt64) throws -> SlotPlanData { throw Unexpected(name: "slotPlan") }
  func planned(_ book: Data, pairing: Data, salt: Data) throws -> Data { try next("planned", [book, pairing, salt]) }
  func verified(_ book: Data, vault: VaultKey, reads: [Data]) throws -> Data { try next("verified", [book, vault, reads]) }
  func staged(_ book: Data, vault: VaultKey, replacement: VaultPin, successor: PairingRecord, safeNonce: String) throws
    -> Data
  {
    try next("staged", [book, vault, replacement, successor, safeNonce])
  }
  func handingOver(_ book: Data, vault: VaultKey, replacement: VaultPin, safeNonce: String) throws -> Data {
    try next("handingOver", [book, vault, replacement, safeNonce])
  }
  func cosigned(_ book: Data, vault: VaultKey) throws -> Data { try next("cosigned", [book, vault]) }
  func replaced(_ book: Data, vault: VaultKey, reads: [Data]) throws -> Data { try next("replaced", [book, vault, reads]) }
  func forget(_ book: Data, vault: VaultKey) throws -> Data { try next("forget", [book, vault]) }
  func abandon(_ book: Data) throws -> Data { try next("abandon", [book]) }
  func renamed(_ book: Data, pairing: Data, name: String) throws -> Data { try next("renamed", [book, pairing, name]) }
  func delayNonceReads(_ book: Data, vault: VaultKey) throws -> [ChainCallData] { throw Unexpected(name: "delayNonceReads") }
  func maxOwnedVaults() -> Int { 2 }
  func maxGuardedVaults() -> Int { 2 }
}

private final class FakeExchange: CorePairing {
  var digits = "123456"
  var confirmed: Confirmed?
  var confirmedWith: (matches: Bool, book: Data)?
  var closed = false

  func frames() throws -> [String] { [] }
  func accept(_ parts: [String]) throws {}
  func code() throws -> String { digits }
  func confirm(_ matches: Bool, book: Data) throws -> Confirmed? {
    confirmedWith = (matches, book)
    return matches ? confirmed : nil
  }
  func close() { closed = true }
}

private let walletList = Data([2])

private final class FakeLookup: WalletLookup {
  private let accounts: [UInt32: UInt32]

  init(_ accounts: [UInt32: UInt32]) { self.accounts = accounts }

  func list() throws -> Data { walletList }

  func walletOfAccount(_ index: UInt32) -> UInt32? { accounts[index] }
}

private final class FakeSession: PairingSession {
  var begunMain: (wallets: Data, wallet: UInt32, label: String, ownerName: String, settings: PairingSettings)?
  var exchange: CorePairing = FakeExchange()
  var signPlanFrames: Result<[String], Error> = .failure(Unexpected(name: "signPlan"))
  var recoveredBook: (Bool) -> RecoveredBook = { _ in RecoveredBook(book: FakeBookCore.accepted, reserveAccountZero: false, pinned: true) }
  var recoveredVouched: [Bool] = []
  var resealedSlot: Data?
  var reservedFor: String?

  func reservesAccountZero() throws -> Bool { false }
  var vaultCodeFrames = ["a", "b"]
  var vaultCodeBook: Data?
  func vaultCode(book: Data, vault: VaultKey) throws -> [String] {
    vaultCodeBook = book
    return vaultCodeFrames
  }
  func reserveAccountZero(guardian: String) throws -> Data? {
    reservedFor = guardian
    return resealedSlot
  }
  func beginMain(wallets: Data, wallet: UInt32, label: String, ownerName: String, settings: PairingSettings) throws
    -> CorePairing
  {
    begunMain = (wallets, wallet, label, ownerName, settings)
    return exchange
  }
  func beginGuardian(label: String, book: Data, usedOnChain: [Bool]) throws -> CorePairing {
    throw Unexpected(name: "beginGuardian")
  }
  var plan: PlannedVault?
  var bookRefusal: BookFailure?
  var provisionalArgs: (pairing: Data, pin: VaultPin)?
  func bookProvisional(book: Data, pairing: Data, pin: VaultPin) throws -> Data {
    if let bookRefusal { throw bookRefusal }
    provisionalArgs = (pairing, pin)
    return FakeBookCore.accepted
  }
  func bookJoined(book: Data, pairing: Data, moved: [String], reads: [Data]) throws -> Data {
    if let bookRefusal { throw bookRefusal }
    return FakeBookCore.accepted
  }
  func readPlan(record: PairingRecord, _ parts: [String]) throws -> PlannedVault {
    guard let plan else { throw Unexpected(name: "readPlan") }
    return plan
  }
  func signPlan(account: UInt32, record: PairingRecord, salt: Data) throws -> [String] {
    try signPlanFrames.get()
  }
  func signMove(account: UInt32, record: PairingRecord, pin: VaultPin) throws -> [String] {
    throw Unexpected(name: "signMove")
  }
  func recovered(book: Data, vault: RecoveredVaultData, reads: [Data], vouched: Bool) throws -> RecoveredBook {
    recoveredVouched.append(vouched)
    return recoveredBook(vouched)
  }
}

private let stored = Data([1])
private let ownerId = Data(repeating: 3, count: 32)
private let guardianId = Data(repeating: 4, count: 32)
private let successorId = Data(repeating: 5, count: 32)
private let owner = "0x00000000000000000000000000000000000000a1"
private let guardianAddress = "0x00000000000000000000000000000000000000b2"
private let newGuardian = "0x00000000000000000000000000000000000000b3"
private let safe = "0x00000000000000000000000000000000000000c3"
private let delayModule = "0x00000000000000000000000000000000000000d4"
private let canceller = "0x00000000000000000000000000000000000000e5"
private let settings = PairingSettings(chainId: 11_155_111, cooldownSecs: 86_400, expirationSecs: 604_800)
private let vault = VaultKey(chainId: 11_155_111, safe: safe)
private let pin = VaultPin(
  role: .owner, chainId: 11_155_111, safe: safe, delay: delayModule, canceller: canceller, guardian: guardianAddress, owner: owner)

private func pairing(_ id: Data, _ role: VaultRole, own: String, peer: String, account: UInt32 = 2) -> BookPairing {
  BookPairing(
    id: id, role: role,
    key: role == .owner ? .account(index: account) : .guardian(key: .tree(index: 0), address: own),
    own: own, peer: peer, peerLabel: "Other phone", ownerName: "Sam", settings: settings, createdAt: 1, restored: false)
}

private func pairingRecord(_ id: Data) -> PairingRecord {
  PairingRecord(
    role: .main, own: owner, peer: guardianAddress, peerPubkey: Data(count: 33), peerLabel: "Other phone",
    ownerName: "Sam", settings: settings, createdAt: 1, transcript: id)
}

private func bookView(_ vaults: [BookVault] = [], pairings: [BookPairing]? = nil) -> BookView {
  BookView(
    pairings: pairings ?? [pairing(ownerId, .owner, own: owner, peer: guardianAddress)], vaults: vaults, successors: [])
}

private func held(_ role: VaultRole, _ state: PinStatus = .checked) -> BookVault {
  BookVault(pairing: role == .owner ? ownerId : guardianId, role: role, state: state, pin: pin, legacyKey: false)
}

private func guardedView() -> BookView {
  bookView([held(.guardian)], pairings: [pairing(guardianId, .guardian, own: guardianAddress, peer: owner)])
}

private func expectFailure(
  _ code: PairFailureCode, file: StaticString = #filePath, line: UInt = #line, _ body: () async throws -> Void
) async {
  do {
    try await body()
    XCTFail("expected \(code)", file: file, line: line)
  } catch let failure as PairFailure {
    XCTAssertEqual(failure.code, code, file: file, line: line)
  } catch {
    XCTFail("unexpected error \(error)", file: file, line: line)
  }
}

final class BookFlowTests: XCTestCase {
  private let found = RecoveredVaultData(
    role: .owner, account: 2,
    config: VaultConfigData(
      safe: safe, delay: delayModule, canceller: canceller, owner: owner, guardian: guardianAddress,
      cooldownSecs: 86_400, expirationSecs: 604_800),
    chainId: 11_155_111, foundAt: 9)

  private func guardedPins(_ safes: [String]) -> BookView {
    bookView(
      safes.map {
        BookVault(
          pairing: guardianId, role: .guardian, state: .provisional,
          pin: VaultPin(
            role: .guardian, chainId: 11_155_111, safe: $0, delay: delayModule, canceller: canceller,
            guardian: guardianAddress, owner: owner),
          legacyKey: false)
      },
      pairings: [pairing(guardianId, .guardian, own: guardianAddress, peer: owner)])
  }

  private func planSession() -> FakeSession {
    let session = FakeSession()
    session.plan = PlannedVault(
      chainId: 11_155_111, owner: owner, guardian: guardianAddress, cooldownSecs: 86_400, expirationSecs: 604_800,
      safe: newGuardian, delay: delayModule, canceller: canceller)
    return session
  }

  func testAVaultThatWouldPushOutAnUncheckedOneIsRefusedAndNothingIsStored() async {
    let core = FakeBookCore(guardedPins([safe]), changed: guardedPins([newGuardian]))
    let joins: [(BookFlow) throws -> Void] = [
      { _ = try $0.join(pairing: guardianId, parts: []) },
      { _ = try $0.joinMoved(pairing: guardianId, parts: [], reads: []) },
    ]
    for join in joins {
      let store = MemoryBook(stored)
      let flow = BookFlow(core: core, session: planSession(), store: store)
      await expectFailure(.guardingFull) { try join(flow) }
      XCTAssertEqual(store.writes, 0)
    }
  }

  func testAVaultJoinedBesideTheOnesAlreadyHeldIsStored() throws {
    let core = FakeBookCore(guardedPins([safe]), changed: guardedPins([safe, newGuardian]))
    let store = MemoryBook(stored)
    _ = try BookFlow(core: core, session: planSession(), store: store).join(pairing: guardianId, parts: [])
    XCTAssertEqual(store.book, FakeBookCore.accepted)
  }

  func testAGuardianKeyThisPhoneNoLongerDerivesJoinsNothing() async {
    let joins: [(BookFlow) throws -> Void] = [
      { _ = try $0.join(pairing: guardianId, parts: []) },
      { _ = try $0.joinMoved(pairing: guardianId, parts: [], reads: []) },
    ]
    for join in joins {
      let store = MemoryBook(stored)
      let session = planSession()
      session.bookRefusal = BookFailure(code: .noMatchingKey)
      let flow = BookFlow(core: FakeBookCore(guardedPins([safe])), session: session, store: store)
      await expectFailure(.noMatchingKey) { try join(flow) }
      XCTAssertEqual(store.writes, 0)
    }
  }

  func testGivingUpASetupWithNoUncheckedVaultAsksNothing() async throws {
    let store = MemoryBook(stored)
    try await BookFlow(core: FakeBookCore(bookView([held(.owner)])), session: FakeSession(), store: store)
      .abandon(confirm: {
        XCTFail("must not ask \($0)")
        return false
      })
    XCTAssertEqual(store.book, FakeBookCore.accepted)
  }

  func testAnUncheckedVaultIsDroppedOnlyAfterTheUserAgrees() async throws {
    let core = FakeBookCore(bookView([held(.owner, .provisional)]), changed: bookView())

    let kept = MemoryBook(stored)
    let keeping = BookFlow(core: core, session: FakeSession(), store: kept)
    await expectFailure(.notAvailable) { try await keeping.abandon(confirm: { _ in false }) }
    XCTAssertEqual(kept.writes, 0)

    let dropped = MemoryBook(stored)
    var askedAbout: String?
    try await BookFlow(core: core, session: FakeSession(), store: dropped).abandon(confirm: {
      askedAbout = $0
      return true
    })
    XCTAssertEqual(askedAbout, safe)
    XCTAssertEqual(dropped.book, FakeBookCore.accepted)
  }

  func testABookThatChangedWhileTheUserWasAskedIsLeftAlone() async {
    let core = FakeBookCore(bookView([held(.owner, .provisional)]), changed: bookView())
    let store = MemoryBook(stored)
    let flow = BookFlow(core: core, session: FakeSession(), store: store)

    await expectFailure(.notAvailable) {
      try await flow.abandon(confirm: { _ in
        store.book = Data([7])
        return true
      })
    }
    XCTAssertEqual(store.writes, 0)
  }

  private var replacing: FakeBookCore {
    let other = BookVault(
      pairing: ownerId, role: .owner, state: .provisional,
      pin: VaultPin(
        role: .owner, chainId: pin.chainId, safe: newGuardian, delay: pin.delay, canceller: pin.canceller,
        guardian: pin.guardian, owner: pin.owner),
      legacyKey: false)
    return FakeBookCore(bookView([held(.owner, .provisional)]), changed: bookView([other]))
  }

  private var nextVault: PlannedVault {
    PlannedVault(
      chainId: 11_155_111, owner: owner, guardian: guardianAddress, cooldownSecs: 86_400, expirationSecs: 604_800,
      safe: newGuardian, delay: delayModule, canceller: canceller)
  }

  func testANewVaultThatWouldDropAnUncheckedOneIsPinnedOnlyAfterTheUserAgrees() async throws {
    let store = MemoryBook(stored)
    let flow = BookFlow(core: replacing, session: FakeSession(), store: store)
    var askedAbout: String?
    let agreed = try await flow.agreeToReplace(nextVault, confirm: {
      askedAbout = $0
      return true
    })
    XCTAssertEqual(askedAbout, safe)
    XCTAssertEqual(store.writes, 0)

    try flow.pinOwn(nextVault, agreed: try XCTUnwrap(agreed))
    XCTAssertEqual(store.book, FakeBookCore.accepted)
  }

  func testAnUncheckedVaultTheUserKeepsIsNotReplaced() async throws {
    let store = MemoryBook(stored)
    let flow = BookFlow(core: replacing, session: FakeSession(), store: store)

    let agreed = try await flow.agreeToReplace(nextVault, confirm: { _ in false })

    XCTAssertNil(agreed)
    await expectFailure(.notAvailable) { try flow.pinOwn(nextVault) }
    XCTAssertEqual(store.writes, 0)
  }

  func testANewVaultThatDropsNothingAsksNothing() async throws {
    let flow = BookFlow(core: FakeBookCore(bookView()), session: FakeSession(), store: MemoryBook(stored))

    let agreed = try await flow.agreeToReplace(nextVault, confirm: {
      XCTFail("must not ask \($0)")
      return false
    })

    XCTAssertEqual(agreed?.count, 0)
  }

  func testARefusedTransitionStoresNothing() async {
    let store = MemoryBook(stored)
    let core = FakeBookCore(bookView([held(.owner, .provisional)]), refuse: ["verified"])
    let flow = BookFlow(core: core, session: FakeSession(), store: store)

    await expectFailure(.planMismatch) { try flow.verified(vault, reads: [Data(count: 32)]) }
    XCTAssertEqual(store.writes, 0)
    XCTAssertEqual(store.book, stored)
  }

  func testOnlyAnOwnerPairingThatHoldsAVaultKeepsItsAccount() throws {
    let pending = pairing(Data(repeating: 6, count: 32), .owner, own: owner, peer: newGuardian, account: 5)
    let shown = bookView([held(.owner)], pairings: [pairing(ownerId, .owner, own: owner, peer: guardianAddress), pending])

    let flow = BookFlow(core: FakeBookCore(shown), session: FakeSession(), store: MemoryBook(stored))

    XCTAssertEqual(try flow.ownerAccounts(), [2])
  }

  func testAnAcceptedTransitionStoresExactlyWhatTheCoreReturned() throws {
    let store = MemoryBook(stored)

    try BookFlow(core: FakeBookCore(bookView()), session: FakeSession(), store: store).verified(vault, reads: [])

    XCTAssertEqual(store.book, FakeBookCore.accepted)
  }

  func testMatchingDigitsStoreTheConfirmedBookAndReturnTheTranscriptAsThePairingId() async throws {
    let store = MemoryBook(stored)
    let exchange = FakeExchange()
    exchange.confirmed = Confirmed(record: pairingRecord(ownerId), book: FakeBookCore.accepted)
    let session = FakeSession()
    session.exchange = exchange
    let flow = BookFlow(core: FakeBookCore(bookView()), session: session, store: store)

    try flow.beginMain(wallets: walletList, wallet: 2, label: "This phone", ownerName: "Sam", settings: settings)
    var shown: String?
    let id = try await flow.compare {
      shown = $0
      return true
    }

    XCTAssertEqual(shown, "123456")
    XCTAssertEqual(id, ownerId)
    XCTAssertEqual(exchange.confirmedWith?.matches, true)
    XCTAssertEqual(exchange.confirmedWith?.book, stored)
    XCTAssertEqual(store.book, FakeBookCore.accepted)
    XCTAssertTrue(exchange.closed)
  }

  func testDigitsThatDifferStoreNothing() async throws {
    let store = MemoryBook(stored)
    let flow = BookFlow(core: FakeBookCore(bookView()), session: FakeSession(), store: store)

    try flow.beginMain(wallets: walletList, wallet: 2, label: "This phone", ownerName: "Sam", settings: settings)
    let id = try await flow.compare { _ in false }

    XCTAssertNil(id)
    XCTAssertEqual(store.writes, 0)
  }

  func testAPlanIsStoredOnlyOnceItIsSigned() throws {
    let store = MemoryBook(stored)
    let core = FakeBookCore(bookView())
    let failing = FakeSession()
    failing.signPlanFrames = .failure(Unexpected(name: "refused"))

    XCTAssertThrowsError(try BookFlow(core: core, session: failing, store: store).plan(pairing: ownerId, salt: Data(count: 32)))
    XCTAssertEqual(store.writes, 0)

    let signing = FakeSession()
    signing.signPlanFrames = .success(["frame"])
    let frames = try BookFlow(core: core, session: signing, store: store).plan(pairing: ownerId, salt: Data(count: 32))
    XCTAssertEqual(frames, ["frame"])
    XCTAssertEqual(store.book, FakeBookCore.accepted)
  }

  func testAPlanForAPairingTheBookDoesNotHoldIsRefusedBeforeAnythingIsSigned() async {
    let store = MemoryBook(stored)
    let flow = BookFlow(core: FakeBookCore(bookView()), session: FakeSession(), store: store)

    await expectFailure(.notPaired) { _ = try flow.plan(pairing: guardianId, salt: Data(count: 32)) }
  }

  func testACreatedVaultIsPinnedUnderThePairingWithItsOwnerAndGuardian() throws {
    let other = pairing(successorId, .owner, own: owner, peer: newGuardian)
    let core = FakeBookCore(bookView(pairings: [other, pairing(ownerId, .owner, own: owner, peer: guardianAddress)]))
    let store = MemoryBook(stored)
    let upper = "0x" + String(guardianAddress.dropFirst(2)).uppercased()
    let planned = PlannedVault(
      chainId: 11_155_111, owner: owner, guardian: upper, cooldownSecs: 86_400, expirationSecs: 604_800, safe: safe,
      delay: delayModule, canceller: canceller)

    let session = FakeSession()
    try BookFlow(core: core, session: session, store: store).pinOwn(planned)

    XCTAssertEqual(session.provisionalArgs?.pairing, ownerId)
    XCTAssertEqual(store.book, FakeBookCore.accepted)
  }

  func testACreatedVaultWithNoMatchingPairingIsNotPinned() async {
    let store = MemoryBook(stored)
    let planned = PlannedVault(
      chainId: 11_155_111, owner: owner, guardian: newGuardian, cooldownSecs: 86_400, expirationSecs: 604_800, safe: safe,
      delay: delayModule, canceller: canceller)
    let flow = BookFlow(core: FakeBookCore(bookView()), session: FakeSession(), store: store)

    await expectFailure(.notPaired) { try flow.pinOwn(planned) }
    XCTAssertEqual(store.writes, 0)
  }

  func testForgettingAnOwnedVaultAsksOnceAndNeverForThePassword() async throws {
    let store = MemoryBook(stored)
    var guarding: Bool?
    var authorized = false

    let forgotten = try await BookFlow(core: FakeBookCore(bookView([held(.owner)])), session: FakeSession(), store: store)
      .forgotten(
        vault,
        confirm: {
          guarding = $0
          return true
        },
        authorize: {
          authorized = true
          return true
        })

    XCTAssertTrue(forgotten)
    XCTAssertEqual(guarding, false)
    XCTAssertFalse(authorized)
    XCTAssertEqual(store.book, FakeBookCore.accepted)
  }

  func testForgettingAGuardedVaultNeedsThePasswordAndKeepsThePinWithoutIt() async throws {
    let store = MemoryBook(stored)
    var guarding: Bool?

    let forgotten = try await BookFlow(core: FakeBookCore(guardedView()), session: FakeSession(), store: store)
      .forgotten(
        vault,
        confirm: {
          guarding = $0
          return true
        },
        authorize: { false })

    XCTAssertFalse(forgotten)
    XCTAssertEqual(guarding, true)
    XCTAssertEqual(store.writes, 0)
  }

  func testARecoveredVaultAPairingVouchesForIsPinnedWithoutAsking() async throws {
    let store = MemoryBook(stored)
    let flow = BookFlow(core: FakeBookCore(bookView()), session: FakeSession(), store: store)

    let pinned = try await flow.recovered(found, reads: [], other: guardianAddress, keepSlot: { _ in }) {
      XCTFail("must not ask \($0)")
      return false
    }

    XCTAssertTrue(pinned)
    XCTAssertEqual(store.book, FakeBookCore.accepted)
  }

  func testARecoveredVaultIsPinnedOnlyAfterTheUserVouchesForTheOtherKey() async throws {
    let answer: (Bool) -> RecoveredBook = { RecoveredBook(book: FakeBookCore.accepted, reserveAccountZero: false, pinned: $0) }

    let declined = MemoryBook(stored)
    let decliningSession = FakeSession()
    decliningSession.recoveredBook = answer
    var askedAbout: String?
    let pinnedAfterNo = try await BookFlow(core: FakeBookCore(bookView()), session: decliningSession, store: declined)
      .recovered(found, reads: [], other: guardianAddress, keepSlot: { _ in }) {
        askedAbout = $0
        return false
      }
    XCTAssertFalse(pinnedAfterNo)
    XCTAssertEqual(askedAbout, guardianAddress)
    XCTAssertEqual(declined.writes, 0)

    let accepted = MemoryBook(stored)
    let acceptingSession = FakeSession()
    acceptingSession.recoveredBook = answer
    let pinnedAfterYes = try await BookFlow(core: FakeBookCore(bookView()), session: acceptingSession, store: accepted)
      .recovered(found, reads: [], other: guardianAddress, keepSlot: { _ in }) { _ in true }
    XCTAssertTrue(pinnedAfterYes)
    XCTAssertEqual(acceptingSession.recoveredVouched, [false, true])
    XCTAssertEqual(accepted.book, FakeBookCore.accepted)
  }

  func testARecoveryThatNeedsAccountZeroReservedStoresTheResealedSlotBeforeThePin() async throws {
    let store = MemoryBook(stored)
    let session = FakeSession()
    session.recoveredBook = { _ in RecoveredBook(book: FakeBookCore.accepted, reserveAccountZero: true, pinned: true) }
    session.resealedSlot = Data([9])
    var kept: [Data] = []
    let flow = BookFlow(core: FakeBookCore(bookView()), session: session, store: store)

    let pinned = try await flow.recovered(found, reads: [], other: guardianAddress, keepSlot: { kept.append($0) }) { _ in true }

    XCTAssertTrue(pinned)
    XCTAssertEqual(kept, [Data([9])])
    XCTAssertEqual(session.reservedFor, guardianAddress)
    XCTAssertEqual(store.book, FakeBookCore.accepted)
  }

  func testAGuardianShowsTheCodeOfACheckedVaultItGuards() throws {
    let session = FakeSession()
    let flow = BookFlow(core: FakeBookCore(bookView([held(.guardian)])), session: session, store: MemoryBook(stored))
    XCTAssertEqual(try flow.vaultCode(vault), ["a", "b"])
    XCTAssertEqual(session.vaultCodeBook, stored)
  }

  func testAnOwnerHasNoVaultCode() {
    let flow = BookFlow(core: FakeBookCore(bookView([held(.owner)])), session: FakeSession(), store: MemoryBook(stored))
    XCTAssertThrowsError(try flow.vaultCode(vault)) { e in XCTAssertEqual((e as? PairFailure)?.code, .notAvailable) }
  }

  func testAnOwnerStagesAReplacementWithTheRecordOfThePairingWithTheNewGuardian() throws {
    let successor = pairing(successorId, .owner, own: owner, peer: newGuardian)
    let core = FakeBookCore(
      bookView([held(.owner)], pairings: [pairing(ownerId, .owner, own: owner, peer: guardianAddress), successor]))
    let store = MemoryBook(stored)
    let after = VaultPin(
      role: .owner, chainId: pin.chainId, safe: safe, delay: delayModule, canceller: canceller, guardian: newGuardian, owner: owner)

    try BookFlow(core: core, session: FakeSession(), store: store).stageReplacement(after, safeNonce: "7")

    XCTAssertTrue(core.calls.contains("staged"))
    XCTAssertFalse(core.calls.contains("handingOver"))
    XCTAssertEqual((core.args["staged"]?[3] as? PairingRecord)?.transcript, successorId)
    XCTAssertEqual(store.book, FakeBookCore.accepted)
  }

  func testAnOwnerWithNoPairingForTheNewGuardianStagesNothing() async {
    let store = MemoryBook(stored)
    let after = VaultPin(
      role: .owner, chainId: pin.chainId, safe: safe, delay: delayModule, canceller: canceller, guardian: newGuardian, owner: owner)
    let flow = BookFlow(core: FakeBookCore(bookView([held(.owner)])), session: FakeSession(), store: store)

    await expectFailure(.notPaired) { try flow.stageReplacement(after, safeNonce: "7") }
    XCTAssertEqual(store.writes, 0)
  }

  func testAGuardianStagesTheHandOverOfTheVaultItGuards() throws {
    let core = FakeBookCore(guardedView())
    let after = VaultPin(
      role: .owner, chainId: pin.chainId, safe: safe, delay: delayModule, canceller: canceller, guardian: newGuardian, owner: owner)

    try BookFlow(core: core, session: FakeSession(), store: MemoryBook(stored)).stageReplacement(after, safeNonce: "7")

    XCTAssertTrue(core.calls.contains("handingOver"))
    XCTAssertFalse(core.calls.contains("staged"))
  }

  private var ownReplace: ReplaceOwnData {
    ReplaceOwnData(safe: safe, successor: successorId, owners: [owner, guardianAddress], modules: [delayModule, canceller], safeNonce: "7")
  }

  func testAnOwnerReplacementIsNamedByThePairingWithTheNewGuardianAndNothingElse() throws {
    let successor = pairing(successorId, .owner, own: owner, peer: newGuardian)
    let core = FakeBookCore(
      bookView([held(.owner)], pairings: [pairing(ownerId, .owner, own: owner, peer: guardianAddress), successor]))

    let built = try BookFlow(core: core, session: FakeSession(), store: MemoryBook(stored)).ownReplacement(
      ownReplace, chainId: pin.chainId)

    XCTAssertEqual(built.newGuardian, newGuardian)
    XCTAssertEqual(built.config.guardian, guardianAddress)
    XCTAssertEqual(built.config.owner, owner)
    XCTAssertEqual(built.config.cooldownSecs, settings.cooldownSecs)
    XCTAssertEqual(built.own?.book, stored)
    XCTAssertEqual(built.own?.successor.transcript, successorId)
    XCTAssertNil(built.proposed)
  }

  func testAnOwnerReplacementWithAnUnknownOrGuardianSidePairingIsRefused() async {
    let guardianSide = pairing(successorId, .guardian, own: owner, peer: newGuardian)
    let core = FakeBookCore(
      bookView([held(.owner)], pairings: [pairing(ownerId, .owner, own: owner, peer: guardianAddress), guardianSide]))
    let flow = BookFlow(core: core, session: FakeSession(), store: MemoryBook(stored))

    await expectFailure(.notAvailable) { try flow.ownReplacement(ownReplace, chainId: pin.chainId) }
    let unknown = ReplaceOwnData(
      safe: safe, successor: Data(repeating: 9, count: 32), owners: [], modules: [], safeNonce: "7")
    await expectFailure(.notAvailable) { try flow.ownReplacement(unknown, chainId: pin.chainId) }
  }

  func testAnOwnerReplacementOfAVaultThisPhoneOnlyGuardsOrHasNotCheckedIsRefused() async {
    let both = [
      pairing(ownerId, .owner, own: owner, peer: guardianAddress),
      pairing(successorId, .owner, own: owner, peer: newGuardian),
    ]
    for vault in [held(.guardian), held(.owner, .provisional)] {
      let flow = BookFlow(core: FakeBookCore(bookView([vault], pairings: both)), session: FakeSession(), store: MemoryBook(stored))
      await expectFailure(.notPaired) { try flow.ownReplacement(ownReplace, chainId: pin.chainId) }
    }
  }

  func testAReplacementPairingTakesTheAccountAndTermsOfThePairingThatHoldsTheVault() throws {
    let core = FakeBookCore(
      bookView([held(.owner)], pairings: [pairing(ownerId, .owner, own: owner, peer: guardianAddress, account: 5)]))
    let session = FakeSession()

    try BookFlow(core: core, session: session, store: MemoryBook(stored))
      .beginReplacement(vault, label: "New phone", wallets: FakeLookup([5: 9]))

    XCTAssertEqual(session.begunMain?.wallet, 9)
    XCTAssertEqual(session.begunMain?.wallets, walletList)
    XCTAssertEqual(session.begunMain?.label, "New phone")
    XCTAssertEqual(session.begunMain?.ownerName, "Sam")
    XCTAssertEqual(session.begunMain?.settings, settings)
  }

  func testAReplacementForAnAccountNoWalletHoldsIsRefused() async {
    let core = FakeBookCore(
      bookView([held(.owner)], pairings: [pairing(ownerId, .owner, own: owner, peer: guardianAddress, account: 5)]))
    let flow = BookFlow(core: core, session: FakeSession(), store: MemoryBook(stored))

    await expectFailure(.notAvailable) { try flow.beginReplacement(vault, label: "New phone", wallets: FakeLookup([6: 9])) }
  }

  func testAVaultNotYetCheckedOnChainCannotGetAReplacementGuardian() async {
    let flow = BookFlow(
      core: FakeBookCore(bookView([held(.owner, .provisional)])), session: FakeSession(), store: MemoryBook(stored))

    await expectFailure(.notAvailable) { try flow.beginReplacement(vault, label: "New phone", wallets: FakeLookup([5: 9])) }
  }

  func testAStepWithNoExchangeInProgressIsRefused() async {
    let flow = BookFlow(core: FakeBookCore(bookView()), session: FakeSession(), store: MemoryBook(stored))

    await expectFailure(.notAvailable) { _ = try flow.frames() }
  }
}
