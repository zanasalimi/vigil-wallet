import XCTest

@testable import VigilSigner

private final class MemoryFiles: SlotFiles {
  var files: [VaultStorage.Name: Data] = [
    .slotA: Data(repeating: 1, count: 8), .slotB: Data(repeating: 2, count: 8),
    .storeA: Data(repeating: 3, count: 8), .storeB: Data(repeating: 4, count: 8),
  ]

  func slots() throws -> (a: Data, b: Data) {
    guard let a = files[.slotA], let b = files[.slotB] else { throw SignerError.notProvisioned }
    return (a, b)
  }

  func update(_ changes: [VaultStorage.Name: Data]) throws {
    for (name, data) in changes { files[name] = data }
  }
}

private final class MemoryStore: AttemptStore {
  var state: Data?
  func read() -> Data? { state }
  func write(_ state: Data) { self.state = state }
}

private final class FixedClock: BootClock {
  func now() -> AttemptClock { AttemptClock(wallSecs: 1_700_000_000, bootId: 1, uptimeSecs: 1) }
}

private final class NoHardware: HardwareDevice {
  func derive(slot: SlotLetter, input: Data) throws -> Data { throw HardwareFailure(code: .unavailable) }
}

private final class FakeSession: PasswordSession {
  let letter: SlotLetter
  var onChange: (Data, Data) throws -> Data = { _, _ in throw KeyFailure(code: .internal) }
  var onSealOther: () throws -> SealedPersona = { throw KeyFailure(code: .internal) }
  var onClearOther: () throws -> SealedPersona = { throw KeyFailure(code: .internal) }
  private(set) var closed = false
  /// The current password each call was given, as text, or nil when none was.
  private(set) var currents: [String?] = []

  init(_ letter: SlotLetter) { self.letter = letter }

  func slot() -> SlotLetter { letter }
  func changePassword(current: Data?, newPassword: Data, otherSlot: Data, hardware: HardwareDevice) throws -> Data {
    currents.append(current.map { String(decoding: $0, as: UTF8.self) })
    return try onChange(newPassword, otherSlot)
  }
  func sealOther(current: Data?, newPassword: Data, presenceKey: Data?, hardware: HardwareDevice) throws
    -> SealedPersona
  {
    currents.append(current.map { String(decoding: $0, as: UTF8.self) })
    return try onSealOther()
  }
  func clearOther(current: Data, hardware: HardwareDevice) throws -> SealedPersona {
    currents.append(String(decoding: current, as: UTF8.self))
    return try onClearOther()
  }
  func lock() { closed = true }
}

/// "real one!!" and the old PIN "123456" open slot A, "other one!!" opens slot B and "broken!!!!"
/// fails in the hardware. The core accepts a new password of ten bytes or more.
private final class FakeCore {
  private(set) var unlocks = 0
  private(set) var opened: [FakeSession] = []

  func open(_ password: Data) throws -> PasswordSession {
    unlocks += 1
    let session: FakeSession
    switch String(decoding: password, as: UTF8.self) {
    case "real one!!", "123456": session = FakeSession(.a)
    case "other one!!": session = FakeSession(.b)
    case "broken!!!!": throw UnlockFailure(code: .hardware)
    default: throw UnlockFailure(code: .wrongPassword)
    }
    opened.append(session)
    return session
  }

  func settable(_ password: Data) throws -> Bool { password.count >= 10 }
}

final class PasswordFlowsTests: XCTestCase {
  private let files = MemoryFiles()
  private let store = MemoryStore()
  private let attemptCore = ModelAttemptCore()
  private lazy var counter = AttemptCounter(store: store, core: attemptCore, clock: FixedClock())
  private lazy var flows = PasswordFlows(files: files, counter: counter, hardware: NoHardware())
  private let core = FakeCore()

  override func setUpWithError() throws { try counter.initialize() }

  private func bytes(_ text: String) -> Data { Data(text.utf8) }

  private var failures: Int { Int(attemptCore.failures(store.state ?? Data())) }

  private func unlock(_ text: String) -> PasswordUnlock {
    flows.unlock(bytes(text), open: { password, _, _ in try core.open(password) }, settable: core.settable)
  }

  private func unlock(_ password: Data) -> PasswordUnlock {
    flows.unlock(password, open: { password, _, _ in try core.open(password) }, settable: core.settable)
  }

