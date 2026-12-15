import XCTest

@testable import VigilSigner

final class AttemptScheduleTests: XCTestCase {
  func testTheFirstTenAttemptsAreFree() {
    for failures in 0...9 { XCTAssertEqual(AttemptSchedule.delayAfter(failures), 0, "after \(failures)") }
  }

  func testDelaysEscalateFromTheTenthFailureAndStopAtOneHour() {
    let expected: [(Int, Int64)] = [
      (10, 30_000), (11, 60_000), (12, 300_000), (13, 900_000), (14, 3_600_000), (15, 3_600_000),
      (500, 3_600_000),
    ]
    for (failures, delay) in expected {
      XCTAssertEqual(AttemptSchedule.delayAfter(failures), delay, "after \(failures)")
    }
  }

  func testTheTriesLeftAreToldFromTheEighthFailureUntilTheWaitStarts() {
    for failures in 0...7 { XCTAssertNil(AttemptSchedule.triesLeftBeforeWait(failures), "after \(failures)") }
    XCTAssertEqual(AttemptSchedule.triesLeftBeforeWait(8), 2)
    XCTAssertEqual(AttemptSchedule.triesLeftBeforeWait(9), 1)
    XCTAssertNil(AttemptSchedule.triesLeftBeforeWait(10))
    XCTAssertNil(AttemptSchedule.triesLeftBeforeWait(14))
  }

  func testCountdownShowsMinutesAndSecondsThenHours() {
    XCTAssertEqual(AttemptSchedule.countdown(30_000), "0:30")
    XCTAssertEqual(AttemptSchedule.countdown(299_000), "4:59")
    XCTAssertEqual(AttemptSchedule.countdown(3_600_000), "1:00:00")
    XCTAssertEqual(AttemptSchedule.countdown(1), "0:01")
    XCTAssertEqual(AttemptSchedule.countdown(-5), "0:00")
  }

  func testAWaitThatHasStartedOutranksEveryOtherAnswer() {
    let waiting = AttemptGate.lockedOut(remainingMillis: 30_000)
    XCTAssertEqual(entryVerdict(waiting, wrongPassword: true, failedAttempts: 10), .lockedOut(remainingMillis: 30_000))
    XCTAssertEqual(entryVerdict(waiting, wrongPassword: false, failedAttempts: 10), .lockedOut(remainingMillis: 30_000))
  }

  func testWithoutAWaitAWrongPasswordSaysHowManyTriesAreLeftOnceItIsClose() {
    XCTAssertEqual(entryVerdict(.open, wrongPassword: true, failedAttempts: 1), .wrong(triesLeft: nil))
    XCTAssertEqual(entryVerdict(.open, wrongPassword: true, failedAttempts: 8), .wrong(triesLeft: 2))
    XCTAssertEqual(entryVerdict(.open, wrongPassword: true, failedAttempts: 9), .wrong(triesLeft: 1))
    XCTAssertEqual(entryVerdict(.open, wrongPassword: false, failedAttempts: 2), .failed)
  }
}

private final class MemoryStore: AttemptStore {
  var record: AttemptRecord?
  var writes = 0
  init(_ record: AttemptRecord? = nil) { self.record = record }
  func read() -> AttemptRecord? { record }
  func write(_ record: AttemptRecord) {
    self.record = record
    writes += 1
  }
}

private final class FakeClock: BootClock {
  var now: Int64 = 0
  var boot = "boot-1"
  var wall: Int64 = 1_700_000_000_000
  func elapsedMillis() -> Int64 { now }
  func bootId() -> String { boot }
  func wallMillis() -> Int64 { wall }
}

final class AttemptCounterTests: XCTestCase {
  private let store = MemoryStore(AttemptRecord(attempts: 0, startedAtMillis: 0, bootId: "boot-1"))
  private let clock = FakeClock()
  private lazy var counter = AttemptCounter(store: store, clock: clock)

