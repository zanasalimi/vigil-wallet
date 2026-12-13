import XCTest

@testable import VigilSigner

/// Runs the vectors both platforms share: what a sealed record may contain, and how its transitions behave.
/// The same file is run by the Android tests, so a rule changed on one platform and not on the other fails
/// there instead of shipping.
final class RecordConformanceTests: XCTestCase {
  private var vectors: [String: Any] = [:]
  private var defs: [String: Any] = [:]

  override func setUpWithError() throws {
    // The vectors live next to the module, outside the test target, and are found from this file's own path.
    let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
      .deletingLastPathComponent().appendingPathComponent("conformance/record-vectors.json")
    let parsed = try JSONSerialization.jsonObject(with: Data(contentsOf: url))
    vectors = try XCTUnwrap(parsed as? [String: Any])
    defs = try XCTUnwrap(vectors["defs"] as? [String: Any])
  }

  private func expand(_ value: Any) -> Any {
    if let object = value as? [String: Any] {
      if let name = object["$ref"] as? String, let target = defs[name] { return expand(target) }
      return object.mapValues(expand)
    }
    if let list = value as? [Any] { return list.map(expand) }
    return value
  }

  private func section(_ value: Any?) throws -> [String: Any] {
    try XCTUnwrap(expand(try XCTUnwrap(value)) as? [String: Any])
  }

  private func record(_ section: [String: Any]) throws -> PairedRecord {
    let document = try JSONSerialization.data(withJSONObject: ["native": section])
    return try PairedRecord.readStrict(document)
  }

  private func pin(_ entry: Any?) throws -> VaultPin {
    try XCTUnwrap(record(["vaults": [expand(try XCTUnwrap(entry))]]).vaults.first)
  }

  func testThePinLimitIsTheOneBothPlatformsAndTheRestoreScanShare() {
    XCTAssertEqual(vectors["maxVaults"] as? Int, PairedRecord.maxVaults)
  }

  func testEveryRecordTheVectorsCallValidReadsAndSurvivesAWriteAndEveryOtherIsUnreadable() throws {
    let records = try XCTUnwrap(vectors["records"] as? [[String: Any]])
    XCTAssertFalse(records.isEmpty)
    for entry in records {
      let name = entry["name"] as? String ?? ""
      let body = try section(entry["section"])
      if entry["valid"] as? Bool == true {
        let read = try record(body)
        XCTAssertEqual(try PairedRecord.readStrict(PairedRecord.write(nil, read)), read, name)
      } else {
        XCTAssertThrowsError(try record(body), name) { XCTAssertTrue($0 is PairedRecordUnreadable, name) }
      }
    }
  }

  func testEveryTransitionDoesWhatTheVectorsSay() throws {
    let cases = try XCTUnwrap(vectors["transitions"] as? [[String: Any]])
    XCTAssertFalse(cases.isEmpty)
    for entry in cases {
      let name = entry["name"] as? String ?? ""
      let start = try record(try section(entry["start"]))
      let args = entry["args"] as? [String: Any] ?? [:]
      let run: () throws -> PairedRecord = {
        switch entry["op"] as? String {
        case "withProvisional": return try start.withProvisional(try self.pin(args["pin"]))
        case "promoted": return start.promoted(args["key"] as? String ?? "")
        case "withReplacement": return try start.withReplacement(try self.pin(args["pin"]), nonce: (args["nonce"] as? String) ?? "0")
        case "withCosigned": return start.withCosigned(args["key"] as? String ?? "")
        case "replaced": return start.replaced(args["key"] as? String ?? "")
        case "handedOver": return start.handedOver(args["key"] as? String ?? "")
        case "abandoned": return start.abandoned()
        default:
          XCTFail("unknown operation in \(name)")
          return start
        }
      }
      let expected = try section(entry["expect"])
      if let failure = expected["failure"] as? String {
        XCTAssertThrowsError(try run(), name) { error in
          // The vectors name the failure as the Android enum does; Swift spells the same case with a lower-case start.
          let code = (error as? PairFailure).map { String(describing: $0.code) } ?? ""
          XCTAssertEqual(code.prefix(1).uppercased() + code.dropFirst(), failure, name)
        }
      } else {
        XCTAssertEqual(try run(), try record(expected), name)
      }
    }
  }
}
