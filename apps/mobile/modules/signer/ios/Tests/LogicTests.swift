import XCTest

@testable import VigilSigner

final class AttemptScheduleTests: XCTestCase {
  func testTheFirstFiveFailuresCostNothing() {
    for failures in 0...5 { XCTAssertEqual(AttemptSchedule.delayAfter(failures), 0, "after \(failures)") }
  }

  func testDelaysEscalateFromTheSixthFailureAndStopAtOneHour() {
    let expected: [(Int, Int64)] = [
      (6, 30_000), (7, 60_000), (8, 300_000), (9, 900_000), (10, 3_600_000), (11, 3_600_000),
      (500, 3_600_000),
    ]
    for (failures, delay) in expected {
      XCTAssertEqual(AttemptSchedule.delayAfter(failures), delay, "after \(failures)")
    }
  }

  func testCountdownShowsMinutesAndSecondsThenHours() {
    XCTAssertEqual(AttemptSchedule.countdown(30_000), "0:30")
    XCTAssertEqual(AttemptSchedule.countdown(299_000), "4:59")
    XCTAssertEqual(AttemptSchedule.countdown(3_600_000), "1:00:00")
    XCTAssertEqual(AttemptSchedule.countdown(1), "0:01")
    XCTAssertEqual(AttemptSchedule.countdown(-5), "0:00")
  }
}

private final class MemoryStore: AttemptStore {
  var record: AttemptRecord?
  var writes = 0
  func read() -> AttemptRecord? { record }
  func write(_ record: AttemptRecord) {
    self.record = record
    writes += 1
  }
}

private final class FakeClock: BootClock {
  var now: Int64 = 0
  var boot = "boot-1"
  func elapsedMillis() -> Int64 { now }
  func bootId() -> String { boot }
}

final class AttemptCounterTests: XCTestCase {
  private let store = MemoryStore()
  private let clock = FakeClock()
  private var counter: AttemptCounter!

  override func setUp() {
    counter = AttemptCounter(store: store, clock: clock)
    try? counter.initialize()
  }

  func testAMissingRecordIsLockedOutAtTheLongestDelay() {
    let missing = AttemptCounter(store: MemoryStore(), clock: clock)
    XCTAssertEqual(missing.gate(), .lockedOut(remainingMillis: AttemptSchedule.maxDelayMillis))
    XCTAssertThrowsError(try missing.begin())
  }

  func testProvisioningCreatesARecordThatLeavesTheGateOpen() throws {
    let fresh = AttemptCounter(store: MemoryStore(), clock: clock)
    try fresh.initialize()
    XCTAssertEqual(fresh.gate(), .open)
    XCTAssertEqual(fresh.failedAttempts, 0)
  }

  func testAnAttemptThatCannotBePersistedDoesNotRun() {
    final class FailingStore: AttemptStore {
      func read() -> AttemptRecord? { AttemptRecord(attempts: 0, startedAtMillis: 0, bootId: "boot-1") }
      func write(_ record: AttemptRecord) throws { throw AttemptStoreError() }
    }
    let counter = AttemptCounter(store: FailingStore(), clock: clock)
    XCTAssertThrowsError(try counter.begin())
  }

  func testAPadIsToldAboutAWaitAndAboutAnAttemptThatCouldNotBeRecorded() throws {
    final class FailingStore: AttemptStore {
      func read() -> AttemptRecord? { AttemptRecord(attempts: 0, startedAtMillis: 0, bootId: "boot-1") }
      func write(_ record: AttemptRecord) throws { throw AttemptStoreError() }
    }
    XCTAssertEqual(
      AttemptCounter(store: FailingStore(), clock: clock).beginForPad(),
      .rejected(message: Copy.unlockFailed))
    XCTAssertNil(counter.beginForPad())
    try fail(5)
    XCTAssertEqual(counter.beginForPad(), .lockedOut)
  }

  // Waits out any delay first, as a user would, then fails one second after the attempt starts.
  private func fail(_ times: Int) throws {
    for _ in 0..<times {
      if case let .lockedOut(remaining) = counter.gate() { clock.now += remaining }
      try counter.begin()
      clock.now += 1_000
    }
  }

  func testAnAttemptIsPersistedBeforeItCanRun() throws {
    try counter.begin()
    XCTAssertEqual(store.record?.attempts, 1)
  }

  func testFiveFailuresLeaveTheGateOpenAndTheSixthClosesItForThirtySeconds() throws {
    try fail(5)
    XCTAssertEqual(counter.gate(), .open)
    try fail(1)
    XCTAssertEqual(counter.gate(), .lockedOut(remainingMillis: 29_000))
  }

  func testALockedOutAttemptIsRefusedAndNotCounted() throws {
    try fail(6)
    let writes = store.writes
    XCTAssertThrowsError(try counter.begin()) { XCTAssertTrue($0 is LockedOutError) }
    XCTAssertEqual(store.writes, writes)
    XCTAssertEqual(counter.failedAttempts, 6)
  }

  func testTheGateReopensOnceTheDelayHasPassed() throws {
    try fail(6)
    clock.now += 29_000
    XCTAssertEqual(counter.gate(), .open)
  }

  func testARebootRestartsTheCurrentDelayInFull() throws {
    try fail(7)
    clock.now = 10_000_000
    clock.boot = "boot-2"
    XCTAssertEqual(counter.gate(), .lockedOut(remainingMillis: 60_000))
  }