  // Waits out any delay first, as a user would, then fails one second after the attempt starts.
  private func fail(_ times: Int) throws {
    for _ in 0..<times {
      if case let .lockedOut(remaining) = counter.gate() { clock.now += remaining }
      try counter.begin()
      clock.now += 1_000
    }
  }

  func testAMissingRecordIsLockedOutAtTheLongestDelay() {
    let missing = AttemptCounter(store: MemoryStore(), clock: clock)
    XCTAssertEqual(missing.gate(), .lockedOut(remainingMillis: AttemptSchedule.maxDelayMillis))
    XCTAssertThrowsError(try missing.begin()) { XCTAssertTrue($0 is LockedOutError) }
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
    XCTAssertThrowsError(try AttemptCounter(store: FailingStore(), clock: clock).begin())
  }

  func testAnAttemptIsPersistedBeforeItCanRun() throws {
    try counter.begin()
    XCTAssertEqual(store.record?.attempts, 1)
  }

  func testNineFailuresLeaveTheGateOpenAndTheTenthClosesItForThirtySeconds() throws {
    try fail(9)
    XCTAssertEqual(counter.gate(), .open)
    try fail(1)
    XCTAssertEqual(counter.gate(), .lockedOut(remainingMillis: 29_000))
  }

  func testALockedOutAttemptIsRefusedAndNotCounted() throws {
    try fail(10)
    let writes = store.writes
    XCTAssertThrowsError(try counter.begin()) { XCTAssertTrue($0 is LockedOutError) }
    XCTAssertEqual(store.writes, writes)
    XCTAssertEqual(counter.failedAttempts, 10)
  }

  func testTheGateReopensOnceTheDelayHasPassed() throws {
    try fail(10)
    clock.now += 29_000
    XCTAssertEqual(counter.gate(), .open)
  }

  func testARebootRestartsTheCurrentDelayInFull() throws {
    try fail(11)
    clock.now = 10_000_000
    clock.boot = "boot-2"
    XCTAssertEqual(counter.gate(), .lockedOut(remainingMillis: 60_000))
  }

  func testAClockThatRunsBackwardsCannotShortenTheWait() throws {
    try fail(10)
    clock.now = 0
    if case .open = counter.gate() { XCTFail("still locked out") }
  }

  func testACorrectPasswordResetsTheCounterAndNothingIsEverErased() throws {
    try fail(13)
    clock.now += 900_000
    try counter.begin()
    counter.passwordSucceeded()
    XCTAssertEqual(counter.failedAttempts, 0)
    XCTAssertEqual(counter.gate(), .open)
  }

  func testAProcessKilledMidAttemptStillCounts() throws {
    try fail(5)
    try counter.begin()
    XCTAssertEqual(AttemptCounter(store: store, clock: clock).failedAttempts, 6)
  }

  func testABiometricUnlockResetsTheCounterToo() throws {
    try fail(3)
    counter.biometricSucceeded()
    XCTAssertEqual(counter.failedAttempts, 0)
  }
}

private let hour: Int64 = 3_600_000

final class PasswordRequiredTests: XCTestCase {
  private let store = MemoryStore()
  private let clock = FakeClock()
  private var counter: AttemptCounter!

  override func setUpWithError() throws {
    clock.now = 5_000
    counter = AttemptCounter(store: store, clock: clock)
    try counter.initialize()
  }

  func testAFreshlyProvisionedWalletHasJustHadItsPasswordSet() {
    XCTAssertFalse(counter.passwordRequired())
  }

  func testNoRecordOrAnUnstampedRecordAsksForThePassword() {
    XCTAssertTrue(AttemptCounter(store: MemoryStore(), clock: clock).passwordRequired())
    let unstamped = MemoryStore(AttemptRecord(attempts: 0, startedAtMillis: 0, bootId: "boot-1"))
    XCTAssertTrue(AttemptCounter(store: unstamped, clock: clock).passwordRequired())
  }

