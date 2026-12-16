import XCTest

@testable import VigilSigner

@MainActor
final class GazeTests: XCTestCase {
  private final class Recorder: GazeSink {
    var looks: [[Float]] = []
    func look(across: Float, down: Float) { looks.append([across, down]) }
  }

  func testAnEmptyFieldLooksLeftEightCharactersLookAheadAndSixteenLookRight() {
    XCTAssertEqual(Gaze.across(0), -1)
    XCTAssertEqual(Gaze.across(8), 0)
    XCTAssertEqual(Gaze.across(16), 1)
  }

  func testTheGazeGrowsWithEveryCharacterUpToTheEndOfTheSweep() {
    let sweep = (0...16).map(Gaze.across)
    for (before, after) in zip(sweep, sweep.dropFirst()) { XCTAssertGreaterThan(after, before) }
  }

  func testTheGazeStopsAtTheEndOfTheSweepAndDoesNotMoveForALongerPassword() {
    for length in [16, 17, 24, 40, 64, 1_000] { XCTAssertEqual(Gaze.across(length), 1) }
  }

  func testANegativeLengthReadsAsEmpty() {
    XCTAssertEqual(Gaze.across(-3), -1)
  }

  func testATypedLengthReachesTheAttachedEyesAsADirectionLookingDown() {
    let link = GazeLink()
    let eyes = Recorder()
    link.attach(eyes)
    link.typed(12)
    XCTAssertEqual(eyes.looks, [[Gaze.across(12), Gaze.down]])
  }

  func testTypingWithNoEyesAttachedDoesNothing() {
    GazeLink().typed(5)
  }

  func testADetachedPairOfEyesIsLeftAlone() {
    let link = GazeLink()
    let eyes = Recorder()
    link.attach(eyes)
    link.detach(eyes)
    link.typed(5)
    XCTAssertTrue(eyes.looks.isEmpty)
  }

  func testAnOldPairOfEyesCannotDetachTheNewerOne() {
    let link = GazeLink()
    let old = Recorder()
    let current = Recorder()
    link.attach(old)
    link.attach(current)
    link.detach(old)
    link.typed(9)
    XCTAssertEqual(current.looks.count, 1)
  }

  // Same lengths in, same traffic out, whatever the characters were: the link takes a number
  // and has no way to be given anything else.
  func testAMainPasswordAndADuressPasswordOfOneLengthLookIdentical() {
    func traffic(_ password: String) -> [[Float]] {
      let link = GazeLink()
      let eyes = Recorder()
      link.attach(eyes)
      for length in 1...password.count { link.typed(length) }
      for length in stride(from: password.count - 1, through: 0, by: -1) { link.typed(length) }
      link.typed(password.count + 30)
      return eyes.looks
    }
    XCTAssertEqual(traffic("quiet-lake-bottom-92"), traffic("duress-lake-pass-77!"))
    XCTAssertEqual(traffic("x"), traffic("y"))
  }
}
