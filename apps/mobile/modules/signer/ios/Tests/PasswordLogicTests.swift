import XCTest

@testable import VigilSigner

final class AttemptScheduleTests: XCTestCase {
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
  var state: Data?
  var writes = 0
  init(_ state: Data? = nil) { self.state = state }
  func read() -> Data? { state }
  func write(_ state: Data) {
    self.state = state
    writes += 1
  }
}

private final class FakeClock: BootClock {
  var uptime: UInt64 = 100
  var boot: UInt64 = 5
  var wall: UInt64 = 1_700_000_000
  func now() -> AttemptClock { AttemptClock(wallSecs: wall, bootId: boot, uptimeSecs: uptime) }
}

private let hour: UInt64 = 3_600

final class AttemptCounterTests: XCTestCase {
  private let core = ModelAttemptCore()
  private let clock = FakeClock()
  private let store = MemoryStore()
  private lazy var counter = AttemptCounter(store: store, core: core, clock: clock)

  private func provisioned() throws { try counter.initialize() }

  // Waits out any delay first, as a user would, then fails one second after the attempt starts.
  private func fail(_ times: Int) throws {
    for _ in 0..<times {
      if case let .lockedOut(remaining) = counter.gate() { clock.uptime += UInt64(remaining / 1_000) }
      try counter.begin()
      clock.uptime += 1
    }
  }

  func testAMissingRecordIsLockedOutAtTheLongestDelayNotZeroAttempts() {
    XCTAssertEqual(counter.gate(), .lockedOut(remainingMillis: 3_600_000))
    XCTAssertThrowsError(try counter.begin()) { XCTAssertTrue($0 is LockedOutError) }
  }

  func testProvisioningCreatesARecordThatLeavesTheGateOpenAndNeedsNoPasswordYet() throws {
    try provisioned()
    XCTAssertEqual(counter.gate(), .open)
    XCTAssertEqual(counter.failedAttempts, 0)
    XCTAssertFalse(counter.passwordRequired())
  }

  func testAnAttemptThatCannotBePersistedDoesNotRun() throws {
    final class FailingStore: AttemptStore {
      let state: Data
      init(_ state: Data) { self.state = state }
      func read() -> Data? { state }
      func write(_ state: Data) throws { throw AttemptStoreError() }
    }
    let failing = AttemptCounter(store: FailingStore(core.passwordUnlocked(core.stateNew(), clock: clock.now())), core: core, clock: clock)
    XCTAssertThrowsError(try failing.begin())
  }

  func testTheFirstTenAttemptsAreFree() throws {
    try provisioned()
    try fail(9)
    XCTAssertEqual(counter.gate(), .open)
    try fail(1)
    XCTAssertEqual(counter.failedAttempts, 10)
    XCTAssertEqual(counter.gate(), .lockedOut(remainingMillis: 29_000))
  }

  func testWaitsGrowFromThirtySecondsToAnHourAndThenStayThere() throws {
    try provisioned()
    try fail(10)
    var waits: [Int64] = []
    for _ in 0..<6 {
      guard case let .lockedOut(remaining) = counter.gate() else { return XCTFail("open") }
      waits.append(remaining)
      clock.uptime += UInt64(remaining / 1_000)
      try counter.begin()
      clock.uptime += 1
    }
    XCTAssertEqual(waits, [29_000, 59_000, 299_000, 899_000, 3_599_000, 3_599_000])
  }

  func testBeginRefusesWhileLockedOutWithoutCounting() throws {
    try provisioned()
    try fail(10)
    let writesBefore = store.writes
    XCTAssertThrowsError(try counter.begin()) { error in
      XCTAssertEqual((error as? LockedOutError)?.remainingMillis, 29_000)
    }
    XCTAssertEqual(counter.failedAttempts, 10)
    XCTAssertEqual(store.writes, writesBefore + 1, "the refused attempt is still stored")
  }

  func testTheAttemptIsStoredBeforeTheCheckRuns() throws {
    try provisioned()
    let writes = store.writes
    try counter.begin()
    XCTAssertEqual(store.writes, writes + 1)
    XCTAssertEqual(core.failures(store.state ?? Data()), 1)
  }

  func testARestartStartsTheCurrentWaitAgainInFull() throws {
    try provisioned()
    try fail(10)
    clock.boot += 1
    clock.uptime = 5
    XCTAssertEqual(counter.gate(), .lockedOut(remainingMillis: 30_000))
  }

  func testMovingTheWallClockShortensNoWait() throws {
    try provisioned()
    try fail(10)
    clock.wall += 100_000
    XCTAssertEqual(counter.gate(), .lockedOut(remainingMillis: 29_000))
  }

