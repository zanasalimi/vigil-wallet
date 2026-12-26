import XCTest

@testable import VigilSigner

final class DeviceIntegrityTests: XCTestCase {
  private struct Denied: Error {}

  func testNoProbeFindingAnythingIsClean() {
    let result = IntegrityPolicy.device([
      IntegrityProbe(.jailbreakFiles) { false }, IntegrityProbe(.sandboxWrite) { false },
    ])
    XCTAssertEqual(result.state, .clean)
    XCTAssertEqual(result.signals, [])
  }

  func testEveryProbeThatFindsSomethingIsReported() {
    let result = IntegrityPolicy.device([
      IntegrityProbe(.jailbreakFiles) { true }, IntegrityProbe(.jailbreakSchemes) { false },
      IntegrityProbe(.injectedLibraries) { true },
    ])
    XCTAssertEqual(result.state, .compromised)
    XCTAssertEqual(result.signals, [.jailbreakFiles, .injectedLibraries])
  }

  func testAFailedProbeWithNothingElseFoundIsUnknownNotClean() {
    let result = IntegrityPolicy.device([
      IntegrityProbe(.jailbreakFiles) { false }, IntegrityProbe(.sandboxWrite) { throw Denied() },
    ])
    XCTAssertEqual(result.state, .unknown)
    XCTAssertEqual(result.signals, [])
  }

  func testAFindingOutranksAProbeThatFailed() {
    let result = IntegrityPolicy.device([
      IntegrityProbe(.sandboxWrite) { true }, IntegrityProbe(.jailbreakFiles) { throw Denied() },
    ])
    XCTAssertEqual(result.state, .compromised)
    XCTAssertEqual(result.signals, [.sandboxWrite])
  }

  func testNoProbesAtAllIsUnknown() {
    XCTAssertEqual(IntegrityPolicy.device([]).state, .unknown)
  }

  func testTheWireFormNamesOnlyStatesAndSignals() {
    let wire = DeviceIntegrity(device: .compromised, app: .notChecked, signals: [.jailbreakSchemes]).wire
    XCTAssertEqual(wire["device"] as? String, "compromised")
    XCTAssertEqual(wire["app"] as? String, "not_checked")
    XCTAssertEqual(wire["signals"] as? [String], ["jailbreak_schemes"])
    XCTAssertEqual(wire.count, 3)
  }

  func testTheUnknownResultIsWhatAFailedCheckReports() {
    let wire = DeviceIntegrity.unknown.wire
    XCTAssertEqual(wire["device"] as? String, "unknown")
    XCTAssertEqual(wire["app"] as? String, "unknown")
    XCTAssertEqual(wire["signals"] as? [String], [])
  }

  func testOnlyEvidenceWarnsOnTheSheet() {
    defer { IntegrityCache.clear() }
    XCTAssertFalse(IntegrityCache.warns)
    IntegrityCache.record(DeviceIntegrity(device: .compromised, app: .notChecked, signals: [.sandboxWrite]))
    XCTAssertTrue(IntegrityCache.warns)
    IntegrityCache.record(DeviceIntegrity(device: .clean, app: .tampered, signals: []))
    XCTAssertTrue(IntegrityCache.warns)
    IntegrityCache.record(DeviceIntegrity(device: .unknown, app: .unknown, signals: []))
    XCTAssertFalse(IntegrityCache.warns)
    IntegrityCache.record(DeviceIntegrity(device: .clean, app: .notChecked, signals: []))
    XCTAssertFalse(IntegrityCache.warns)
  }

  func testALoadedLibraryIsRecognisedByItsName() {
    XCTAssertTrue(JailbreakNames.isInjected("/usr/lib/substrate/MobileSubstrate.dylib"))
    XCTAssertTrue(JailbreakNames.isInjected("/var/containers/Bundle/FridaGadget.dylib"))
    XCTAssertTrue(JailbreakNames.isInjected("/usr/lib/libhooker.dylib"))
    XCTAssertFalse(JailbreakNames.isInjected("/usr/lib/libSystem.B.dylib"))
    XCTAssertFalse(JailbreakNames.isInjected("/System/Library/Frameworks/UIKit.framework/UIKit"))
  }
}
