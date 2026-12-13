import Foundation

/// The Safe transaction a guardian replacement signs and the vault once it has run. The signer builds it
/// once per attempt, so this is the transaction the signature covers.
struct GuardianReplacement {
  let tx: SafeTxData
  let after: VaultConfigData

  /// The shape JavaScript reads: decimal strings, and the data as lowercase hex without a prefix.
  var wire: [String: Any] {
    [
      "tx": [
        "safe": tx.safe, "to": tx.to, "value": tx.value,
        "data": tx.data.map { String(format: "%02x", $0) }.joined(),
        "operation": tx.operation == .call ? "call" : "delegate_call", "nonce": tx.nonce,
      ] as [String: Any],
      "config": [
        "safe": after.safe, "delay": after.delay, "canceller": after.canceller, "owner": after.owner,
        "guardian": after.guardian, "cooldownSecs": Int(after.cooldownSecs),
        "expirationSecs": Int(after.expirationSecs),
      ] as [String: Any],
    ]
  }
}