  func testACorrectPasswordClearsTheCountAndABiometricUnlockDoesNot() throws {
    try provisioned()
    try fail(4)
    counter.biometricSucceeded()
    XCTAssertEqual(counter.failedAttempts, 4)
    counter.passwordSucceeded()
    XCTAssertEqual(counter.failedAttempts, 0)
  }

  func testEnsureOpenThrowsWhileLockedOutAndCountsNothing() throws {
    try provisioned()
    try counter.ensureOpen()
    try fail(10)
    let before = store.state
    XCTAssertThrowsError(try counter.ensureOpen())
    XCTAssertEqual(store.state, before)
  }

  func testAProcessKilledMidAttemptStillCounts() throws {
    try provisioned()
    try fail(5)
    try counter.begin()
    XCTAssertEqual(AttemptCounter(store: store, core: core, clock: clock).failedAttempts, 6)
  }

  func testThePasswordIsAskedAfterARestartAfterSeventyTwoHoursAndAfterFiveFailedScans() throws {
    try provisioned()
    XCTAssertFalse(counter.passwordRequired())
    clock.uptime += 72 * hour - 1
    clock.wall += 72 * hour - 1
    XCTAssertFalse(counter.passwordRequired())
    clock.uptime += 1
    XCTAssertTrue(counter.passwordRequired())
    counter.passwordSucceeded()
    XCTAssertFalse(counter.passwordRequired())
    clock.wall += 72 * hour
    XCTAssertTrue(counter.passwordRequired())
    counter.passwordSucceeded()
    for _ in 0..<4 { counter.biometricFailed() }
    XCTAssertFalse(counter.passwordRequired())
    counter.biometricFailed()
    XCTAssertTrue(counter.passwordRequired())
    counter.passwordSucceeded()
    clock.boot += 1
    XCTAssertTrue(counter.passwordRequired())
  }

  func testAWallClockMovedBackAsksForThePassword() throws {
    try provisioned()
    clock.wall -= 10
    XCTAssertTrue(counter.passwordRequired())
  }

  func testABiometricUnlockDoesNotRestartTheSeventyTwoHours() throws {
    try provisioned()
    clock.uptime += 71 * hour
    clock.wall += 71 * hour
    counter.biometricSucceeded()
    clock.uptime += hour
    clock.wall += hour
    XCTAssertTrue(counter.passwordRequired())
  }

  // MARK: Records from before the core kept the counter

  func testAnOldRecordKeepsItsCountWhenConvertedAndTheConversionIsStored() {
    store.state = legacyRecord(attempts: 6, biometricFailures: 2)
    XCTAssertEqual(counter.failedAttempts, 6)
    XCTAssertEqual(store.state?.count, AttemptStateView.length)
    XCTAssertEqual(counter.gate(), .open)
    XCTAssertTrue(counter.passwordRequired(), "the password is asked once more")
  }

  func testAnOldRecordWithoutAStampConvertsToo() {
    store.state = legacyRecord(attempts: 3)
    XCTAssertEqual(counter.failedAttempts, 3)
  }

  func testAnOldRecordInAWaitNeverConvertsToFreeAttempts() {
    store.state = legacyRecord(attempts: 12, biometricFailures: 0)
    XCTAssertEqual(counter.failedAttempts, 12)
    // The conversion cannot tell how much of the wait has run, so the current one starts again.
    XCTAssertEqual(counter.gate(), .lockedOut(remainingMillis: 300_000))
    XCTAssertThrowsError(try counter.begin())
  }

  func testAHugeOldCountConvertsToTheLongestWait() {
    store.state = legacyRecord(attempts: Int.max - 1)
    XCTAssertEqual(counter.gate(), .lockedOut(remainingMillis: 3_600_000))
  }

  func testOldFailedScansCarryOverUntilThePasswordIsEntered() {
    store.state = legacyRecord(attempts: 0, biometricFailures: 5)
    XCTAssertTrue(counter.passwordRequired())
    counter.passwordSucceeded()
    XCTAssertFalse(counter.passwordRequired())
  }

  func testBytesThatAreNeitherFormatReadAsTheLongestWait() {
    store.state = Data([9, 9, 9])
    XCTAssertEqual(counter.gate(), .lockedOut(remainingMillis: 3_600_000))
    store.state = Data(repeating: 7, count: AttemptStateView.length)
    XCTAssertEqual(counter.gate(), .lockedOut(remainingMillis: 3_600_000))
  }

  func testANegativeOldCountIsNotAnOldRecord() {
    store.state = legacyRecord(attempts: -1)
    XCTAssertEqual(counter.failedAttempts, Int(UInt32.max))
  }
}

