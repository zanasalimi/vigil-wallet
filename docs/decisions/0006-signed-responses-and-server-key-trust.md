# 0006. Signed responses, key pinning, rotation and self-host trust

- Status: Accepted
- Date: 2026-12-08

## Context

Simulation results, risk verdicts and alerts change how hard it is to sign. TLS alone does not
protect them from a compromised proxy, a mis-issued certificate or a user tricked into
pointing the app at a hostile backend. A valid signature is also not enough: an old "safe"
verdict must not be replayable for another transaction, chain or block.

## Decision

**Algorithm.** Ed25519 (RFC 8032, pure, not prehashed). The server key is a software key, so
hardware support is irrelevant. Signing and verification with `ed25519-dalek` 2.x; the
verifier uses `verify_strict` (rejects small-order keys and non-canonical signatures).

**Signed payload (119 bytes, integers unsigned big-endian):**

| Offset | Size | Field |
| --- | --- | --- |
| 0 | 22 | domain tag, ASCII `VIGIL-SIGNED-RESPONSE` followed by `0x00` |
| 22 | 1 | payload version `0x01` |
| 23 | 32 | request hash: SHA-256 of the canonical request bytes ([0005](0005-anonymous-request-protection.md)) |
| 55 | 8 | chain ID, `0` for chain-independent responses |
| 63 | 8 | block number the answer was computed at, `0` when chain-independent |
| 71 | 8 | `issued_at`, unix seconds |
| 79 | 8 | `expires_at`, unix seconds |
| 87 | 32 | body hash: SHA-256 of the exact body bytes |

All fields are fixed-length, so the concatenation is unambiguous. The request hash is never
sent by the server; the client computes it from the request it made, so a response can only
answer the request that carried that nonce.

**Envelope.** The HTTP body of every signed endpoint is the JSON envelope in
[the API contract](../api/contracts.md#signed-response-envelope). The inner body travels as
base64url so its bytes, and therefore its hash, survive any JSON handling.

**Verification** (`vigil-core`), in order, stopping at the first failure: strict envelope
parse (unknown fields, duplicates, padding and non-canonical base64 rejected, envelope ≤ 1 MiB)
→ version → key lookup by `kid` in the installed trust anchor → key `not_after` →
`verify_strict` over the rebuilt payload → chain binding (expected chain ID and
`block_number ≥ min_block`, or both zero when chain-independent) → time. Time uses
`now = max(system clock read by Rust, newest block timestamp from the app's own RPCs)`; a
caller can only push `now` forward, which can only expire responses. Rejected when
`expires_at ≤ issued_at`, `expires_at − issued_at > 300 s`, `issued_at > now + 60 s` or
`now ≥ expires_at`.

**Who decides what.** The trust anchor (bundled keys, or one confirmed custom key) is installed
into `core-ffi` by the native signer module at startup and after a backend change; the
TypeScript surface cannot set or pass it. JS may call `verify_signed_response` to display
responses, but nothing that gates signing depends on that call: simulation, risk and intent
verdicts are re-verified inside `Session::prepare` and `Session::sign`, which also require the
verified body to name the digest and chain being signed, and never let a green verdict lower a
local red or refusal ([0003](0003-signing-boundary.md)).

Any failure, an unsigned response or an error response from a signed endpoint means the
backend is unavailable for that decision, never that the answer was safe.

**Key ID and fingerprint.** Fingerprint = SHA-256 of the 32-byte public key, displayed as 64
lowercase hex characters in 16 groups of 4. `kid` = first 8 bytes of it, 16 hex characters,
used only for lookup.

**Pinning.** `vigil-core` compiles in a list of `(public_key, not_after)`. Release builds hold
the current production key and the next one. A committed development key, labelled as such,
is pinned only in development builds through a `dev-key` feature; a release check fails if its
`kid` is present. `not_after` (at most 18 months after the release that adds the key) bounds
how long an un-updated app trusts a retired or leaked key.

**Rotation.** Generate the next key offline → ship a release pinning it alongside the current
one → switch the server once that release is the minimum supported → remove the old key in a
later release. Compromise: switch to the next key immediately and ship a release without the
old one; residual exposure is limited by `not_after`.

**Custody.** `vigil-api` reads a base64url 32-byte seed from the file named by
`VIGIL_SIGNING_KEY_FILE` (a Compose secret), wraps it in `SigningKey` with `zeroize`, and
refuses to start without it. The key is never logged, never in an image, never in the
repository except the development key. `vigil-api key generate` and `vigil-api key show`
print the public key and fingerprint for operators. The server accepts the development key only
when built with its `dev-key` feature, which the container image takes from the
`VIGIL_API_FEATURES` build argument and leaves off by default.

**Self-hosted backends.** Configured only in a native settings flow behind the native PIN: the
user enters the URL, the native module fetches the server's public key from a key-discovery
endpoint (unauthenticated and unsigned is acceptable, because the fingerprint confirmation is
the control; it must be added to the API contract before this feature ships), shows its fingerprint
in a native view and requires the user to confirm it against the one their server printed.
The URL and key are stored by the native module in Keychain / Keystore-protected storage,
outer-wrapped with AES-GCM or ECIES as in [0004](0004-key-storage-and-persona-partitioning.md),
so tampering is detected and the setting reverts to the bundled backend. The confirmed key
becomes the only trust anchor for that backend; bundled keys are not accepted for it. A
persistent "Custom backend" banner is shown. URL and key can never be set from JS, a deep
link, a QR code or a WalletConnect request. Release builds refuse the development key as a
custom key.

## Consequences

- A stolen TLS session or hostile proxy can only drop responses, which the app already treats
  as unavailable.
- Each signed response costs one Ed25519 signature on the server and one verification in the app.
- A device clock more than 60 s behind makes fresh responses look not yet valid unless a
  recent block timestamp is available. The verifier deliberately ignores the server's `Date`
  header, which is unauthenticated; that header only corrects the timestamps of outgoing
  requests.

## Alternatives considered

- **ECDSA P-256 for the server key:** no benefit without hardware, and nonce misuse risk.
- **JWS / JWT:** algorithm agility, header confusion and JSON canonicalisation issues for no gain.
- **TLS certificate pinning instead of response signing:** breaks self-hosting behind standard
  proxies and protects transport, not the stored answer's binding to a request.
- **Trust on first use for custom backends:** silently trusts whoever answers first.
