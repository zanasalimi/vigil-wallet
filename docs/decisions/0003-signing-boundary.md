# 0003. Signing boundary

- Status: Accepted, amended by [0019](0019-per-address-risk-verdicts-and-local-intent.md)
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
request, verdicts, ──▶ session.prepare(request, verdicts, ctx) ──▶ decode, policy, digests
context                native sheet renders Rust summary ◀──────── Prepared
                       tap or hold by outcome, then user presence
                       (presence key signs CONFIRM || confirm_digest)
                       session.sign(..., confirm_digest, confirmation) ▶ rebuild, compare,
◀── signature ──────────────────────────────────────────────────── verify confirmation, sign
```

1. JS may call `summarize` for an in-app preview. It is advisory; nothing depends on it.
2. `prepare` decodes the exact bytes, evaluates policy and returns the summary, the policy
   outcome, `digest = SHA-256("vigil-sign-v1" || kind || chain_id as u64 big-endian ||
   payload)` and a `confirm_digest` that hashes `digest` together with every field of the
   summary and outcome, so a confirmation covers exactly the sheet the user saw. The context
   carries what only the app knows (requester, token metadata, findings such as a lookalike
   recipient); it can add warnings and display data, never lower an outcome.
3. The **confirmation sheet is native** (Jetpack Compose, SwiftUI), drawn only from
   `Prepared`, with warnings pinned above the scroll area, `FLAG_SECURE` on Android and
   capture blocking on iOS. The control follows the outcome: *safe* is a tap on "Sign",
   *caution* is a 1.2 s hold, *blocked* shows the reason and no confirm control. A hold adds
   friction where a careless tap is the risk; on a safe outcome, which only a plain send to a
   listed asset with a matching verified simulation can reach, it would train users to hold
   through everything. User presence follows either control.
4. **User presence per signature.** A per-slot hardware P-256 *presence key* requires user
   authentication for every use: Android Keystore with `setUserAuthenticationParameters(0,
   BIOMETRIC_STRONG | DEVICE_CREDENTIAL)` used through `BiometricPrompt` with a
   `CryptoObject`; iOS Secure Enclave with `.userPresence`. It signs
   `"VIGIL-CONFIRM-V1\n" || confirm_digest`. The Android key is created with
   `setInvalidatedByBiometricEnrollment(false)`: it already accepts the device credential,
   and whoever can enrol a new fingerprint holds that credential, so invalidation would only
   lock the user out. The native PIN pad is always accepted instead of presence, and `sign`
   then re-derives the slot key from it as a counted attempt.
   *No screen lock.* A device without a screen lock cannot create authentication-bound keys.
   Setup still proceeds: no presence keys are created, the slots record none, and every
   signature is confirmed with the Vigil PIN, with a notice recommending a screen lock. This
   is no weaker than the PIN path every device needs anyway, because removing a screen lock
   later invalidates presence keys on both platforms. When a screen lock appears or a
   presence key stops working, the native module creates new presence keys and re-seals the
   open slot with `replace_presence_key`, which requires the PIN, because a presence key
   installed without it would let code running in the app replace the confirmation step.
   The other slot is re-sealed on its next unlock, so both personas behave alike.
5. `sign` rebuilds `Prepared` from the same inputs, refuses unless its `confirm_digest`
   equals the one confirmed (an expired verdict or a changed fee needs a new confirmation),
   verifies the confirmation against the presence public key stored inside the slot or the
   PIN, and only then signs: secp256k1 via `k256`, RFC 6979 nonces, low-s.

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
  verified body names the same digest, chain and signer address. The server computes that
  digest from the bytes it simulated, so a verdict for one transaction cannot be attached to
  another. Red, or an intent mismatch, blocks.
  Missing, invalid or expired verdicts give *caution: could not check*.
- *Combination:* the outcome is the most severe of the local decoder's finding and the
  verdict. A green verdict never lowers a local red, caution or refusal. Findings that only
  the app can make (a lookalike recipient, a changed ENS record, RPC sources disagreeing) are
  passed in and can only raise the outcome; leaving them out never makes it safer than the
  core's own rules allow.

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
- One biometric or passcode prompt per signature; on a device without a screen lock, one
  Vigil PIN entry and its 500 ms key derivation per signature.
- Any change between review and signing, including a verdict expiring, asks the user to
  confirm again.
- The confirmation sheet is built twice, in Compose and SwiftUI, against one data model.

## Alternatives considered

- **Hold-to-sign in JS as the only gate:** any JS code could call `sign` directly.
- **Sign in JS with viem:** puts keys in the least trustworthy layer.
- **Platform crypto in Kotlin/Swift:** two signing implementations, and the summary would come
  from a different decoder than the signer.
- **Key in Secure Enclave / StrongBox:** neither supports secp256k1.
- **Hold to confirm on every outcome:** the same gesture for safe and risky requests stops
  carrying a signal.
- **Refusing setup on devices without a screen lock:** the PIN path has to exist anyway for
  devices whose lock is removed later, so refusing would exclude users without adding
  protection.
- **A confirmation over `digest` alone:** the user could confirm one sheet and have the
  signature released under a different outcome or context.