final class LegacyAttemptsTests: XCTestCase {
  func testARecordWithoutThePasswordStampHasNoFailedScans() {
    let parsed = LegacyAttempts.parse(legacyRecord(attempts: 5))
    XCTAssertEqual(parsed?.attempts, 5)
    XCTAssertEqual(parsed?.biometricFailures, 0)
  }

  func testARecordWithTheStampKeepsItsFailedScans() {
    XCTAssertEqual(LegacyAttempts.parse(legacyRecord(attempts: 2, biometricFailures: 3))?.biometricFailures, 3)
  }

  func testATruncatedOrEmptyRecordIsNotParsed() {
    XCTAssertNil(LegacyAttempts.parse(Data()))
    XCTAssertNil(LegacyAttempts.parse(legacyRecord(attempts: 2, biometricFailures: 3).prefix(20)))
  }

  func testTheReplayLeavesTheCurrentBootOutSoTheCurrentWaitStartsAgain() {
    let core = ModelAttemptCore()
    let now = AttemptClock(wallSecs: 1_700_000_000, bootId: 5, uptimeSecs: 100)
    let state = LegacyAttempts.convert(LegacyAttempts(attempts: 11, biometricFailures: 0), core: core, now: now)
    XCTAssertEqual(core.failures(state), 11)
    XCTAssertEqual(core.waitSecs(state, clock: now), 60)
  }
}

final class TwoStepConfirmTests: XCTestCase {
  private let step = TwoStepConfirm(windowMillis: 5_000)

  func testTheFirstActivationOnlyArms() {
    XCTAssertFalse(step.activate(nowMillis: 0))
    XCTAssertTrue(step.armed)
  }

  func testASecondActivationInsideTheWindowConfirmsOnce() {
    _ = step.activate(nowMillis: 0)
    XCTAssertTrue(step.activate(nowMillis: 5_000))
    XCTAssertFalse(step.armed)
    XCTAssertFalse(step.activate(nowMillis: 5_001), "the next one starts over")
  }

  func testASecondActivationAfterTheWindowArmsAgainInsteadOfConfirming() {
    _ = step.activate(nowMillis: 0)
    XCTAssertFalse(step.activate(nowMillis: 5_001))
    XCTAssertTrue(step.armed)
    XCTAssertTrue(step.activate(nowMillis: 6_000))
  }

  func testDisarmingReturnsToTheFirstStep() {
    _ = step.activate(nowMillis: 0)
    step.disarm()
    XCTAssertFalse(step.armed)
    XCTAssertFalse(step.activate(nowMillis: 100))
  }

  func testTheDefaultWindowIsTheSigningSheets() {
    XCTAssertEqual(TwoStepConfirm.windowMillis, SheetController.armWindowMillis)
  }
}

final class BiometricSensorTests: XCTestCase {
  func testTheSystemsBiometryTypeIsNamedForTheButton() {
    XCTAssertEqual(BiometricSensor.of(.faceID), .face)
    if #available(iOS 17, *) { XCTAssertEqual(BiometricSensor.of(.opticID), .face) }
    XCTAssertEqual(BiometricSensor.of(.touchID), .fingerprint)
    XCTAssertEqual(BiometricSensor.of(.none), .none)
  }

  func testTheWireNamesAreTheContracts() {
    XCTAssertEqual(BiometricSensor.allCases.map(\.rawValue), ["face", "fingerprint", "none"])
  }
}

final class InstallFactsTests: XCTestCase {
  private var directory: URL!

  override func setUpWithError() throws {
    directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
  }

  override func tearDownWithError() throws { try? FileManager.default.removeItem(at: directory) }

  func testNothingIsSeenOnANewInstall() {
    XCTAssertNil(InstallFacts(directory: directory).warningSeen())
  }

  func testTheSetComesBackAsSavedAndIsReplacedByTheNextOne() throws {
    let facts = InstallFacts(directory: directory)
    try facts.saveWarningSeen(6)
    XCTAssertEqual(facts.warningSeen(), 6)
    try facts.saveWarningSeen(0x7fff_ffff)
    XCTAssertEqual(InstallFacts(directory: directory).warningSeen(), 0x7fff_ffff)
  }