  func testARestartAsksForThePassword() {
    clock.boot = "boot-2"
    clock.now = 1_000
    XCTAssertTrue(counter.passwordRequired())
  }

  func testSeventyTwoHoursOnTheBootClockAskForThePassword() {
    clock.now += 72 * hour - 1
    XCTAssertFalse(counter.passwordRequired())
    clock.now += 1
    XCTAssertTrue(counter.passwordRequired())
  }

  func testSeventyTwoHoursOnTheWallClockAskForThePasswordEvenIfTheBootClockDisagrees() {
    clock.wall += 72 * hour
    XCTAssertTrue(counter.passwordRequired())
  }

  func testAWallClockMovedBackDoesNotExtendTheTime() {
    clock.wall -= 100 * hour
    clock.now += 72 * hour
    XCTAssertTrue(counter.passwordRequired())
  }

  func testFiveFailedBiometricTriesAskForThePasswordAndASuccessForgivesFewer() {
    for _ in 0..<4 { counter.biometricFailed() }
    XCTAssertFalse(counter.passwordRequired())
    counter.biometricSucceeded()
    for _ in 0..<4 { counter.biometricFailed() }
    XCTAssertFalse(counter.passwordRequired())
    counter.biometricFailed()
    XCTAssertTrue(counter.passwordRequired())
  }

  func testABiometricUnlockDoesNotRestartTheSeventyTwoHours() {
    clock.now += 71 * hour
    counter.biometricSucceeded()
    clock.now += hour
    XCTAssertTrue(counter.passwordRequired())
  }

  func testAPasswordUnlockClearsEveryReason() throws {
    clock.now += 80 * hour
    for _ in 0..<5 { counter.biometricFailed() }
    try counter.begin()
    counter.passwordSucceeded()
    XCTAssertFalse(counter.passwordRequired())
  }

  func testACountedCheckThatIsNotThePasswordClearsTheCountAndKeepsTheRest() throws {
    counter.biometricFailed()
    try counter.begin()
    counter.cleared()
    XCTAssertEqual(store.record?.attempts, 0)
    XCTAssertEqual(store.record?.biometricFailures, 1)
    XCTAssertEqual(store.record?.passwordAt?.elapsedMillis, 5_000)
  }

  func testWrongAttemptsKeepTheStampAndTheBiometricCount() throws {
    counter.biometricFailed()
    try counter.begin()
    XCTAssertEqual(store.record?.biometricFailures, 1)
    XCTAssertEqual(store.record?.passwordAt?.elapsedMillis, 5_000)
  }
}

final class PasswordRulesTests: XCTestCase {
  private func check(_ text: String, settable: Bool = true) -> PasswordCheck {
    PasswordRules.check(text, settable: settable)
  }

  func testCharactersAreCountedAsCodePoints() {
    XCTAssertEqual(PasswordRules.characters("ab\u{1F512}c"), 4)
    // A precomposed and a decomposed é are different code point counts; the core normalises.
    XCTAssertEqual(PasswordRules.characters("e\u{0301}"), 2)
  }

  func testTheLengthRuleNeedsTenToSixtyFourCharacters() {
    XCTAssertFalse(check(String(repeating: "a", count: 9)).longEnough)
    XCTAssertTrue(check(String(repeating: "a", count: 10)).longEnough)
    XCTAssertTrue(check(String(repeating: "a", count: 64)).longEnough)
    XCTAssertFalse(check(String(repeating: "a", count: 65)).longEnough)
  }

  func testTheCommonRuleFollowsTheCoresAnswer() {
    XCTAssertTrue(check("correct horse", settable: true).notCommon)
    XCTAssertFalse(check("password1234", settable: false).notCommon)
  }

  func testAPasswordIsAcceptableOnlyWhenBothRulesAreMet() {
    XCTAssertTrue(check("correct horse").acceptable)
    XCTAssertFalse(check("short").acceptable)
    XCTAssertFalse(check("password1234", settable: false).acceptable)
  }

