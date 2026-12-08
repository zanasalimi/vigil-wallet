# API and FFI contracts

Status: frozen for v1. Changes follow [Change policy](#change-policy). The reasoning behind
these contracts is in [the architecture decisions](../decisions/README.md).

## Conventions

- **Transport:** HTTPS only. Plain HTTP is accepted only on loopback in development builds.
- **Versioning:** the major version is the first path segment (`/v1`). `/health` is
  unversioned. Within `v1`, changes are additive only: new endpoints, new optional request
  fields, new response fields, new error codes, new enum values. Anything else is `/v2`, served
  alongside `/v1` for at least six months, with `Deprecation` (RFC 9745) and `Sunset`
  (RFC 8594) headers on `/v1` responses during that time. The signed-payload version is
  independent of the API version.
- **Bodies:** `Content-Type: application/json`, UTF-8, no BOM. Requests with a body and any
  other content type get `unsupported_media_type`.
- **Strict requests:** unknown fields, duplicate keys and trailing data are rejected.
- **Tolerant responses:** clients ignore unknown response fields. An unknown enum value is
  treated as the most cautious known value for that field, never as a safe one.
- **Names:** `snake_case` fields, `kebab-case` path segments.
- **Integers:** any integer whose type can exceed 2^53 − 1 (`u64`, `U256`, chain IDs, block
  numbers, amounts) is a decimal string without sign or leading zeros. Others are JSON numbers.
- **Bytes:** base64url without padding (RFC 4648 §5) unless a field says hex. Hex is lowercase
  without `0x`, except EVM addresses, which are EIP-55 checksummed with `0x`.
- **Times:** protocol timestamps (request headers, signed envelope) are unix seconds. Resource
  timestamps are RFC 3339 in UTC with `Z`, second precision.
- **Every response** carries `Vigil-Request-Id` (UUID v4), `Vigil-Pow-Difficulty` (decimal) and
  `Cache-Control: no-store`.

## Errors

Every non-2xx response has this body and is never signed:

```json
{
  "error": {
    "code": "validation_failed",
    "message": "The request body is invalid.",
    "request_id": "6f1c2d0e-8a4b-4c39-9a57-2f0e5b8d1c44",
    "details": [{ "field": "token", "reason": "too_long" }]
  }
}
```

`message` is a fixed English sentence per code and never echoes input. `details` is present
only for `validation_failed`; `field` is a dotted path, `reason` is one of `required`,
`invalid_format`, `invalid_value`, `too_short`, `too_long`, `out_of_range`.

| Code | HTTP | Meaning |
| --- | --- | --- |
| `bad_request` | 400 | Malformed JSON, missing body, unknown or duplicate fields |
| `validation_failed` | 422 | Well-formed JSON with invalid values |
| `request_headers_missing` | 400 | `Vigil-Timestamp`, `Vigil-Nonce` or `Vigil-Pow` absent or malformed |
| `request_invalid` | 401 | Replayed nonce or origin mismatch (deliberately indistinguishable) |
| `clock_skew` | 401 | `Vigil-Timestamp` outside ±120 s of server time |
| `pow_insufficient` | 401 | Proof of work below the route's current difficulty |
| `not_found` | 404 | No such route |
| `method_not_allowed` | 405 | Route exists, method does not |
| `gone` | 410 | `since` cursor older than the feed's retention |
| `payload_too_large` | 413 | Body over the route's limit |
| `unsupported_media_type` | 415 | Body without `application/json` |
| `rate_limited` | 429 | IP bucket or global limit hit; `Retry-After` in seconds |
| `internal` | 500 | Unexpected server error |
| `unavailable` | 503 | A dependency (Postgres, Redis, RPC) is down; `Retry-After` may be set |

## Request protection

There is no client identity: no device keys, accounts, tokens or cookies. Every `/v1` request
carries the headers below. Canonical string (fields joined by `\n`, no trailing newline):

```
VIGIL-REQUEST-V1
<origin: lowercase scheme://host[:port], port omitted when default>
<METHOD>
<raw path>
<raw query without '?', or empty>
<timestamp>
<nonce>
<lowercase hex SHA-256 of the body bytes; of the empty string if no body>
```

`request_hash = SHA-256(canonical bytes)`; it binds signed responses to the request.

| Header | Format |
| --- | --- |
| `Vigil-Timestamp` | unix seconds, decimal |
| `Vigil-Nonce` | 16 random bytes, base64url, exactly 22 characters |
| `Vigil-Pow` | 8 bytes, base64url, such that `SHA-256("VIGIL-POW-V1\n" ‖ request_hash ‖ pow)` has at least the route's difficulty in leading zero bits |

Window ±120 s; nonces remembered for 300 s. `<origin>` must equal the server's configured
public origin. Path and query must be printable ASCII (0x21..0x7E) and are compared exactly as
sent. Difficulty is per route, default 20, never above 24, announced in `Vigil-Pow-Difficulty`.
IP buckets and global caps per route are configuration, not contract.

## Signed-response envelope

Endpoints marked *signed* return this body with a 2xx status:

```json
{
  "v": 1,
  "kid": "9f3a1c0e5b7d2a46",
  "chain_id": "0",
  "block_number": "0",
  "issued_at": "1765188000",
  "expires_at": "1765188060",
  "body": "eyJmbGFncyI6W10sIm5leHQi...",
  "sig": "q1Jt...Vw"
}
```

| Field | Content |
| --- | --- |
| `v` | payload version, `1` |
| `kid` | 16 lowercase hex: first 8 bytes of SHA-256 of the server's Ed25519 public key |
| `chain_id`, `block_number` | decimal strings; both `"0"` for chain-independent responses |
| `issued_at`, `expires_at` | decimal strings, unix seconds; `expires_at − issued_at ≤ 300` |
| `body` | base64url of the exact JSON bytes of the response body |
| `sig` | base64url of the 64-byte Ed25519 signature over the payload below |

Signed payload, 119 bytes, integers unsigned big-endian:

```
"VIGIL-SIGNED-RESPONSE" 0x00   22 bytes
version                         1 byte   0x01
request_hash                   32 bytes  SHA-256 of the canonical request bytes (computed by the client)
chain_id                        8 bytes
block_number                    8 bytes
issued_at                       8 bytes
expires_at                      8 bytes
body_hash                      32 bytes  SHA-256 of the decoded body bytes
```

The body is parsed only after `verify_signed_response` succeeds.

## Endpoints

No endpoint stores a user address. Bodies carrying addresses are handled in memory and never
logged or cached.

### `GET /health`

Unversioned, no request protection headers, unsigned, rate-limited per client. Each check has a
1 s timeout.

| Status | Body |
| --- | --- |
| 200 | `{"status":"ok","checks":{"postgres":"ok","redis":"ok"}}` |
| 503 | `{"status":"fail","checks":{"postgres":"ok","redis":"fail"}}` |

Values of `checks.*` are `ok` or `fail`. No version, host or timing information.

### `POST /v1/push-tokens`

Registers or refreshes a push token for broadcast wakes. Unsigned. Body limit 1 KiB.

```json
{ "provider": "expo", "token": "ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]" }
```

`provider` is `expo`, `fcm` or `apns`; `token` is 1 to 512 bytes of printable ASCII. Response
`204`. Tokens not refreshed for 60 days are deleted.

### `POST /v1/push-tokens/remove`

Same body. Response `204` whether or not the token was registered, so the endpoint is not an
oracle.

### `GET /v1/flags`

The global flag feed. *Signed*, chain-independent, lifetime 60 s.

| Query | Meaning |
| --- | --- |
| `since` | optional; the `next` cursor of an earlier response. Absent: every currently active flag |

Signed body:

```json
{
  "flags": [{
    "id": "1042",
    "chain_id": "11155111",
    "address": "0x52908400098527886E0F7030069857D2E4169EE7",
    "kind": "transfer_burst",
    "severity": "red",
    "block_number": "7311920",
    "published_at": "2026-12-08T10:00:00Z"
  }],
  "next": "1042",
  "has_more": false,
  "watcher_head": [{ "chain_id": "11155111", "block_number": "7311925" }]
}
```

`kind` is one of `proxy_upgrade`, `ownership_change`, `transfer_burst`, `hacked_list`,
`vault_tx_queued`, `vault_config_change`; `severity` is `caution` or `red`. At most 500 flags
per response; `has_more` means request again with `next`. A `since` older than the 90-day
retention returns `gone`; the client then requests without `since`.

### `POST /v1/approvals`

Approvals of one owner on one chain, computed from logs and forgotten. *Signed*, bound to the
chain and the block it was computed at, lifetime 300 s. Body limit 1 KiB.

```json
{ "chain_id": "11155111", "owner": "0x52908400098527886E0F7030069857D2E4169EE7", "from_block": "0" }
```

Signed body (item fields extensible):

```json
{
  "approvals": [{
    "token": "0x...",
    "spender": "0x...",
    "standard": "erc20",
    "amount": "115792089237316195423570985008687907853269984665640564039457584007913129639935",
    "token_id": null,
    "block_number": "7311000"
  }],
  "to_block": "7311925"
}
```

`standard` is `erc20`, `erc721`, `erc721_all`, `erc1155_all` or `permit2`; `amount` is `null`
where not applicable. The app stores the result and asks next time from `to_block + 1`.

### `POST /v1/vaults/watch`

Adds a vault to the public watch set for 30 days. Unsigned. Body limit 1 KiB.

```json
{ "chain_id": "8453", "safe": "0x...", "delay_module": "0x..." }
```

Response `204`. The backend checks that `delay_module` is enabled on `safe` before watching.
Events on watched vaults appear in the flag feed.

## FFI

Exported by `vigil-core-ffi` through uniffi. Types below are the Rust side; uniffi maps
`Vec<u8>` to `ArrayBuffer` in TypeScript and `ByteArray` / `Data` natively, and `u64` to
`bigint` in TypeScript. Every function catches panics and returns the `Internal` variant of its
error. Error variants carry no secret data and have fixed messages. Records marked
*extensible* may gain fields and enum values additively; unknown reason codes are treated as
blocking.

### TypeScript surface

```rust
#[derive(uniffi::Record)]
pub struct RequestParts {
    pub origin: String,      // lowercase scheme://host[:port]
    pub method: String,      // GET, POST, PUT, DELETE
    pub path: String,        // raw path, printable ASCII
    pub query: String,       // raw query without '?', may be empty
    pub timestamp: u64,      // unix seconds, corrected by the last server Date offset
    pub body: Vec<u8>,       // exact bytes to be sent, empty if none
}

#[derive(uniffi::Record)]
pub struct CanonicalRequest {
    pub bytes: Vec<u8>,
    pub request_hash: Vec<u8>, // 32 bytes, kept to verify the response
    pub nonce: String,         // value for Vigil-Nonce, from OsRng
}

#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum RequestError { InvalidOrigin, InvalidMethod, InvalidPath, InvalidQuery, DifficultyTooHigh, Internal }

#[uniffi::export]
pub fn canonical_request(parts: RequestParts) -> Result<CanonicalRequest, RequestError>;

/// Proof of work: returns the 8-byte `Vigil-Pow` value.
/// Difficulty above 24 is refused.
#[uniffi::export]
pub fn solve_pow(request_hash: Vec<u8>, difficulty: u8) -> Result<Vec<u8>, RequestError>;

#[derive(uniffi::Enum)]
pub enum ResponseBinding {
    ChainIndependent,
    Chain { chain_id: u64, min_block: u64 },
}

#[derive(uniffi::Record)]
pub struct VerifiedResponse {
    pub body: Vec<u8>,
    pub kid: String,
    pub chain_id: u64,
    pub block_number: u64,
    pub issued_at: u64,
    pub expires_at: u64,
}

#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum VerifyError {
    NoTrustAnchor,      // native code has not installed one
    Malformed,          // not parseable, not canonical, or over 1 MiB
    UnsupportedVersion,
    UnknownKey,         // kid not in the installed trust anchor
    KeyExpired,         // pinned key past its not_after
    BadSignature,       // includes a response to a different request
    BindingMismatch,    // wrong chain, or non-zero chain fields where none expected
    StaleBlock,         // block_number < min_block
    ValidityTooLong,    // expires_at <= issued_at or lifetime > 300 s
    NotYetValid,        // issued_at > now + 60 s
    Expired,            // now >= expires_at
    Internal,
}

/// Uses the natively installed trust anchor and the system clock. `chain_time` (newest block
/// timestamp from the app's RPCs) can only move `now` forward. For display only: nothing that
/// gates signing depends on this call.
#[uniffi::export]
pub fn verify_signed_response(
    envelope: Vec<u8>,
    request_hash: Vec<u8>,
    binding: ResponseBinding,
    chain_time: Option<u64>,
) -> Result<VerifiedResponse, VerifyError>;

#[derive(uniffi::Enum)]
pub enum SignRequest {
    Transaction { chain_id: u64, tx: Vec<u8> },      // unsigned EIP-2718 or EIP-155 legacy encoding
    PersonalMessage { chain_id: u64, message: Vec<u8> },
    TypedData { chain_id: u64, json: Vec<u8> },       // EIP-712 JSON
}

#[derive(uniffi::Record)]
pub struct Verdict {
    pub envelope: Vec<u8>,     // signed simulation, risk or intent response
    pub request_hash: Vec<u8>, // hash of the request that produced it
}

/// Extensible. Fields are defined with each decoder.
#[derive(uniffi::Record)]
pub struct Summary { /* decoded, display-ready description of exactly what is signed */ }

/// Extensible.
#[derive(uniffi::Enum)]
pub enum ReasonCode {
    EthSignUnsupported, BinaryMessage, HashShapedMessage, UnsupportedTypedData,
    DomainChainMismatch, DomainIncomplete, ChainIdMismatch, PreEip155,
    Eip7702NotAllowed, RiskRed, IntentMismatch, VerdictUnavailable, SimulationFailed,
}

#[derive(uniffi::Enum)]
pub enum PolicyOutcome {
    Allowed,
    Caution { reasons: Vec<ReasonCode> },
    Blocked { reasons: Vec<ReasonCode> },
}

#[derive(uniffi::Record)]
pub struct Prepared {
    pub summary: Summary,
    pub outcome: PolicyOutcome,
    pub digest: Vec<u8>,  // SHA-256("vigil-sign-v1" || kind || chain_id u64 BE || payload)
}

#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum SignError {
    Refused { reasons: Vec<ReasonCode> },  // never signable
    Blocked { reasons: Vec<ReasonCode> },  // red or intent mismatch
    ConfirmationInvalid,
    Locked,
    Internal,
}

/// Advisory preview for in-app screens. Runs the same decoder and policy as `Session::prepare`.
#[uniffi::export]
pub fn summarize(request: SignRequest, verdicts: Vec<Verdict>) -> Result<Prepared, SignError>;
```

### Native signer surface (Kotlin and Swift only)

Not present in the TypeScript bindings. PINs are 6 ASCII digits or an alphanumeric passcode of
8 to 64 printable ASCII characters, passed as bytes from the native PIN pad so the caller can
wipe its buffer; Rust moves them into `Zeroizing` storage immediately. The native module
persists the attempt counter before calling any function that takes a PIN.

```rust
#[derive(uniffi::Enum)]
pub enum SlotId { A, B }

#[derive(uniffi::Enum)]
pub enum WordCount { Twelve, TwentyFour }

#[derive(uniffi::Enum)]
pub enum HardwareKind {
    Hmac,  // Android: input is 32 bytes, return HMAC-SHA256 under Keystore key kek.<slot>
    Ecdh,  // iOS: input is a 65-byte SEC1 point, return the 32-byte ECDH x-coordinate with Enclave key kek.<slot>
}

#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum HardwareError { Unavailable, Invalidated, Failed }

/// Implemented in Kotlin and Swift; called by Rust during key derivation.
#[uniffi::export(with_foreign)]
pub trait HardwareBinding: Send + Sync {
    fn kind(&self) -> HardwareKind;
    fn derive(&self, slot: SlotId, input: Vec<u8>) -> Result<Vec<u8>, HardwareError>;
}

#[derive(uniffi::Enum)]
pub enum TrustAnchor {
    Bundled,                          // keys compiled into vigil-core
    Custom { public_key: Vec<u8> },   // 32-byte Ed25519 key confirmed in the native flow
}

/// Replaces the process-wide trust anchor.
#[uniffi::export]
pub fn install_trust_anchor(anchor: TrustAnchor) -> Result<(), VerifyError>;

#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum KeyError { InvalidEntropy, InvalidPin, PinsEqual, IndexOutOfRange, Hardware, Locked, NotAvailable, Internal }

#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum UnlockError { WrongPin, Corrupted, UnsupportedVersion, Hardware, Internal }

#[derive(uniffi::Record)]
pub struct KdfParams { pub memory_kib: u32, pub iterations: u32, pub parallelism: u8 }

/// Smallest parameters at or above the floor that take at least 500 ms on this device.
#[uniffi::export]
pub fn calibrate_kdf() -> Result<KdfParams, KeyError>;

/// BIP-39 entropy. No Debug, Display or Clone; zeroized on drop.
#[derive(uniffi::Object)]
pub struct Seed { /* Zeroizing<Vec<u8>> */ }

#[uniffi::export]
impl Seed {
    #[uniffi::constructor]
    pub fn generate(word_count: WordCount) -> Result<Arc<Self>, KeyError>;   // OsRng
    #[uniffi::constructor]
    pub fn from_entropy(entropy: Vec<u8>) -> Result<Arc<Self>, KeyError>;    // 16 or 32 bytes
}

/// Inner blobs; the native module applies the outer hardware wrap before storing.
#[derive(uniffi::Record)]
pub struct Provisioned {
    pub slot_a: Vec<u8>,               // 582 bytes
    pub slot_b: Vec<u8>,               // 582 bytes, sealed under a discarded random key
    pub store_a: Vec<u8>,              // sealed persona store
    pub store_b: Vec<u8>,
    pub install_salt: Vec<u8>,         // 32 bytes
    pub filter: Vec<u8>,               // union filter with 256 inserts from each slot
}

#[uniffi::export]
pub fn provision(
    seed: Arc<Seed>,
    pin: Vec<u8>,
    params: KdfParams,
    presence_key_a: Vec<u8>,  // 65-byte SEC1 public keys of the per-slot presence keys
    presence_key_b: Vec<u8>,
    hardware: Arc<dyn HardwareBinding>,
) -> Result<Provisioned, KeyError>;

/// Push handler, app locked: verifies a flag-feed response against the installed trust anchor
/// and reports whether any flag hits the install's union filter. Every vault flag counts as a
/// hit.
#[uniffi::export]
pub fn wake_matches(
    envelope: Vec<u8>,
    request_hash: Vec<u8>,
    install_salt: Vec<u8>,  // 32 bytes
    filter: Vec<u8>,        // 4 KiB counting Bloom filter
) -> Result<bool, VerifyError>;

/// Two Argon2id runs, two hardware derivations and two AEAD opens, whatever the PIN.
#[uniffi::export]
pub fn unlock(
    pin: Vec<u8>,
    slot_a: Vec<u8>,
    slot_b: Vec<u8>,
    hardware: Arc<dyn HardwareBinding>,
) -> Result<Arc<Session>, UnlockError>;

/// Keys come from the two biometric blobs, unwrapped natively after one prompt.
#[uniffi::export]
pub fn unlock_with_keys(
    key_a: Vec<u8>,
    key_b: Vec<u8>,
    slot_a: Vec<u8>,
    slot_b: Vec<u8>,
) -> Result<Arc<Session>, UnlockError>;

#[derive(uniffi::Enum)]
pub enum Confirmation {
    /// DER P-256 signature by the slot's presence key over "VIGIL-CONFIRM-V1\n" || digest.
    Presence { signature: Vec<u8> },
    /// Native PIN pad fallback on devices without biometrics or passcode.
    Pin { pin: Vec<u8> },
}

#[derive(uniffi::Record)]
pub struct SealedPersona { pub slot: Vec<u8>, pub store: Vec<u8> }

/// Decrypted slot contents. Zeroized on lock() and on drop. After lock(), every method
/// returns Locked.
#[derive(uniffi::Object)]
pub struct Session { /* Mutex<Option<SlotContents>> */ }

#[uniffi::export]
impl Session {
    pub fn slot(&self) -> SlotId;
    /// EIP-55 address at m/44'/60'/0'/0/index; index < 2^31.
    pub fn address(&self, index: u32) -> Result<String, KeyError>;
    pub fn prepare(&self, request: SignRequest, verdicts: Vec<Verdict>) -> Result<Prepared, SignError>;
    /// Repeats prepare, verifies the confirmation, returns the signed transaction or signature.
    pub fn sign(
        &self,
        request: SignRequest,
        verdicts: Vec<Verdict>,
        confirmation: Confirmation,
        hardware: Arc<dyn HardwareBinding>,
    ) -> Result<Vec<u8>, SignError>;
    /// Persona store: decrypts to the CBOR document, or seals a document to the fixed size.
    pub fn store_open(&self, sealed: Vec<u8>) -> Result<Vec<u8>, KeyError>;
    pub fn store_seal(&self, document: Vec<u8>) -> Result<Vec<u8>, KeyError>;
    /// Re-seals this slot. Refused if `new_pin` opens `other_slot`; the check is a counted attempt.
    pub fn change_pin(
        &self,
        new_pin: Vec<u8>,
        other_slot: Vec<u8>,
        hardware: Arc<dyn HardwareBinding>,
    ) -> Result<Vec<u8>, KeyError>;
    /// Slot A only (NotAvailable in B): seals the decoy persona under a duress PIN.
    pub fn seal_decoy(
        &self,
        duress_pin: Vec<u8>,
        presence_key_b: Vec<u8>,
        hardware: Arc<dyn HardwareBinding>,
    ) -> Result<SealedPersona, KeyError>;
    /// Replaces this slot's 256 inserts in the install's union filter with its current
    /// spenders and flagged tokens, padded with random entries. Vaults are never inserted.
    pub fn update_filter(&self, install_salt: Vec<u8>, filter: Vec<u8>) -> Result<Vec<u8>, KeyError>;
    /// Slot KEK, for wrapping under the biometric key when the user enrols this slot.
    pub fn biometric_key(&self) -> Result<Vec<u8>, KeyError>;
    pub fn lock(&self);
}
```

The persona data key never leaves Rust: native code stores the sealed store bytes and hands
the opened CBOR document, which holds no secrets, to JS. Seed display and backup export are
added to this surface with their features.

## Change policy

This file changes only through a PR that updates the affected implementations, tests and,
when a decision changes, its ADR. Additive changes follow the versioning rule above. Changing a
byte layout, canonical string or verification rule requires a new payload or request version
(`VIGIL-REQUEST-V2`, payload version `0x02`), never an edit in place.