  func testAClockThatRunsBackwardsCannotShortenTheWait() throws {
    try fail(6)
    clock.now = 0
    if case .open = counter.gate() { XCTFail("still locked out") }
  }

  func testACorrectPinResetsTheCounterAndNothingIsEverErased() throws {
    try fail(9)
    clock.now += 900_000
    try counter.begin()
    counter.succeeded()
    XCTAssertEqual(counter.failedAttempts, 0)
    XCTAssertEqual(counter.gate(), .open)
  }

  func testAProcessKilledMidAttemptStillCounts() throws {
    try fail(5)
    try counter.begin()
    XCTAssertEqual(AttemptCounter(store: store, clock: clock).failedAttempts, 6)
  }
}

final class PinRulesTests: XCTestCase {
  private func digits(_ text: String) -> PinCheck { PinRules.check(.digits, Array(text.utf8)) }
  private func passcode(_ text: String) -> PinCheck { PinRules.check(.passcode, Array(text.utf8)) }

  func testAPlainSixDigitPinIsValid() { XCTAssertEqual(digits("482915"), .valid) }

  func testWeakPinsAreRefused() {
    for pin in ["111111", "000000", "123456", "234567", "654321", "987654", "123123", "121212", "112233", "445566"] {
      XCTAssertEqual(digits(pin), .weak, pin)
    }
  }

  func testNearMissesOfTheWeakShapesAreAccepted() {
    for pin in ["123457", "112234", "123124", "135792"] { XCTAssertEqual(digits(pin), .valid, pin) }
  }

  func testWrongLengthOrNonDigitsAreNotAPin() {
    for pin in ["12345", "1234567", "12345a", ""] { XCTAssertEqual(digits(pin), .badCharacters, pin) }
  }

  func testPasscodesNeedEightToSixtyFourPrintableAsciiCharacters() {
    XCTAssertEqual(passcode("correct horse 9!"), .valid)
    XCTAssertEqual(passcode("short1!"), .tooShort)
    XCTAssertEqual(passcode(String(repeating: "a", count: 64)), .valid)
    XCTAssertEqual(passcode(String(repeating: "a", count: 65)), .badCharacters)
    XCTAssertEqual(passcode("pass\u{00e9}word1"), .badCharacters)
    XCTAssertEqual(passcode("tab\tseparated"), .badCharacters)
  }
}

final class HoldGestureTests: XCTestCase {
  private let hold = HoldGesture()

  func testCompletesOnlyAfterTheFullHold() {
    hold.press(1_000)
    XCTAssertFalse(hold.completed(2_199))
    XCTAssertTrue(hold.completed(2_200))
  }

  func testCompletionIsReportedOnce() {
    hold.press(0)
    XCTAssertTrue(hold.completed(1_200))
    XCTAssertFalse(hold.completed(1_300))
  }

  func testAnEarlyReleaseAbandonsTheHold() {
    hold.press(0)
    hold.release()
    XCTAssertFalse(hold.completed(5_000))
    XCTAssertEqual(hold.progress(5_000), 0)
  }

  func testProgressIsAFractionOfTheDuration() {
    hold.press(100)
    XCTAssertEqual(hold.progress(700), 0.5, accuracy: 0.001)
    XCTAssertEqual(hold.progress(9_000), 1)
  }
}

final class ReasonCodeTests: XCTestCase {
  func testVariantsMapToTheirWireNames() {
    XCTAssertEqual(ReasonCode.wireName("EthSignUnsupported"), "eth_sign_unsupported")
    XCTAssertEqual(ReasonCode.wireName("Eip7702NotAllowed"), "eip7702_not_allowed")
    XCTAssertEqual(ReasonCode.wireName("hackFlagRed"), "hack_flag_red")
    XCTAssertEqual(ReasonCode.wireName("SimulationReverted"), "simulation_reverted")
  }

  func testOnlyCodesTheAppRaisesMayBePassedIn() {
    XCTAssertTrue(ReasonCode.clientRaised.contains("sources_disagree"))
    XCTAssertTrue(ReasonCode.clientRaised.contains("spender_is_eoa"))
    XCTAssertTrue(ReasonCode.clientRaised.contains("intent_changed"))
    XCTAssertTrue(ReasonCode.clientRaised.contains("implementation_changed"))
    XCTAssertFalse(ReasonCode.clientRaised.contains("unlimited_approval"))
    XCTAssertFalse(ReasonCode.clientRaised.contains("hack_flag_red"))
  }
}

final class PinPadGateTests: XCTestCase {
  private let texts = PinPadConfig.Texts(title: "t", subtitle: "s")
  private let locked: () -> AttemptGate = { .lockedOut(remainingMillis: 3_600_000) }

  func testAPadThatChecksAnExistingPinWaitsOutTheLockout() {
    let config = PinPadConfig(digits: texts, passcode: texts)
    XCTAssertEqual(config.gate(locked)(), .lockedOut(remainingMillis: 3_600_000))
  }

  // A fresh install has no attempt record, which reads as locked out; choosing the first PIN
  // must still be possible.
  func testAPadThatChoosesANewSecretIsNeverLockedOut() {
    var config = PinPadConfig(digits: texts, passcode: texts)
    config.countsAttempts = false
    XCTAssertEqual(config.gate(locked)(), .open)
  }
}