  func testTooShortComesFirstThenARefusedPasswordReadsWeak() {
    XCTAssertEqual(check("abc").strength, .tooShort)
    XCTAssertEqual(check("abc", settable: false).strength, .tooShort)
    XCTAssertEqual(check("password1234", settable: false).strength, .weak)
  }

  func testAcceptedPasswordsAreGradedByHowHardTheyAreToGuess() {
    XCTAssertEqual(check("abcdefghij").strength, .weak)
    XCTAssertEqual(check("abcdefghijkl").strength, .okay)
    XCTAssertEqual(check("abcde12345").strength, .okay)
    XCTAssertEqual(check("abcdefghijklmno").strength, .strong)
    XCTAssertEqual(check("Abcdef123456").strength, .strong)
  }

  func testLettersOutsideAsciiCountAsAWideAlphabet() {
    XCTAssertEqual(check("رمزعبورمنن").strength, .okay)
    XCTAssertEqual(check("رمزعبورمنخیلی").strength, .strong)
  }
}

final class SecretStageTests: XCTestCase {
  private let stage = SecretStage()
  private func bytes(_ text: String) -> Data { Data(text.utf8) }

  func testNothingConfirmedMeansNothingToTake() {
    stage.stage(.new, bytes("correct horse"))
    XCTAssertNil(stage.take(.new))
  }

  func testAMatchingConfirmationLetsTheSameKindBeTakenOnce() {
    stage.stage(.new, bytes("correct horse"))
    var repeated = bytes("correct horse")
    XCTAssertEqual(stage.confirm(&repeated), .matched(.new))
    XCTAssertEqual(stage.take(.new), bytes("correct horse"))
    XCTAssertNil(stage.take(.new))
  }

  func testAConfirmedSecretIsNotHandedToAnotherPurpose() {
    stage.stage(.second, bytes("correct horse"))
    var repeated = bytes("correct horse")
    _ = stage.confirm(&repeated)
    XCTAssertNil(stage.take(.new))
    XCTAssertNil(stage.take(.change))
  }

  func testAMismatchKeepsTheFirstEntrySoTheRepeatCanBeTypedAgain() {
    stage.stage(.new, bytes("correct horse"))
    var wrong = bytes("correct house")
    XCTAssertEqual(stage.confirm(&wrong), .mismatch)
    var right = bytes("correct horse")
    XCTAssertEqual(stage.confirm(&right), .matched(.new))
  }

  func testConfirmingWithNothingStagedSaysSo() {
    var repeated = bytes("x")
    XCTAssertEqual(stage.confirm(&repeated), .nothingStaged)
  }

  func testTheRepeatIsWipedWhateverTheAnswer() {
    stage.stage(.new, bytes("correct horse"))
    var repeated = bytes("correct house")
    _ = stage.confirm(&repeated)
    XCTAssertTrue(repeated.isEmpty)
  }

  func testStagingAgainReplacesThePreviousSecret() {
    stage.stage(.new, bytes("first one!!"))
    stage.stage(.change, bytes("second one"))
    XCTAssertEqual(stage.kind, .change)
  }

  func testClearingForgetsTheHeldSecret() {
    stage.stage(.new, bytes("correct horse"))
    stage.clear()
    XCTAssertNil(stage.kind)
    var repeated = bytes("correct horse")
    XCTAssertEqual(stage.confirm(&repeated), .nothingStaged)
  }
}

final class OwnPromptMarkerTests: XCTestCase {
  private var now: Int64 = 1_000
  private lazy var marker = OwnPromptMarker { [unowned self] in self.now }

  func testNoMarkNoAge() { XCTAssertNil(marker.ageMillis()) }

  func testAMarkTellsHowLongAgoThePromptOpened() {
    marker.mark()
    now += 4_000
    marker.enteredBackground()
    now += 6_000
    XCTAssertEqual(marker.ageMillis(), 10_000)
  }

