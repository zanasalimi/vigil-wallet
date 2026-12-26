import XCTest

@testable import VigilSigner

final class AttemptCacheTests: XCTestCase {
  private var draws = 0
  private let cache = AttemptCache<Int>()

  private func get(_ id: UUID) -> Int {
    cache.get(id) {
      draws += 1
      return draws
    }
  }

  func testOneAttemptSeesTheSameMintForPrepareSignRecheckAndPin() {
    let attempt = UUID()
    let prepared = get(attempt)

    XCTAssertEqual(get(attempt), prepared)
    XCTAssertEqual(get(attempt), prepared)
    XCTAssertEqual(get(attempt), prepared)
    XCTAssertEqual(draws, 1)
  }

  func testANewAttemptMintsAgain() {
    let first = get(UUID())
    let second = get(UUID())

    XCTAssertNotEqual(first, second)
    XCTAssertEqual(draws, 2)
  }

  func testClearingDropsTheMintSoTheSameAttemptMintsAgain() {
    let attempt = UUID()
    let first = get(attempt)
    cache.clear()

    XCTAssertNotEqual(get(attempt), first)
    XCTAssertEqual(draws, 2)
  }

  func testEachReplacementRequestIsItsOwnAttemptUntilCopied() {
    func data() -> ReplaceGuardianData {
      ReplaceGuardianData(
        config: VaultConfigData(
          safe: "0x1", delay: "0x2", canceller: "0x3", owner: "0x4", guardian: "0x5", cooldownSecs: 1, expirationSecs: 2),
        owners: [], modules: [], newGuardian: "0x6", safeNonce: "0")
    }
    let first = data()
    let copy = first

    XCTAssertEqual(first, copy)
    XCTAssertEqual(first, data())
    XCTAssertEqual(first.attempt, copy.attempt)
    XCTAssertNotEqual(first.attempt, data().attempt)
  }
}
