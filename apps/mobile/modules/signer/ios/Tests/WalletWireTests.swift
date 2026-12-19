import XCTest

@testable import VigilSigner

final class WalletWireTests: XCTestCase {
  private let imported = WalletRow(
    entry: WalletEntryData(id: 4_000_000_000, kind: .imported(slot: 3), name: "Old", address: "0xabc", canSign: true),
    ownsVault: false)
  private let derived = WalletRow(
    entry: WalletEntryData(id: 0, kind: .derived(index: 7), name: "Main", address: "0xdef", canSign: true), ownsVault: true)

  func testAWalletCarriesOnlyWhatTheAppMaySee() {
    let wire = WalletWire.wallet(imported)

    // Only a wallet from the recovery phrase has an account index; the others leave the key out.
    XCTAssertEqual(Set(wire.keys), ["id", "kind", "name", "address", "canSign", "ownsVault"])
    XCTAssertEqual(
      Set(WalletWire.wallet(derived).keys), ["id", "kind", "name", "address", "canSign", "ownsVault", "accountIndex"])
    XCTAssertEqual(wire["kind"] as? String, "imported")
    XCTAssertEqual(wire["id"] as? Int, 4_000_000_000)
    XCTAssertFalse(wire.values.contains { $0 is Data })
  }

  func testTheKeySlotNeverReachesTheAppAndTheAccountIndexOnlyForAPhraseWallet() {
    XCTAssertNil(WalletWire.wallet(imported)["slot"])
    XCTAssertNil(WalletWire.wallet(derived)["index"])
    XCTAssertEqual(WalletWire.wallet(derived)["ownsVault"] as? Bool, true)
    XCTAssertEqual(WalletWire.wallet(derived)["accountIndex"] as? Int, 7)
    XCTAssertNil(WalletWire.wallet(imported)["accountIndex"] as? Int)
  }

  func testTheThreeOutcomesOfTheWalletsCallKeepTheirShape() {
    let overview = WalletsOverview(
      wallets: [derived], limit: 8, keysExhausted: false, discoveryPending: true, backupStale: false, unlisted: 2)
    let ok = WalletWire.result(.ok(overview))
    XCTAssertEqual(ok["status"] as? String, "ok")
    XCTAssertEqual(ok["limit"] as? Int, 8)
    XCTAssertEqual(ok["unlisted"] as? Int, 2)
    XCTAssertEqual((ok["wallets"] as? [Any])?.count, 1)
    let unreadable = WalletWire.result(.unreadable(first: derived))
    XCTAssertEqual(unreadable["status"] as? String, "unreadable")
    XCTAssertEqual((unreadable["first"] as? [String: Any])?["name"] as? String, "Main")
    XCTAssertEqual(WalletWire.result(.locked)["status"] as? String, "locked")
  }

  func testAChangeEventNamesTheWalletsThatLeft() {
    let event = WalletWire.dropped([DroppedWallet(id: 0, name: "Main")])
    let dropped = event["dropped"] as? [[String: Any]]
    XCTAssertEqual(dropped?.first?["name"] as? String, "Main")
    XCTAssertEqual(dropped?.first?["id"] as? Int, 0)
  }

  func testEveryRefusalHasAStatusTheAppCanShowOrAPlainFailure() {
    XCTAssertEqual(WalletWire.status(.nameTaken), "name_taken")
    XCTAssertEqual(WalletWire.status(.ownAddress), "own_address")
    XCTAssertEqual(WalletWire.status(.discoveryDone), "not_pending")
    XCTAssertEqual(WalletWire.status(.wrongPin), "failed")
    XCTAssertEqual(WalletWire.status(.internal), "failed")
  }
}
