import XCTest

@testable import VigilSigner

final class SpringStepTests: XCTestCase {
  private let frame: Float = 1 / 60
  private let frames = 180

  private func run(
    stiffness: Float, damping: Float, mass: Float, from: Float = 0, to: Float = 1, velocity: Float = 0
  ) -> [Float] {
    var x = from
    var v = velocity
    var trace: [Float] = []
    for _ in 0..<frames {
      let next = SpringStep.advance(
        position: x, velocity: v, target: to, stiffness: stiffness, damping: damping, mass: mass, seconds: frame)
      x = next.position
      v = next.velocity
      trace.append(x)
    }
    return trace
  }

  func testBouncyOvershootsItsTargetALittleAndSettles() throws {
    let trace = run(stiffness: 420, damping: 20, mass: 1)
    XCTAssertGreaterThan(try XCTUnwrap(trace.max()), 1.05)
    XCTAssertEqual(try XCTUnwrap(trace.last), 1, accuracy: 0.002)
  }

  func testSnappySettlesWithoutAVisibleOvershoot() throws {
    let trace = run(stiffness: 520, damping: 36, mass: 1)
    XCTAssertLessThan(try XCTUnwrap(trace.max()), 1.03)
    XCTAssertEqual(try XCTUnwrap(trace.last), 1, accuracy: 0.002)
  }

  func testHeavyMovesSlowerThanAUnitMassWithTheSameSpring() {
    let heavy = run(stiffness: 220, damping: 30, mass: 1.6)
    let light = run(stiffness: 220, damping: 30, mass: 1)
    XCTAssertLessThan(heavy[5], light[5], "mass slows the start")
  }

  func testAVelocityKickAroundRestRingsAndComesBackToRest() throws {
    let trace = run(stiffness: 900, damping: 14, mass: 1, from: 0, to: 0, velocity: -800)
    XCTAssertLessThan(try XCTUnwrap(trace.min()), -10, "the kick moves it")
    XCTAssertGreaterThan(try XCTUnwrap(trace.max()), 1, "and it swings back past rest")
    XCTAssertEqual(try XCTUnwrap(trace.last), 0, accuracy: 0.05)
  }

  func testRestNeedsBothASmallDistanceAndASlowSpeed() {
    XCTAssertTrue(SpringStep.atRest(position: 1.0001, velocity: 0.001, target: 1, epsilon: 0.002))
    XCTAssertFalse(SpringStep.atRest(position: 1.0001, velocity: 1, target: 1, epsilon: 0.002))
    XCTAssertFalse(SpringStep.atRest(position: 1.1, velocity: 0, target: 1, epsilon: 0.002))
  }
}
