package app.vigil.signer

import app.vigil.signer.core.KeyCore
import app.vigil.signer.core.UniffiKeyCore

/** This build's bindings include the key functions. */
object CoreKeysProvider {
  fun create(): KeyCore? = UniffiKeyCore()
}
