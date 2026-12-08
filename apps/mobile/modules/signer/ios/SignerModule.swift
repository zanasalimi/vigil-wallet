import CoreFfi
import ExpoModulesCore

public class SignerModule: Module {
  public func definition() -> ModuleDefinition {
    Name("VigilSigner")

    // The trust anchor is set here, below JavaScript, before any response is verified.
    // Bundled keys cannot fail to install; if they somehow did, verification reports
    // NoTrustAnchor and every response is treated as unavailable.
    OnCreate {
      try? installTrustAnchor(anchor: .bundled)
    }

    Function("devFixtures") { () -> [[String: String?]] in
      devFixtures().map { fixture in
        var chainId: String?
        var minBlock: String?
        if case let .chain(chain, block) = fixture.binding {
          chainId = String(chain)
          minBlock = String(block)
        }
        return [
          "name": fixture.name,
          "envelope": String(decoding: fixture.envelope, as: UTF8.self),
          "requestHash": fixture.requestHash.map { String(format: "%02x", $0) }.joined(),
          "chainId": chainId,
          "minBlock": minBlock,
        ]
      }
    }
  }
}