  func testAMarkEndsAfterTwoMinutes() {
    marker.mark()
    now += OwnPromptMarker.maxMillis
    XCTAssertEqual(marker.ageMillis(), OwnPromptMarker.maxMillis)
    now += 1
    XCTAssertNil(marker.ageMillis())
  }

  func testAMarkSetWhileAlreadyAwayIsIgnored() {
    marker.enteredBackground()
    marker.mark()
    XCTAssertNil(marker.ageMillis())
  }

  func testComingBackToTheAppEndsTheMark() {
    marker.mark()
    marker.enteredBackground()
    marker.becameActive()
    XCTAssertNil(marker.ageMillis())
  }

  func testADeviceLockEndsTheMark() {
    marker.mark()
    marker.deviceLocked()
    XCTAssertNil(marker.ageMillis())
  }

  func testAClockThatRunsBackwardsEndsTheMark() {
    marker.mark()
    now -= 1
    XCTAssertNil(marker.ageMillis())
  }
}

final class SecretEventsTests: XCTestCase {
  private let outcomes: [SecretOutcome] = [
    .unlocked(mustSetPassword: true), .unlocked(mustSetPassword: false), .wrong(triesLeft: 2),
    .lockedOut(remainingMillis: 30_000), .weak, .mismatch, .differentRequired, .done, .cancelled, .failed,
  ]

  func testEveryOutcomeGoesOutUnderItsContractName() {
    XCTAssertEqual(
      outcomes.map { $0.event["outcome"] as? String },
      ["unlocked", "unlocked", "wrong", "locked_out", "weak", "mismatch", "different_required", "done", "cancelled",
       "failed"])
  }

  func testAResultCarriesOnlyTheOutcomeTheWaitAndTheMigrationFlag() {
    let allowed: Set<String> = ["outcome", "remainingMs", "mustSetPassword"]
    for outcome in outcomes {
      XCTAssertTrue(Set(outcome.event.keys).isSubset(of: allowed), "\(outcome)")
    }
  }

  func testTheTriesLeftStayInTheNativeView() {
    XCTAssertEqual(SecretOutcome.wrong(triesLeft: 1).event.keys.sorted(), ["outcome"])
  }

  func testLockedOutTellsHowLongAndUnlockedTellsWhetherAPasswordMustBeSet() {
    let locked = SecretOutcome.lockedOut(remainingMillis: 30_000).event
    XCTAssertEqual(locked["remainingMs"] as? Double, 30_000)
    XCTAssertEqual(SecretOutcome.unlocked(mustSetPassword: true).event["mustSetPassword"] as? Bool, true)
  }

  func testEmptinessIsReportedOnlyForTheStepsThatEnableANextButton() {
    XCTAssertEqual(stateEvent(.set, empty: true)?["empty"] as? Bool, true)
    XCTAssertEqual(stateEvent(.confirmSet, empty: false)?["empty"] as? Bool, false)
    XCTAssertEqual(stateEvent(.second, empty: false)?["empty"] as? Bool, false)
    for purpose in [SecretPurpose.unlock, .change, .signFallback, .erase] {
      XCTAssertNil(stateEvent(purpose, empty: false))
    }
  }

  func testPurposesAndLabelsReadFromTheirWireNamesAndNothingElse() {
    for purpose in SecretPurpose.allCases { XCTAssertEqual(SecretPurpose(rawValue: purpose.rawValue), purpose) }
    XCTAssertEqual(SecretPurpose(rawValue: "confirm_set"), .confirmSet)
    XCTAssertEqual(SecretPurpose(rawValue: "sign_fallback"), .signFallback)
    XCTAssertNil(SecretPurpose(rawValue: "Unlock"))
    XCTAssertNil(SubmitLabel(rawValue: "Unlock Vigil"))
  }

  func testRulesAndTheMeterShowOnlyWhereANewPasswordIsChosen() {
    XCTAssertEqual(Set(SecretPurpose.allCases.filter(\.choosesPassword)), [.set, .change, .second])
  }
}
