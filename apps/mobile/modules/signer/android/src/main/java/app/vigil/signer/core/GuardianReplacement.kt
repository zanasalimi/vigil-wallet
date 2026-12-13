package app.vigil.signer.core

import app.vigil.signer.logic.Encoding

/**
 * The Safe transaction a guardian replacement signs and the vault once it has run. The signer builds it
 * once per attempt, so this is the transaction the signature covers.
 */
class GuardianReplacement(val tx: VaultRequest.Safe, val after: VaultConfigData) {
  /** The shape JavaScript reads: decimal strings, and the data as lowercase hex without a prefix. */
  fun toWire(): Map<String, Any> =
    mapOf(
      "tx" to mapOf(
        "safe" to tx.safe,
        "to" to tx.to,
        "value" to tx.value,
        "data" to Encoding.toHex(tx.data),
        "operation" to if (tx.operation == SafeOperationData.Call) "call" else "delegate_call",
        "nonce" to tx.nonce,
      ),
      "config" to mapOf(
        "safe" to after.safe,
        "delay" to after.delay,
        "canceller" to after.canceller,
        "owner" to after.owner,
        "guardian" to after.guardian,
        "cooldownSecs" to after.cooldownSecs.toInt(),
        "expirationSecs" to after.expirationSecs.toInt(),
      ),
    )
}