  private func refused(_ result: PasswordUnlock) -> SecretOutcome? {
    if case let .refused(outcome) = result { return outcome }
    return nil
  }

  func testASecondPasswordFromSlotAReplacesSlotBAndItsStoreOnly() {
    let session = FakeSession(.a)
    session.onSealOther = { SealedPersona(slot: Data(repeating: 5, count: 8), store: Data(repeating: 6, count: 8)) }
    XCTAssertEqual(flows.sealOther(session, current: bytes("real one!!"), newPassword: bytes("second one!"), presenceKey: nil, settable: core.settable), .done)
    XCTAssertEqual(files.files[.slotA], Data(repeating: 1, count: 8))
    XCTAssertEqual(files.files[.slotB], Data(repeating: 5, count: 8))
    XCTAssertEqual(files.files[.storeA], Data(repeating: 3, count: 8))
    XCTAssertEqual(files.files[.storeB], Data(repeating: 6, count: 8))
  }

  func testASecondPasswordFromSlotBDoesTheSameWorkOnSlotA() {
    let session = FakeSession(.b)
    session.onSealOther = { SealedPersona(slot: Data(repeating: 5, count: 8), store: Data(repeating: 6, count: 8)) }
    XCTAssertEqual(flows.sealOther(session, current: bytes("real one!!"), newPassword: bytes("second one!"), presenceKey: nil, settable: core.settable), .done)
    XCTAssertEqual(files.files[.slotA], Data(repeating: 5, count: 8))
    XCTAssertEqual(files.files[.slotB], Data(repeating: 2, count: 8))
    XCTAssertEqual(files.files[.storeA], Data(repeating: 6, count: 8))
    XCTAssertEqual(files.files[.storeB], Data(repeating: 4, count: 8))
  }

  func testASecondPasswordEqualToThisOneAsksForADifferentOneAndWritesNothing() {
    let before = files.files
    let session = FakeSession(.a)
    session.onSealOther = { throw KeyFailure(code: .passwordsEqual) }
    XCTAssertEqual(
      flows.sealOther(session, current: bytes("real one!!"), newPassword: bytes("real one!!!"), presenceKey: nil, settable: core.settable),
      .differentRequired)
    XCTAssertEqual(files.files, before)
  }

  func testASecondPasswordTheCoreWillNotSetIsWeakAndNeverReachesTheSession() {
    var called = false
    let session = FakeSession(.a)
    session.onSealOther = {
      called = true
      return SealedPersona(slot: Data(), store: Data())
    }
    XCTAssertEqual(flows.sealOther(session, current: bytes("real one!!"), newPassword: bytes("password1234"), presenceKey: nil, settable: { _ in false }), .weak)
    XCTAssertFalse(called)
  }

  func testACoreThatCannotJudgeThePasswordSetsNothing() {
    let session = FakeSession(.a)
    session.onSealOther = { SealedPersona(slot: Data(), store: Data()) }
    let unavailable: (Data) throws -> Bool = { _ in throw KeyFailure(code: .notAvailable) }
    XCTAssertEqual(flows.sealOther(session, current: bytes("real one!!"), newPassword: bytes("second one!"), presenceKey: nil, settable: unavailable), .weak)
  }

  func testRemovingTheSecondPasswordResealsTheOtherSlot() {
    let session = FakeSession(.b)
    session.onClearOther = { SealedPersona(slot: Data(repeating: 7, count: 8), store: Data(repeating: 8, count: 8)) }
    XCTAssertEqual(flows.clearOther(session, current: bytes("real one!!")), .done)
    XCTAssertEqual(session.currents, ["real one!!"])
    XCTAssertEqual(files.files[.slotA], Data(repeating: 7, count: 8))
    XCTAssertEqual(files.files[.storeA], Data(repeating: 8, count: 8))
    XCTAssertEqual(files.files[.slotB], Data(repeating: 2, count: 8))
  }

  func testAPasswordChangeResealsThisSlotAgainstTheOtherOne() {
    var other: Data?
    let session = FakeSession(.a)
    session.onChange = { _, slot in
      other = slot
      return Data(repeating: 9, count: 8)
    }
    XCTAssertEqual(flows.change(session, current: bytes("real one!!"), newPassword: bytes("new password"), settable: core.settable), .done)
    XCTAssertEqual(other, Data(repeating: 2, count: 8))
    XCTAssertEqual(files.files[.slotA], Data(repeating: 9, count: 8))
    XCTAssertEqual(failures, 0)
    XCTAssertEqual(session.currents, ["real one!!"])
  }

