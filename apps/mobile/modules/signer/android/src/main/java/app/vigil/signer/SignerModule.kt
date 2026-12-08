package app.vigil.signer

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import uniffi.vigil_core_ffi.ResponseBinding
import uniffi.vigil_core_ffi.TrustAnchor
import uniffi.vigil_core_ffi.devFixtures
import uniffi.vigil_core_ffi.installTrustAnchor

class SignerModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("VigilSigner")

    // The trust anchor is set here, below JavaScript, before any response is verified.
    // Bundled keys cannot fail to install; if they somehow did, verification reports
    // NoTrustAnchor and every response is treated as unavailable.
    OnCreate {
      installTrustAnchor(TrustAnchor.Bundled)
    }

    Function("devFixtures") {
      devFixtures().map { fixture ->
        val binding = fixture.binding
        mapOf(
          "name" to fixture.name,
          "envelope" to fixture.envelope.toString(Charsets.UTF_8),
          "requestHash" to fixture.requestHash.joinToString("") { "%02x".format(it) },
          "chainId" to (binding as? ResponseBinding.Chain)?.chainId?.toString(),
          "minBlock" to (binding as? ResponseBinding.Chain)?.minBlock?.toString(),
        )
      }
    }
  }
}