  func testARecordThatCannotBeReadReadsAsNeverSeen() throws {
    try Data(count: 2).write(to: directory.appendingPathComponent("install.facts"))
    XCTAssertNil(InstallFacts(directory: directory).warningSeen())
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

  func testASecretStagedAsConfirmedIsHandedOverOnceAndOnlyToItsOwnKind() {
    stage.stageConfirmed(.backup, Data("correct horse".utf8))
    XCTAssertNil(stage.take(.new))
    XCTAssertEqual(stage.take(.backup), Data("correct horse".utf8))
    XCTAssertNil(stage.take(.backup))
  }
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
    for purpose in [SecretPurpose.unlock, .change, .signFallback, .erase, .confirm] {
      XCTAssertNil(stateEvent(purpose, empty: false))
    }
  }

  func testTheBackupFilePasswordReportsEmptinessAndOnlyAScore() {
    XCTAssertEqual(SecretPurpose(rawValue: "backup_file"), .backupFile)
    XCTAssertFalse(SecretPurpose.backupFile.choosesPassword)
    XCTAssertEqual(stateEvent(.backupFile, empty: true)?["empty"] as? Bool, true)
    XCTAssertEqual(scoreEvent(0)["empty"] as? Bool, true)
    XCTAssertEqual(scoreEvent(3)["score"] as? Int, 3)
    XCTAssertEqual(scoreEvent(3)["empty"] as? Bool, false)
  }

  func testPurposesAndLabelsReadFromTheirWireNamesAndNothingElse() {
    for purpose in SecretPurpose.allCases { XCTAssertEqual(SecretPurpose(rawValue: purpose.rawValue), purpose) }
    XCTAssertEqual(SecretPurpose(rawValue: "confirm_set"), .confirmSet)
    XCTAssertEqual(SecretPurpose(rawValue: "sign_fallback"), .signFallback)
    XCTAssertNil(SecretPurpose(rawValue: "Unlock"))
    XCTAssertNil(SubmitLabel(rawValue: "Unlock Vigil"))
  }

  func testASubmitInProgressCarriesOnlyThatFact() {
    XCTAssertEqual(submittingEvent(true).keys.sorted(), ["submitting"])
    XCTAssertEqual(submittingEvent(true)["submitting"] as? Bool, true)
    XCTAssertEqual(submittingEvent(false)["submitting"] as? Bool, false)
  }

  func testTheConfirmPurposeAndTheEraseLabelHaveWireNames() {
    XCTAssertEqual(SecretPurpose(rawValue: "confirm"), .confirm)
    XCTAssertEqual(SubmitLabel(rawValue: "erase"), .erase)
    XCTAssertFalse(SecretPurpose.confirm.choosesPassword)
  }

  func testRulesAndTheMeterShowOnlyWhereANewPasswordIsChosen() {
    XCTAssertEqual(Set(SecretPurpose.allCases.filter(\.choosesPassword)), [.set, .change, .second, .replace])
  }

  func testTheReplacePurposeAndTheNewLabelsHaveWireNames() {
    XCTAssertEqual(SecretPurpose(rawValue: "replace"), .replace)
    XCTAssertEqual(SubmitLabel(rawValue: "set"), .set)
    XCTAssertEqual(SubmitLabel(rawValue: "change"), .change)
    XCTAssertEqual(SubmitLabel(rawValue: "second"), .second)
    XCTAssertNil(stateEvent(.replace, empty: false))
  }

  func testAPlaceholderReadsFromItsKeyAndNothingElse() {
    for key in Placeholder.allCases { XCTAssertEqual(Placeholder(rawValue: key.rawValue), key) }
    XCTAssertNil(Placeholder(rawValue: "Second password"))
  }
}

final class BackupMeterTests: XCTestCase {
  func testNothingTypedScoresNothing() { XCTAssertEqual(BackupMeter.score(""), 0) }

  func testUnderTenCharactersNeverScoresPastTheFirstBar() {
    XCTAssertEqual(BackupMeter.score("abc"), 1)
    XCTAssertEqual(BackupMeter.score("Ab1!Ab1!"), 1)
  }

  func testTenLowercaseLettersAreOnlyEasyToGuess() { XCTAssertEqual(BackupMeter.score("abcdefghij"), 2) }

  func testMixingLettersWithACapitalOrADigitAddsABar() {
    XCTAssertEqual(BackupMeter.score("abcdefghiJ"), 3)
    XCTAssertEqual(BackupMeter.score("abcdefghi1"), 3)
  }

  func testASymbolOrEighteenCharactersAddsTheLastBar() {
    XCTAssertEqual(BackupMeter.score("abcdefghiJ!"), 4)
    XCTAssertEqual(BackupMeter.score("abcdefghijklmnopq"), 2)
    XCTAssertEqual(BackupMeter.score("abcdefghijklmnopqr"), 3)
    XCTAssertEqual(BackupMeter.score("abcdefghijklmnopqR"), 4)
  }
}