  func testASessionAnOldPinOpenedChangesItsPasswordWithNoCurrentOne() {
    let session = FakeSession(.a)
    session.onChange = { _, _ in Data(repeating: 9, count: 8) }
    XCTAssertEqual(flows.change(session, current: nil, newPassword: bytes("new password"), settable: core.settable), .done)
    XCTAssertEqual(session.currents, [nil])
  }

  func testANewPasswordThatOpensTheOtherSlotAsksForADifferentOne() {
    let session = FakeSession(.a)
    session.onChange = { _, _ in throw KeyFailure(code: .passwordsEqual) }
    XCTAssertEqual(flows.change(session, current: bytes("real one!!"), newPassword: bytes("other one!!"), settable: core.settable), .differentRequired)
    XCTAssertEqual(files.files[.slotA], Data(repeating: 1, count: 8))
  }

  func testAWeakNewPasswordIsRefusedBeforeTheSessionSeesIt() {
    let session = FakeSession(.a)
    var called = false
    session.onChange = { _, _ in
      called = true
      return Data()
    }
    XCTAssertEqual(flows.change(session, current: bytes("real one!!"), newPassword: bytes("short"), settable: core.settable), .weak)
    XCTAssertFalse(called)
  }

  func testAPasswordUnlockOpensTheSlotItBelongsToAndResetsTheCounter() {
    for _ in 0..<3 { try? counter.begin() }
    XCTAssertEqual(failures, 3)
    guard case let .opened(session, mustSet) = unlock("other one!!") else { return XCTFail("not opened") }
    XCTAssertEqual(session.slot(), .b)
    XCTAssertFalse(mustSet)
    XCTAssertEqual(failures, 0)
    XCTAssertFalse(counter.passwordRequired())
  }

  func testAnOldPinStillOpensItsSlotAndAsksForAPasswordToBeSet() {
    guard case let .opened(session, mustSet) = unlock("123456") else { return XCTFail("not opened") }
    XCTAssertEqual(session.slot(), .a)
    XCTAssertTrue(mustSet)
  }

  func testAWrongPasswordIsCountedBeforeTheCoreRuns() {
    var seen = -1
    let result = flows.unlock(
      bytes("nope nope!"),
      open: { _, _, _ in
        seen = self.failures
        throw UnlockFailure(code: .wrongPassword)
      }, settable: core.settable)
    XCTAssertEqual(refused(result), .wrong(triesLeft: nil))
    XCTAssertEqual(seen, 1)
  }

  func testTheTenthWrongPasswordLocksTheEntryAndTheNextOneIsNotTried() {
    for _ in 0..<9 { _ = unlock("nope nope!") }
    XCTAssertEqual(refused(unlock("nope nope!")), .lockedOut(remainingMillis: 30_000))
    let tries = core.unlocks
    XCTAssertEqual(refused(unlock("real one!!")), .lockedOut(remainingMillis: 30_000))
    XCTAssertEqual(core.unlocks, tries)
  }

  func testTheNinthWrongPasswordSaysOneTryIsLeft() {
    for _ in 0..<8 { _ = unlock("nope nope!") }
    XCTAssertEqual(refused(unlock("nope nope!")), .wrong(triesLeft: 1))
  }

  func testEmptyOrOversizedInputCostsNoAttempt() {
    XCTAssertEqual(refused(unlock(Data())), .wrong(triesLeft: nil))
    XCTAssertEqual(refused(unlock(Data(repeating: 97, count: 257))), .wrong(triesLeft: nil))
    XCTAssertEqual(core.unlocks, 0)
    XCTAssertEqual(failures, 0)
  }

  func testAHardwareFailureIsNotAWrongPassword() {
    XCTAssertEqual(refused(unlock("broken!!!!")), .failed)
  }

  func testCheckingTheCurrentPasswordAcceptsOnlyTheOpenSlotsOwn() {
    XCTAssertEqual(flows.verify(bytes("real one!!"), expected: .a, open: { password, _, _ in try core.open(password) }), .done)
    XCTAssertEqual(flows.verify(bytes("other one!!"), expected: .a, open: { password, _, _ in try core.open(password) }), .wrong(triesLeft: nil))
    XCTAssertTrue(core.opened.allSatisfy(\.closed))
  }
}
