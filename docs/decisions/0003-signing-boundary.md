# 0003. Signing boundary

- Status: Accepted
- Date: 2026-12-08

## Context

The JavaScript bundle is the largest and least controllable part of the app: many
dependencies, a heap that cannot be wiped, and the layer that draws the screen. If JS held
keys or PINs, a compromised dependency could take them. If JS decided when to sign, it could
show one transaction and get a signature for another, or skip a red warning. The gate that
releases a signature therefore has to sit below JS.

## Decision

**What JS never holds:** seed, mnemonic, private keys, PINs, PIN-derived keys, decrypted slots,
persona data keys, the server trust anchor.

**PIN entry is native.** The PIN pad on the lock screen, at signing fallback and in PIN
changes is a native view in the signer module (`apps/mobile/modules/signer`). The attempt
counter and delays live there too ([0004](0004-key-storage-and-persona-partitioning.md)).
Every PIN check counts as an attempt, including the "current PIN" and "must differ from the
other PIN" checks in PIN changes, so no flow becomes an unthrottled oracle.

**Unlock** returns an opaque `Session` object to native code, which never passes it to JS.
`Session::lock` and `Drop` zeroize; native code drops it on auto-lock and explicit lock.

**Signing flow.**

```
JS                     native signer module                        vigil-core (Rust)
request, verdicts ───▶ session.prepare(request, verdicts) ───────▶ decode, policy, digest
                       native sheet renders Rust summary ◀──────── Prepared
                       hold to confirm, then user presence
                       (presence key signs CONFIRM || digest)
                       session.sign(request, verdicts, confirmation) ▶ redo all checks,
◀── signature ──────────────────────────────────────────────────── verify confirmation, sign
```

1. JS may call `summarize` for an in-app preview. It is advisory; nothing depends on it.
2. `prepare` decodes the exact bytes, evaluates policy and returns the summary, the policy
   outcome and `digest = SHA-256("vigil-sign-v1" || kind || chain_id as u64 big-endian ||
   payload)`.
3. The **confirmation sheet is native** (Jetpack Compose, SwiftUI), drawn only from
   `Prepared`, with warnings pinned above the scroll area, `FLAG_SECURE` on Android and
   capture blocking on iOS. Blocked outcomes show the reason and no confirm control.
4. **User presence per signature.** A per-slot hardware P-256 *presence key* requires user
   authentication for every use: Android Keystore with `setUserAuthenticationParameters(0,
   BIOMETRIC_STRONG | DEVICE_CREDENTIAL)` used through `BiometricPrompt` with a
   `CryptoObject`; iOS Secure Enclave with `.userPresence`. It signs
   `"VIGIL-CONFIRM-V1\n" || digest`. On devices with neither biometrics nor a passcode, the
   native PIN pad is the fallback and `sign` re-derives the slot key from it.
5. `sign` repeats decoding and policy, verifies the confirmation against the presence public
   key stored inside the slot, and only then signs: secp256k1 via `k256`, RFC 6979 nonces,
   low-s.

**Policy, enforced in `vigil-core`, not in UI code.**

- *Refused outright:* `eth_sign` (no API exists); `personal_sign` of anything that is not
  valid UTF-8 text, or is 32 bytes, or is hex-shaped; typed data whose primary type the
  decoder does not support; EIP-712 without `chainId` or `verifyingContract`, or with a
  `chainId` other than the request's chain; transactions whose encoded chain ID differs
  from the request's `chain_id`; legacy transactions without EIP-155; EIP-7702
  authorisations to delegates not on the allow-list.
- *Verdicts* (simulation, risk, intent) are signed responses verified inside `prepare` and
  `sign` against the trust anchor that native code installed
  ([0006](0006-signed-responses-and-server-key-trust.md)). A verdict counts only if its
  verified body names the same digest and chain. Red, or an intent mismatch, blocks.
  Missing, invalid or expired verdicts give *caution: could not check*.
- *Combination:* the outcome is the most severe of the local decoder's finding and the
  verdict. A green verdict never lowers a local red, caution or refusal.

**FFI surface split.** Secret-handling items (`Seed`, provisioning, `unlock`, `Session`) are
exported only to the Kotlin/Swift bindings. The TypeScript bindings are generated without
them; if the generator cannot exclude them, they move to a second cdylib built from
`core-ffi` with a `signer` feature and loaded only by the native module. A test on the
generated TypeScript asserts none of these names appear. That test is a required CI check,
and it must pass before any signer code merges.

**Zeroize.** Rust: `Zeroizing`, `secrecy::SecretBox`, key types that zeroize on drop; no
`Debug`, `Display` or `Clone` on secret types. Kotlin: `ByteArray` filled with zeros in
`finally`. Swift: `[UInt8]` cleared with `memset_s`. No secret is ever a `String`.

## Consequences

- A compromised JS bundle can draw misleading screens, but cannot get a signature without the
  user seeing the Rust summary in a native sheet and passing user presence, and cannot
  remove a red result. Withholding verdicts only produces a visible caution.
- One biometric or passcode prompt per signature.
- The confirmation sheet is built twice, in Compose and SwiftUI, against one data model.

## Alternatives considered

- **Hold-to-sign in JS as the only gate:** any JS code could call `sign` directly.
- **Sign in JS with viem:** puts keys in the least trustworthy layer.
- **Platform crypto in Kotlin/Swift:** two signing implementations, and the summary would come
  from a different decoder than the signer.
- **Key in Secure Enclave / StrongBox:** neither supports secp256k1.
