import XCTest

@testable import VigilSigner

/// Marks normalised bytes so a test can tell them from the typed text.
@MainActor
private final class FakeRules: SecretRules {
  var available = true
  var settableAnswer = true
  private(set) var settableAsked = 0

  func normalise(_ text: String) -> Data? { available ? Data(("n:" + text).utf8) : nil }

  func settable(_ password: Data) -> Bool {
    settableAsked += 1
    return settableAnswer
  }
}

@MainActor
final class SecretFieldModelTests: XCTestCase {
  private lazy var rules = FakeRules()
  private var received: [Data] = []
  private var cleared = 0
  private var emptiness: [Bool] = []

  private func model(
    _ purpose: SecretPurpose = .unlock, encoding: SecretEncoding = .password,
    gate: @escaping () -> AttemptGate = { .open }, answer: FieldState = .idle
  ) -> SecretFieldModel {
    let field = SecretFieldModel(
      purpose: purpose, label: "Password", submitTitle: "Unlock", encoding: encoding, rules: rules, gate: gate)
    field.onSubmit = { [unowned self] bytes in
      self.received.append(bytes)
      return answer
    }
    field.clearInput = { [unowned self] in self.cleared += 1 }
    field.onEmptyChanged = { [unowned self] empty in self.emptiness.append(empty) }
    field.ruleDelayNanos = 0
    return field
  }

  /// Lets the submit task run to the end; nothing here waits on the clock.
  private func settle(_ field: SecretFieldModel) async {
    for _ in 0..<200 where field.state == .busy { await Task.yield() }
  }

  func testASubmitHandsOverTheNormalisedBytesAndClearsTheField() async {
    let field = model()
    field.textChanged("correct horse")
    field.submit("correct horse")
    await settle(field)
    XCTAssertEqual(received, [Data("n:correct horse".utf8)])
    XCTAssertEqual(cleared, 1)
    XCTAssertTrue(field.isEmpty)
    XCTAssertEqual(field.state, .idle)
  }

  func testAPairThatDiffersIsRefusedHereAndNothingIsSent() async {
    let first = model(.change)
    let again = model(.confirmSet)
    first.readInput = { "correct horse battery" }
    again.readInput = { "correct horse batery" }
    first.submitPair(repeat: again)
    XCTAssertTrue(received.isEmpty)
    XCTAssertTrue(first.isPairMismatch)
    XCTAssertEqual(again.shakes, 1)
    XCTAssertEqual(first.shakes, 0)
  }

  func testAPairThatAgreesSendsTheFirstAndKeepsTheRepeatForTheOwner() async {
    let first = model(.change)
    let again = model(.confirmSet)
    first.readInput = { "correct horse battery" }
    again.readInput = { "correct horse battery" }
    first.submitPair(repeat: again)
    await settle(first)
    XCTAssertEqual(received, [Data("n:correct horse battery".utf8)])
    XCTAssertEqual(first.takeRepeat(), "correct horse battery")
    XCTAssertNil(first.takeRepeat())
  }

  func testTypingTakesTheErrorAway() {
    let field = model(.change)
    field.apply(.message("Choose a different password."))
    XCTAssertTrue(field.showsError)
    field.textChanged("a")
    XCTAssertFalse(field.showsError)
  }

  func testABackupPassphraseIsTakenAsTypedWithoutTheCore() async {
    let field = model(encoding: .ascii)
    field.submit("correct horse")
    await settle(field)
    XCTAssertEqual(received, [Data("correct horse".utf8)])
  }

  func testNothingIsSubmittedFromAnEmptyField() async {
    let field = model()
    field.submit("")
    await settle(field)
    XCTAssertTrue(received.isEmpty)
    XCTAssertEqual(cleared, 0)
  }

  func testACoreThatCannotNormaliseFailsWithoutSubmitting() async {
    rules.available = false
    let field = model()
    field.submit("correct horse")
    await settle(field)
    XCTAssertTrue(received.isEmpty)
    XCTAssertEqual(field.state, .message(Copy.passwordFailed))
    XCTAssertEqual(cleared, 1, "the text is cleared even when it cannot be used")
  }

  func testARefusalIsShownWithItsSentence() async {
    let field = model(answer: .wrong(triesLeft: 1))
    field.submit("nope nope!")
    await settle(field)
    XCTAssertEqual(field.state, .wrong(triesLeft: 1))
    XCTAssertEqual(field.statusText, "\(Copy.passwordWrong) \(Copy.passwordTriesLeft(1))")
    XCTAssertEqual(field.shakes, 1)
  }

  func testTypingAfterARefusalClearsTheMessage() async {
    let field = model(answer: .wrong(triesLeft: nil))
    field.submit("nope nope!")
    await settle(field)
    field.textChanged("n")
    XCTAssertEqual(field.state, .idle)
  }

  func testAFieldOpenedDuringALockOutTakesNoSubmit() async {
    let field = model(gate: { .lockedOut(remainingMillis: 30_000) })
    XCTAssertEqual(field.state, .lockedOut(remainingMillis: 30_000))
    XCTAssertFalse(field.acceptsInput)
    field.submit("real one!!")
    await settle(field)
    XCTAssertTrue(received.isEmpty)
  }

  func testTheFieldReopensOnceTheGateDoes() {
    var locked = true
    let field = model(gate: { locked ? .lockedOut(remainingMillis: 1_000) : .open })
    locked = false
    field.refreshLockout()
    XCTAssertEqual(field.state, .idle)
  }

  func testEmptinessIsReportedOnlyWhenItChanges() {
    let field = model(.set)
    field.textChanged("a")
    field.textChanged("ab")
    field.textChanged("")
    XCTAssertEqual(emptiness, [false, true])
  }

  func testTheRulesAreCheckedWhereAPasswordIsChosen() async {
    rules.settableAnswer = false
    let field = model(.set)
    field.textChanged("password1234")
    for _ in 0..<200 where field.check == nil { await Task.yield() }
    XCTAssertEqual(field.check, PasswordCheck(longEnough: true, notCommon: false, strength: .weak))
  }

  func testAShortPasswordIsNotSentToTheCore() async {
    let field = model(.set)
    field.textChanged("short")
    for _ in 0..<200 where field.check == nil { await Task.yield() }
    XCTAssertEqual(field.check?.strength, .tooShort)
    XCTAssertEqual(rules.settableAsked, 0)
  }

  func testNoRulesAreShownWhereAnExistingPasswordIsTyped() async {
    let field = model(.unlock)
    field.textChanged("password1234")
    for _ in 0..<50 { await Task.yield() }
    XCTAssertNil(field.check)
    XCTAssertEqual(rules.settableAsked, 0)
  }

  func testAFieldThatCannotBeProtectedNeverShowsItsText() {
    let field = model()
    field.toggleReveal()
    field.forbidReveal()
    XCTAssertFalse(field.revealed)
    XCTAssertFalse(field.canReveal)
    field.toggleReveal()
    XCTAssertFalse(field.revealed)
  }

  func testShownTextHidesAgainOnSubmit() async {
    let field = model()
    field.toggleReveal()
    XCTAssertTrue(field.revealed)
    field.submit("correct horse")
    XCTAssertFalse(field.revealed)
    await settle(field)
  }
}
