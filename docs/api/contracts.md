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
  numbers, amounts) is a decimal string without sign or leading zeros; the only signed integers
  are the balance deltas of `/v1/simulate`. Others are JSON numbers.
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

Registers or refreshes a push token for broadcast wakes. Unsigned, carries the request protection
headers. Body limit 1 KiB. Configured at 10 requests a minute per client.

```json
{ "provider": "expo", "token": "ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]", "platform": "android" }
```

| Field | Rule |
| --- | --- |
| `provider` | required; only `expo` is supported. Every token is sent through the Expo push service, which refuses a whole request over one token it cannot route, so raw FCM and APNs tokens are refused |
| `token` | required; 1 to 512 bytes, of the form `ExponentPushToken[` + one or more of `A-Z a-z 0-9 _ -` + `]` |
| `platform` | optional; `android` or `ios`. Android gets a data-only wake, iOS a background push at normal priority, and a token with no platform the Android shape plus the background flag. Registering a token again without `platform` keeps the one it has |

Response `204`, empty. Registering a token that exists refreshes it. Errors: `bad_request` for
malformed JSON, unknown or duplicate fields; `validation_failed` with `provider` and
`invalid_value` for any provider but `expo`, `token` and `required`, `too_short`, `too_long` or
`invalid_format`, or `platform` and `invalid_value`; `unavailable` when the database is down; and
the common request protection, size and rate errors.

The wake carries `{"v":1}` and no text, never anything about a flag. Vault flags wake devices at
most 3 times an hour per vault and 30 times an hour per chain; a vault flag the allowance refuses is
deferred and sent when the window frees, at most an hour late. Ownership and upgrade flags have
their own allowance of 12 an hour per chain. A wake that fails to send backs off from 10 seconds to
5 minutes. The flags themselves are always in the feed. Clients renew a registration 20 to 30 days after the last one. Tokens not refreshed for
60 days are deleted, and so is a token the push service reports as gone or refuses on its own,
only when the service accepts other tokens in the same wake. Invalid credentials never delete a
token; they raise an operator warning. Dead-token deletions share a cap of 100 per wake, and a page
the service keeps refusing is skipped after three wakes. Registering a token costs two more
proof-of-work bits than other routes.

### `POST /v1/push-tokens/remove`

Same body, limits and validation. Removes the token, if registered. Response `204` whether or
not the token was registered, so the endpoint is not an oracle.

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
    "published_at": "2026-12-08T10:00:00Z",
    "facts": { "victims": 31, "window_seconds": 240, "recipients": 2 }
  }],
  "next": "1042",
  "has_more": false,
  "watcher_head": [{ "chain_id": "11155111", "block_number": "7311925" }]
}
```

`kind` is one of `proxy_upgrade`, `ownership_change`, `transfer_burst`, `hacked_list`,
`vault_tx_queued`, `vault_config_change`, `vault_no_expiry`; `severity` is `caution` or `red`. At most 500 flags
per response; `has_more` means request again with `next`. A `since` older than the 90-day
retention returns `gone`; the client then requests without `since`.

`facts` depends on `kind`. Addresses are EIP-55, 256-bit and 64-bit values are decimal strings, counts are
JSON numbers, and the app treats every field as advisory: it reads the chain before it shows a number
or a vault state, and it never displays free text from the feed. `watcher_head` is the block the watcher
has read to on each chain, which is how the app shows "watcher last seen".

| `kind` | `facts` |
| --- | --- |
| `hacked_list` | `reference`: id of the reviewed list entry, at most 64 characters of `[a-z0-9-]` |
| `transfer_burst` | `victims`, `window_seconds`, `recipients` |
| `proxy_upgrade` | `previous_implementation`, `new_implementation`: addresses, or `null` |
| `ownership_change` | `previous_owner`, `new_owner` |
| `vault_tx_queued` | `delay_module`, `queue_nonce`, `queued_at` (unix seconds), `tx_hash` (the Delay's stored hash, lowercase hex without `0x`), `to`, `value`, `operation` (`0` or `1`) |
| `vault_config_change` | `delay_module`, `change`, `value` (string or `null`) |
| `vault_no_expiry` | `delay_module`: a watched Delay whose `txExpiration` is zero |

`change` is one of `delay_cooldown_set`, `delay_expiration_set`, `delay_nonce_set`,
`delay_module_enabled`, `delay_module_disabled`, `delay_owner_changed`, `safe_owner_added`,
`safe_owner_removed`, `safe_threshold_changed`, `safe_module_enabled`, `safe_module_disabled`,
`safe_guard_changed`, `safe_fallback_changed`. For vault kinds `address` is the Safe. A guardian
who cancels a queued item by moving the Delay's `txNonce` produces a `delay_nonce_set` flag of
their own.

One flag per chain, address and kind per hour, except `vault_tx_queued` (one per queue item) and
`transfer_burst` (published again only when `victims` has doubled).

A `transfer_burst` flag means at least 20 distinct owners, each holding at least one whole token
unit a day earlier and neither a recipient nor the sender of the transaction, were drained within
ten minutes through one caller to at most three recipients. The caller is the top-level
transaction target. The thresholds are in the watcher's configuration.

### `POST /v1/approvals`

Approvals of one owner on one chain, computed from logs and forgotten. *Signed*, bound to the
chain and the head block the server computed at, lifetime 300 s. Body limit 1 KiB.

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
    "block_number": "7311000",
    "approved_at": "2026-10-01T08:00:00Z",
    "token_listed": true
  }],
  "risk": [{
    "spender": "0x...",
    "level": "caution",
    "kind": "contract",
    "reasons": ["spender_unknown"],
    "source": "none",
    "age_days": 3
  }],
  "risk_complete": true,
  "to_block": "7311925",
  "head_block": "7312000",
  "has_more": true
}
```

`standard` is `erc20`, `erc721`, `erc721_all`, `erc1155_all` or `permit2`; `amount` is `null`
where not applicable.

| Field | Content |
| --- | --- |
| `approved_at` | RFC 3339 of the log's block, for sorting and the age shown in a row; `null` when the block's time could not be read in time |
| `token_listed` | whether the token is on the reviewed token list for the chain, for `erc20` and `permit2` rows; `null` for NFT standards, which the list does not cover. Any contract can emit an `Approval` event naming the owner, so a row is not proof the token is real: the app shows an unlisted token as unverified |
| `risk` | one entry per distinct spender of this page, role `spender`, with the level, reasons, `source` and `age_days` of [`GET /v1/risk`](#get-v1riskchainaddress); at most 40 (the request's upstream read budget), display only on the Approvals screen and never used for signing. A spender with no entry was not read within the budget or in time |
| `risk_complete` | `true` when every distinct spender has an entry in `risk`; `false` when some were left out, which the app treats as unchecked and never as safe |
| `to_block` | the last block whose logs are all in this answer; at most `head_block` |
| `head_block` | the chain head the scan ran against; the envelope's `block_number` is the same |
| `has_more` | the scan stopped before `head_block`, because its time budget (5 s) ran out or a log request failed after the first; request again from `to_block + 1` |

The server reads logs in chunks of `VIGIL_LOG_CHUNK_BLOCKS` blocks (default 2,000, at most
100,000), which fit the range limits of free RPC plans, and halves a chunk the node still
refuses. It keeps no state between pages: no cursor and no address stored. More than 1,000
approvals or 50,000 logs in one answer, or an answer over 256 KiB, is `unavailable`, and the app
indexes the same logs through its own RPC. The amounts are advisory: the app reads the chain
before it shows any row, because a revoke in a later page is not in an earlier one.

`GET /v1/approvals` does not exist: the owner stays in the body so the address never reaches a
URL or an access log.

### `GET /v1/risk/{chain}/{address}`

The risk verdict of one address on one chain. *Signed*, bound to the chain and the head block
the facts were read at, lifetime 300 s. No body, no query except `role`. The address is a
contract the user is about to deal with, so it is in the path; the server logs the route
template only, never the path.

| Part | Rule |
| --- | --- |
| `chain` | decimal chain ID of a [supported chain](#supported-chains) |
| `address` | EIP-55 checksummed; any other spelling is `validation_failed` (`address`, `invalid_format`) |
| `role` | optional: `spender` (default), `target`, `recipient`; anything else is `validation_failed` (`role`, `invalid_value`) |

Signed body:

```json
{
  "verdict": "risk",
  "chain_id": "11155111",
  "address": "0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E",
  "role": "spender",
  "level": "caution",
  "kind": "contract",
  "reasons": ["unverified_contract", "spender_young"],
  "facts": {
    "age_days": 3,
    "source": "none",
    "upgradeable": false,
    "implementation": null,
    "token_list": "unlisted",
    "phishing": false,
    "env_opcodes": false
  },
  "checked_at": "2026-12-08T10:00:00Z"
}
```

| Field | Content |
| --- | --- |
| `verdict` | always `risk`, so a body from another endpoint is never read as a risk verdict |
| `chain_id`, `address`, `role` | echo of the request |
| `level` | `safe`, `caution` or `red`: the most severe of `reasons`, `safe` when empty |
| `kind` | `eoa` or `contract`; an account with delegated code (EIP-7702) is `contract` |
| `reasons` | [registry](#reason-codes) wire names, most severe first, at most 16 |
| `facts.age_days` | JSON number, whole days since the first block with code; `null` for an EOA or when not found. When the search for that block runs out of time the age is taken from the latest block known to have code, so it can only be too low |
| `facts.source` | `full`, `partial`, `none`, or `unknown` when Sourcify did not answer |
| `facts.upgradeable`, `facts.implementation` | the EIP-1967 implementation slot holds an address; `implementation` is that address, else `null` |
| `facts.token_list` | `listed` (the reviewed token list), `unlisted`, or `not_a_token` (an EOA) |
| `facts.phishing` | the address is on the watcher's hacked list |
| `facts.env_opcodes` | always `false` here: only a simulation sees which opcodes run |
| `checked_at` | RFC 3339; the oldest upstream read behind the facts |

Reasons by role:

- every role: `phishing_address`, `hack_flag_red`, `hack_flag_caution`, `unverified_contract`,
  `upgradeable_contract`, `risk_incomplete`;
- `spender` adds `spender_is_eoa`, `spender_young` (a contract under 7 days old) and
  `spender_unknown` (a contract that is not both source-verified and at least 30 days old).

The server never answers `safe` for a contract it could not fully read: if Sourcify or the age
read fails, `source` is `unknown` or `age_days` is `null` and `risk_incomplete` is present. If the
RPC fails the answer is `unavailable`. Age and source are cached in `contract_risk` (the first
block for good, the source for 24 hours when verified and 1 hour when not). A second check of the
same contract therefore asks Sourcify nothing and searches no history. The facts are read side by
side and the answer is given within 3.7 seconds: a Sourcify answer that is late is left unknown
in that response, still fetched and stored for the next one, and after a failed answer Sourcify is
not asked again for 30 seconds. Upstream calls go only to the configured RPC and the Sourcify host,
without redirects, with responses capped at 1 MiB. A request with a body is `bad_request`.

### `POST /v1/vaults/watch`

Adds a vault to the public watch set for 30 days. Unsigned. Body limit 1 KiB.

```json
{ "chain_id": "8453", "safe": "0x...", "delay_module": "0x..." }
```

Response `204`. The backend checks that `delay_module` is enabled on `safe` and that the module's
`avatar` and `target` are both `safe`; otherwise `validation_failed` on `delay_module`. The proof of
work costs two bits more than other routes. A vault the set already holds answers `204` without a chain read, so the answer and its timing do
not depend on whether a check ran and do not show the vault's current state; the sweep below keeps
entries honest. A new vault must pass the check. A registered vault is never evicted to make room:
the set holds at most 1,000 live entries per chain on a testnet and 10,000 on a mainnet, and a new
vault beyond that answers `503` `unavailable` and the server logs `watch_set_full` with the chain id
only. The app then shows that alerts are not active for the vault. Registering again extends the
entry to 30 days. An entry that lapses is kept for 30 days more and re-registers without free room.
Events on watched vaults appear in the flag feed.

Every ten minutes a sweep re-runs the full vault check (threshold 2 included) on 100 random live
entries. An entry is deleted only after it fails twice on a fresh head; an unreachable node never
removes one, and pad vaults in their final state are never removed. The route carries no install,
device or token identity, and it is anonymous under the same proof of work and request nonce as the
other routes. Every persona registers four vaults, real or pad, in random order (the pads are inert
Safes that every install shares), so the number of registrations does not show how many vaults a
persona has.

### `POST /v1/vaults/queue`

The queued items of one Delay module, read from its logs and state at one block and forgotten.
*Signed*, bound to the chain and the head block it was read at, lifetime 60 s. Body limit 1 KiB.
An accelerator: the app checks every item against the chain and has a path that uses RPC alone.

```json
{ "chain_id": "84532", "safe": "0x...", "delay_module": "0x...", "from_nonce": "0" }
```

Signed body:

```json
{
  "queue_nonce": "7", "tx_nonce": "5", "cooldown": "172800", "expiration": "604800",
  "items": [{
    "nonce": "5", "tx_hash": "9c1d...e2", "to": "0x...", "value": "2000000000000000000",
    "data": "Kz...", "operation": 0, "queued_at": "2026-12-08T10:00:00Z",
    "block_number": "7311920", "tx_from": "0x..."
  }],
  "to_nonce": "7", "has_more": false
}
```

`queue_nonce`, `tx_nonce`, `cooldown` and `expiration` are the Delay's values at the envelope's block.
`tx_hash` is the Delay's stored hash for the nonce, lowercase hex without `0x`. `data` is base64url
without padding, `null` above 4 KiB; the app reads that log through RPC. `tx_from` is the sender of the
queueing transaction, `null` when it could not be read in time. Items are the nonces from
`from_nonce` up to `queue_nonce`, at most 200 per answer and 256 KiB; while `has_more` is true, ask
again from `to_nonce`. The server never reports an item as executed or cancelled. A module that is
not a Delay acting on `safe` alone is `validation_failed` on `delay_module`; an unreachable node is
`unavailable`, never an empty list.

### `POST /v1/simulate`

Simulates one unsigned transaction for one sender at the chain head. *Signed*, bound to the
chain and the block simulated, lifetime at most 60 s. Body limit 192 KiB.

```json
{ "chain_id": "11155111", "from": "0x52908400098527886E0F7030069857D2E4169EE7", "tx": "AvhvgwCqNg..." }
```

An optional `intent` states what the user set out to do, so the server can say when the
simulation shows something else:

```json
{ "kind": "send", "asset": "native", "to": "0x...", "amount": "10000000000000000" }
{ "kind": "send", "asset": "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238", "to": "0x...", "amount": "5000000" }
{ "kind": "approve", "token": "0x...", "spender": "0x...", "amount": "100000000" }
{ "kind": "swap", "sell": "native", "sell_amount": "1000000000000000000", "buy": "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238", "buy_min": "2900000000" }
```

`asset`, `sell` and `buy` are `native` or a token address; `buy_min` is optional. Amounts are decimal strings without leading zeros. A field that does not belong to the kind is `validation_failed`.
Any other `kind`, a missing field or an unknown field is `validation_failed`. The intent is
part of the request, so the signed answer is bound to it.

`chain_id` is a [supported chain](#supported-chains). `tx` is the unsigned EIP-2718 typed or
EIP-155 legacy encoding, at most 128 KiB decoded, whose own chain ID equals `chain_id`. The
transaction runs on the latest block with the nonce and base-fee checks disabled, so a queued
or replacement transaction simulates like the next one.

The server computes the digest itself from the bytes it executed, with the formula in
[Signing digests](#signing-digests); the request never carries one. A client therefore cannot
obtain a verdict that names one transaction while describing another.

Signed body:

```json
{
  "verdict": "simulation",
  "digest": "3f0c5e8a9b1d2c4e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6",
  "from": "0x52908400098527886E0F7030069857D2E4169EE7",
  "status": "success",
  "revert_data": null,
  "gas_used": "46109",
  "base_fee_per_gas": "1000000000",
  "block_gas_limit": "60000000",
  "deltas": [
    { "standard": "native", "token": null, "token_id": null, "amount": "-10000000000000000" },
    { "standard": "erc20", "token": "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238", "token_id": null, "amount": "5000000" }
  ],
  "approvals": [{
    "standard": "erc20",
    "token": "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238",
    "spender": "0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E",
    "token_id": null,
    "amount": "100000000",
    "granted": true
  }],
  "risk_reasons": ["spender_unknown", "unlimited_approval"],
  "implementations": [
    { "kind": "proxy", "proxy": "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238", "implementation": "0x7b79995e5f793A07Bc00c21412e50Ecae098E7f9" }
  ]
}
```

| Field | Content |
| --- | --- |
| `verdict` | always `simulation`, so a signed body from another endpoint is never read as a verdict |
| `digest` | 64 lowercase hex characters |
| `from` | the sender the transaction was simulated for |
| `status` | `success`; `reverted` (execution reverted or ran out of gas); `error` (rejected before execution, such as a balance below value plus fee, or more than 128 deltas or approvals) |
| `revert_data` | hex of the revert data, at most 1,024 bytes, for `reverted` only, else `null`. The app's core decodes `Error(string)` and `Panic(uint256)` itself and sanitises the text |
| `gas_used`, `base_fee_per_gas`, `block_gas_limit` | decimal strings, from the simulated block |
| `deltas` | net balance changes of `from`, excluding the transaction fee; zero changes are omitted; at most 128 |
| `approvals` | allowance and operator changes where `from` is the owner; at most 128 |
| `risk_reasons` | wire names from the [reason code registry](#reason-codes), most severe first, at most 32. Always present: a body without it does not count as a verdict. Raised by the server's risk engine on a `success` simulation, plus `intent_mismatch` when the request's `intent` disagrees with it; empty for any other `status` |
| `implementations` | what the app reads again right before it submits, at most 128 entries, always present. `kind` `proxy`: the EIP-1967 implementation of a proxy the transaction loaded, read from the same slot; a change is an upgrade between simulation and inclusion (`implementation_changed`). A slot word that is not an address is left out. `kind` `delegation`: `proxy` is an account that runs another contract's code through an EIP-7702 delegation and `implementation` is the contract it delegated to; a different delegate is a change of the same kind. Proxies come first |

Delta `standard` is `native`, `erc20`, `erc721` or `erc1155`; `token` is `null` for `native`;
`token_id` is a decimal string for `erc721` and `erc1155`, else `null`. Delta `amount` is the
one signed integer in this API: a decimal string with an optional leading `-`, never zero,
without `+` or leading zeros. Approval `standard` takes the values of `/v1/approvals`; `amount`
is set for `erc20` and `permit2`, else `null`; `token_id` is set for `erc721` only; `granted`
is `false` when the change removes or zeroes an approval. An unknown `status` or `standard`
makes the whole verdict count as `error`.

The transaction runs in the block after the head, with the head's coinbase, base fee, gas limit
and randomness, a timestamp one block time later, and `tx.origin` equal to `from`. It then runs
a second time fifty blocks later with the timestamp moved on by fifty block times (12 s on
Ethereum and Sepolia, 1 s on Arbitrum, 2 s elsewhere); if that run ends differently or its
deltas or approvals differ, `env_opcode_on_value_path` is added. A second run that cannot finish
counts as different. The reported `deltas` are those of the first run. A contract that reads
`TIMESTAMP`, `NUMBER`, `COINBASE`, `PREVRANDAO`, `ORIGIN`, the block gas limit or `GAS` (as
`gasleft()`, not as the gas a call forwards) in a call that, or whose callees, moved native
value or emitted a token event adds the same code, unless it is verified and at least 7 days old.

The server judges every spender in `approvals`, the account the transaction calls (role
`target`) and every contract that read the environment where value moved, with the rules of
[`GET /v1/risk`](#get-v1riskchainaddress): age, Sourcify match, proxy slot and the watcher's
lists. Up to 16 accounts are looked up within 4 s; one that is not read in time is judged on
whether it holds code alone. Any such account, a wallet address included, adds `risk_incomplete`,
because the lists were not read for it; a spender contract is `spender_unknown` as well. The
server never reports `unknown_token_outflow`, which stays the app's to raise from its token
lists, and never marks a contract trusted by name. The core adds each counted reason to the sheet
at its registry level, so a server finding can raise the outcome and never lower it, and an
unknown wire name blocks.

An undecodable transaction or a chain outside the supported list is `validation_failed`; an
unreachable RPC is `unavailable`. Like every body that carries an address, the request is
handled in memory and never logged.

### `GET /v1/prices`

Current USD prices of every token on the server's token lists for every supported mainnet,
plus each mainnet's native coin. *Signed*, chain-independent, lifetime 300 s. The request has
no parameters and is identical for every client, so it reveals nothing about holdings. The
app requests it only in Mainnet mode.

```json
{
  "prices": [
    { "chain_id": "1", "token": null, "usd_e18": "3686100000000000000000", "usd_24h_ago_e18": "3631620000000000000000" },
    { "chain_id": "1", "token": "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", "usd_e18": "999870000000000000", "usd_24h_ago_e18": null }
  ],
  "as_of": "2026-12-08T10:00:00Z"
}
```

`usd_e18` is the USD value of one whole token (10^decimals base units) multiplied by 10^18 and
rounded down; `usd_24h_ago_e18` is the same 24 hours earlier, or `null`. `token` is `null` for
the native coin. At most 4,000 entries. `as_of` is when the server last refreshed its price
source; the app measures staleness from it, not from the response time. Prices are display
data only: no signing, risk or fee decision reads them.

### `POST /v1/prices/history`

Price history of one token for the token detail chart. *Signed*, chain-independent, lifetime
300 s. Body limit 1 KiB.

```json
{ "chain_id": "1", "token": null, "range": "week" }
```

`range` is `hour`, `day`, `week`, `month` or `year`. Signed body:

```json
{ "points": [{ "t": "2026-12-01T10:00:00Z", "usd_e18": "3512400000000000000000" }], "as_of": "2026-12-08T10:00:00Z" }
```

At most 400 points in strictly ascending `t`; spacing is chosen by the server. A token without
a price returns an empty `points` list, not an error. Unlike `/v1/prices`, this request names
one token, so it tells the operator that someone at this IP is looking at it. The token goes
in the body, never the URL, so it cannot reach access logs, and the app sends the request only
when the user opens a token's detail in Mainnet mode.

### `GET /v1/phishing-domains`

Phishing domain lists for WalletConnect connection checks. *Signed*, chain-independent,
lifetime 300 s. Every client downloads the whole list, so a request never reveals a domain.

| Query | Meaning |
| --- | --- |
| `since` | optional; the `next` cursor of an earlier response. Absent: the current lists from the start |

Signed body:

```json
{
  "block_add": ["uniswap-claim.example"],
  "block_remove": [],
  "allow_add": [],
  "allow_remove": [],
  "next": "88412",
  "has_more": true,
  "source_updated_at": "2026-12-08T09:40:00Z"
}
```

Without `since`, the pages hold the current entries, so only the `*_add` arrays are filled.
With `since`, a page holds the net changes after that cursor, collapsed per domain, so the four
arrays can be applied in any order. At most 5,000 domains per page across the four arrays;
`has_more` means request again with `next`. A `since` older than the 90-day change retention
returns `gone`; the client then starts again without `since`. The client applies pages to a
copy and switches to it only after the last page verifies.

Domains are lowercase ASCII with IDNs as A-labels, at most 253 characters, without a trailing
dot or wildcard; a page with any other entry is rejected whole. `source_updated_at` is when the
server last fetched its upstream lists, and the app's freshness rule uses it. The app bundles a
snapshot of the lists with the bundled backend's cursor; cursors belong to one backend, so
after a backend change the client starts without `since`.

### `GET /.well-known/vigil-key`

Unversioned, no request protection headers, unsigned, rate-limited per client. Used only by
the native custom-backend flow, where the user confirms the key's fingerprint against the one
their server printed; that confirmation is the control, not this response.

| Status | Body |
| --- | --- |
| 200 | `{"public_key":"<base64url of the 32-byte Ed25519 public key the server signs with>"}` |

The native client uses HTTPS only, follows no redirects, times out after 10 s, refuses bodies
over 1 KiB and parses strictly. Release builds refuse the development key.

### Supported chains

| Mode | Chains (chain ID) |
| --- | --- |
| Testnet | Sepolia (11155111), Base Sepolia (84532), Arbitrum Sepolia (421614), OP Sepolia (11155420), Polygon Amoy (80002) |
| Mainnet | Ethereum (1), Base (8453), Arbitrum One (42161), OP Mainnet (10), Polygon PoS (137) |

The app shows one mode at a time. Any other chain ID is refused by the API with
`validation_failed` and by the core with `unknown_chain`.

## FFI

Exported by `vigil-core-ffi` through uniffi. Types below are the Rust side; uniffi maps
`Vec<u8>` to `ArrayBuffer` in TypeScript and `ByteArray` / `Data` natively, and `u64` to
`bigint` in TypeScript. Strings that hold a `U256` are decimal without sign or leading zeros,
except signed amounts, which may start with `-`. Every function catches panics and returns the `Internal` variant of its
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
/// Difficulty above 24 is refused. Async: the search runs on its own thread, so the JS thread
/// stays free; difficulty 24 takes seconds.
#[uniffi::export]
pub async fn solve_pow(request_hash: Vec<u8>, difficulty: u8) -> Result<Vec<u8>, RequestError>;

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

/// A flag-feed page and what one persona makes of it. `FlagFacts` has one variant per `kind`
/// (the table under `GET /v1/flags`); facts that do not fit their kind read as `Unspecified`.
#[derive(uniffi::Record)]
pub struct FlagRecord { pub id: String, pub chain_id: String, pub address: String, pub kind: FlagKind,
                        pub severity: FlagSeverity, pub block_number: String, pub published_at: String,
                        pub facts: FlagFacts }
#[derive(uniffi::Record)]
pub struct FlagPage { pub flags: Vec<FlagRecord>, pub next: String, pub has_more: bool,
                      pub watcher_head: Vec<WatcherHead> }

/// Verifies the envelope against the installed trust anchor (chain-independent) and parses the
/// body strictly: at most 500 flags with increasing ids, at most 64 watcher heads, no duplicate
/// keys, one spelling for every number and address. An unknown `kind` is `FlagKind::Unknown`,
/// an unknown `severity` is `Red`; a body that is not a page is `Malformed`.
#[uniffi::export]
pub fn parse_flags(envelope: Vec<u8>, request_hash: Vec<u8>) -> Result<FlagPage, VerifyError>;

/// Pure and deterministic. A flag becomes a draft only when its chain and address equal one of
/// the view's approvals, held tokens or vaults. Repeats of one key merge inside the batch, a
/// Caution that comes back Red is Red, and the `delay_nonce_set` flag of a cancel in
/// `own_cancels` makes no draft.
#[uniffi::export]
pub fn match_flags(flags: Vec<FlagRecord>, view: WatchView, own_cancels: Vec<OwnCancel>) -> Vec<AlertDraft>;

/// Which key signs. A verdict counts only if it names this signer's address.
#[derive(uniffi::Enum)]
pub enum Signer {
    Derived { index: u32 },  // m/44'/60'/0'/0/index, index < 2^31
    Imported { slot: u8 },   // 0..8, as listed by Session::imported_keys
}

#[derive(uniffi::Enum)]
pub enum SignRequest {
    Transaction { signer: Signer, chain_id: u64, tx: Vec<u8> },   // unsigned EIP-2718 or EIP-155 legacy encoding
    PersonalMessage { signer: Signer, chain_id: u64, message: Vec<u8> },
    TypedData { signer: Signer, chain_id: u64, json: Vec<u8> },   // EIP-712 JSON
}

#[derive(uniffi::Record)]
pub struct Verdict {
    pub envelope: Vec<u8>,     // signed simulation or risk response; see Signing policy
    pub request_hash: Vec<u8>, // hash of the request that produced it
    pub min_block: u64,        // newest head from the app's RPCs minus 64
}

#[derive(uniffi::Enum)]
pub enum Requester {
    Wallet,                   // built by the app's own send flow
    Dapp { domain: String },  // WalletConnect peer host: lowercase ASCII, IDNs as A-labels, at most 253 characters
}

/// Token metadata the app read from its token lists or the chain. Shown only for tokens the
/// list compiled into the core does not have, and then marked as unverified.
#[derive(uniffi::Record)]
pub struct AssetInfo {
    pub token: String,  // EIP-55 address on the request's chain
    pub symbol: String, // sanitised by the core before display
    pub decimals: u8,   // 0..=36; anything else makes the token's amounts unreadable
    pub listed: bool,   // what the app believes; the core ignores it and reads its own list
}

#[derive(uniffi::Record)]
pub struct ChainHead {
    pub base_fee_per_gas: String,
    pub gas_limit: u64,
    /// Unix seconds of the newest block the app read; see *Expiry clocks*.
    pub timestamp: u64,
}

/// What the app knows besides the bytes. Every field can only add reasons or display data:
/// nothing here can make an outcome less severe than the request and verdicts alone allow.
#[derive(uniffi::Record)]
pub struct SignContext {
    pub requester: Requester,
    pub client_cautions: Vec<ReasonCode>, // only codes the registry marks as raised by the app; duplicates ignored
    pub assets: Vec<AssetInfo>,           // at most 64
    pub head: Option<ChainHead>,          // latest block from the app's RPCs
    pub l1_fee_estimate: Option<String>,  // wei; OP-stack L1 data fee, shown as an estimate
    pub intent: Option<Intent>,           // the answer to "What were you trying to do?"; None for requests the wallet built
    pub vaults: Vec<VaultRef>,            // the vaults this install is paired for; empty when it has none
    pub permit2_reads: Vec<Permit2Read>,  // Permit2's raw answers to `permit2_allowance_reads`; see below
}

/// What the user said they meant to do. Amounts are decimal base units; addresses are EIP-55.
#[derive(uniffi::Enum)]
pub enum Intent {
    Send { asset: Asset, recipient: String, amount: String },
    Swap { sell: Asset, sell_amount: String, buy: Asset, buy_min: Option<String> },
    Approve { asset: Asset, amount: Option<String> }, // amount: the most the user meant to allow
    SignIn,
    NotSure,
}

#[derive(uniffi::Enum)]
pub enum Severity { Info, Caution, Red }

#[derive(uniffi::Enum)]
pub enum Asset {
    Native,
    Erc20 { token: String },
    Erc721 { token: String, token_id: String },
    Erc1155 { token: String, token_id: String },
}

#[derive(uniffi::Record)]
pub struct Amount {
    pub asset: Asset,
    pub raw: String,             // base units; signed in deltas
    pub display: Option<String>, // full precision with symbol and true minus, e.g. "−0.05 ETH"; None without readable metadata
    pub metadata_verified: bool, // symbol and decimals from the native coin or the compiled token list; false when the app supplied them
}

#[derive(uniffi::Record)]
pub struct SummaryLine {
    pub severity: Severity,
    pub reason: Option<ReasonCode>,
    pub text: String,
}

#[derive(uniffi::Record)]
pub struct TokenTransfer { pub recipient: String, pub amount: Amount }

#[derive(uniffi::Record)]
pub struct TransactionSummary {
    pub to: Option<String>,                       // None for contract creation
    pub value: Amount,
    pub transfer: Option<TokenTransfer>,          // exact ERC-20 transfer(address,uint256) calldata
    pub data: Vec<u8>,                            // calldata, for the raw view
    pub nonce: u64,
    pub gas_limit: u64,
    pub max_fee_per_gas: String,                  // gas price for legacy transactions
    pub max_priority_fee_per_gas: Option<String>, // None for legacy transactions
    pub fee_cap: Amount,                          // gas_limit × max_fee_per_gas
    pub l1_fee_estimate: Option<Amount>,          // from SignContext, shown as an estimate
}

#[derive(uniffi::Enum)]
pub enum SimulationStatus {
    Success,
    Reverted { reason: Option<String> }, // decoded Error(string) or Panic(uint256), sanitised, at most 120 characters
    Failed,
}

#[derive(uniffi::Enum)]
pub enum ApprovalStandard { Erc20, Erc721, Erc721All, Erc1155All, Permit2 }

#[derive(uniffi::Record)]
pub struct ApprovalChange {
    pub standard: ApprovalStandard,
    pub token: String,
    pub spender: String,
    pub token_id: Option<String>,
    pub amount: Option<Amount>,
    pub unlimited: bool,
    pub granted: bool,
}

#[derive(uniffi::Record)]
pub struct Simulation {
    pub status: SimulationStatus,
    pub deltas: Vec<Amount>,
    pub approvals: Vec<ApprovalChange>,
    pub gas_used: u64,
    pub block_number: u64,
    pub expires_at: u64, // the sheet asks for a fresh verdict when fewer than 10 s remain
}

#[derive(uniffi::Enum)]
pub enum SummaryKind { Transaction, PersonalMessage, TypedData }

/// Extensible. Display-ready description of exactly what is signed, built by the core from
/// the request bytes, the verdicts that count and the context.
#[derive(uniffi::Record)]
pub struct Summary {
    pub kind: SummaryKind,
    pub requester: Requester,
    pub signer: Signer,
    pub from: String,                     // EIP-55 address of the signer
    pub chain_id: u64,
    pub chain_name: String,
    pub transaction: Option<TransactionSummary>,
    pub message: Option<String>,          // personal message, sanitised, full length
    pub lines: Vec<SummaryLine>,          // decoder findings in display order
    pub simulation: Option<Simulation>,   // only from a verdict that counts for this request
    pub typed_data: Option<TypedDataSummary>, // set when kind is TypedData
    pub delegations: Vec<Delegation>,     // the authorisations of a type-4 transaction
    pub calls: Vec<DecodedCall>,          // decoded calls, nested ones included, depth at most 3
    pub intent: Option<Intent>,           // echo of SignContext.intent, so the confirmation covers it
    pub intent_status: Option<IntentResult>, // None without an intent
}

#[derive(uniffi::Enum)]
pub enum IntentResult {
    Matched,
    Mismatch,
    Unsure,      // the user answered "not sure", so nothing was compared
    NotCompared, // the comparison needs a simulation that ran to the end, and there was none
}

#[derive(uniffi::Enum)]
pub enum TypedDataKind {
    Eip2612Permit, Permit2Single, Permit2Batch, Permit2TransferFrom, Permit2BatchTransferFrom,
    SeaportOrder, ContractAccountMessage,
}

#[derive(uniffi::Record)]
pub struct DomainSummary {
    pub name: Option<String>,                     // sanitised
    pub version: Option<String>,
    pub chain_id: Option<String>,
    pub verifying_contract: Option<String>,       // EIP-55
    pub verifying_contract_label: Option<String>, // "Permit2" or "Seaport 1.6"; only for contracts compiled into the core
}

/// One permission a typed-data request hands out.
#[derive(uniffi::Record)]
pub struct Grant {
    pub token: String,
    pub spender: String,
    pub amount: Amount,
    pub unlimited: bool,
    pub expires_at: Option<u64>, // permit deadline or Permit2 expiration, unix seconds
    pub single_use: bool,        // Permit2 signature transfers
}

#[derive(uniffi::Record)]
pub struct OrderItem {
    pub asset: Asset,
    pub amount: Option<Amount>,  // None for ERC-721 items
    pub any_of_collection: bool, // a criteria item: any token of the collection may be used
    pub recipient: Option<String>,
}

#[derive(uniffi::Record)]
pub struct OrderSummary {
    pub gives: Vec<OrderItem>,      // the signer's offer
    pub gets: Vec<OrderItem>,       // consideration paid to the signer
    pub others_get: Vec<OrderItem>, // consideration paid to anyone else, fees included
    pub expires_at: u64,
    pub zone: Option<String>,
}

#[derive(uniffi::Record)]
pub struct Delegation {
    pub delegate: String,
    pub chain_id: String, // "0" for an authorisation valid on every chain
    pub nonce: u64,
    pub clears: bool,     // the delegate is the zero address, which removes a delegation
}

/// Sanitised; at most 512 per request.
#[derive(uniffi::Record)]
pub struct TypedField { pub path: String, pub value: String }

#[derive(uniffi::Record)]
pub struct DecodedCall {
    pub depth: u8,
    pub to: String,           // empty when the decoder has no target for the call
    pub selector: Vec<u8>,    // four bytes
    pub name: Option<String>, // "approve", "transferFrom"; None when unknown
    pub args: Vec<TypedField>,
}

#[derive(uniffi::Record)]
pub struct TypedDataSummary {
    pub kind: TypedDataKind,
    pub primary_type: String,
    pub domain: DomainSummary,
    pub grants: Vec<Grant>,       // at most 64
    pub order: Option<OrderSummary>,
    pub fields: Vec<TypedField>,  // every signed field, for the raw view
}

/// Extensible. The wire name of each variant is its snake_case form; levels and sources are
/// in the reason code registry below.
#[derive(uniffi::Enum)]
pub enum ReasonCode {
    EthSignUnsupported, BinaryMessage, HashShapedMessage, EmptyMessage, UnsupportedTypedData,
    DomainChainMismatch, DomainIncomplete, ChainIdMismatch, UnknownChain,
    PreEip155, Eip7702NotAllowed, UnsupportedTransactionType, SafeDelegatecall, MalformedInput,
    InputTooLarge, RequestExpired, ReservedName,
    SpenderIsEoa, HiddenTransfer, VerifyingContractLookalike, SafeAdminCall, DelayConfigChange,
    FeeAbsurd, GasLimitAbsurd, NestedTooDeep, NonCanonicalCalldata, IntentMismatch, PhishingDomain, PhishingAddress,
    HackFlagRed, TooManyParties, DomainUnexpectedField, OrderNoPayment, OverlayDetected, ImplementationChanged,
    ContractSignature, IntentUnsure, IntentChanged, RiskIncomplete,
    UnlimitedApproval, FarExpiry, ApprovalForAll, NoSlippageProtection, RecipientNotSender,
    OffchainOrder, UnverifiedContract, UnknownCalldata, ContractCreation,
    UnknownVerifyingContract, Eip7702Delegation, Eip7702AnyChain,
    UnknownTokenOutflow, SpenderUnknown, SpenderYoung, UpgradeableContract, EnvOpcodeOnValuePath,
    HackFlagCaution,
    AddressLookalike, ClipboardMismatch, ControlCharacters, IdnDomain,
    RecipientNameChanged, RecipientIsContract, RecipientDelegated,
    SourcesDisagree, ReplacesPending, DappDomainUnconfirmed,
    ContractCall, PersonalMessage, DeltaMismatch, VerdictUnavailable, SimulationFailed,
    SimulationReverted,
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
    pub digest: Vec<u8>,         // see Signing digests
    pub confirm_digest: Vec<u8>, // what the user confirms; see Signing policy
}

#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum SignError {
    Refused { reasons: Vec<ReasonCode> },  // never signable
    Blocked { reasons: Vec<ReasonCode> },  // red or intent mismatch
    ConfirmationInvalid,
    Locked,
    Internal,
}

/// Advisory preview for in-app screens. Runs the same decoder and policy as `Session::prepare`;
/// `from` stands in for the address the session would derive.
#[uniffi::export]
pub fn summarize(
    request: SignRequest,
    verdicts: Vec<Verdict>,
    context: SignContext,
    from: String,
) -> Result<Prepared, SignError>;

#[derive(uniffi::Enum)]
pub enum RevokeTarget {
    Erc20 { token: String, spender: String },
    Erc721Token { token: String, token_id: String },
    OperatorAll { token: String, operator: String },             // ERC-721 and ERC-1155
    Permit2 { permit2: String, token: String, spender: String }, // permit2: the compiled Permit2 address
}

#[derive(uniffi::Record)]
pub struct RevokeCall {
    pub to: String, // EIP-55
    pub data: Vec<u8>,
}

/// The only way the app builds a revoke. The result is exactly one of `approve(spender, 0)`,
/// `approve(0x0, tokenId)`, `setApprovalForAll(operator, false)` and Permit2's
/// `approve(token, spender, 0, 0)`.
#[uniffi::export]
pub fn revoke_call(target: RevokeTarget) -> Result<RevokeCall, SignError>;

/// Replaces the amount of an unlimited ERC-20 `approve(spender, amount)` transaction that
/// carries no value. Every other byte stays as it was; the result is simulated and prepared
/// again like any other request.
#[uniffi::export]
pub fn limit_approval(tx: Vec<u8>, amount: String) -> Result<Vec<u8>, SignError>;
```

`summarize` and `prepare` return `Ok` with `PolicyOutcome::Blocked` whenever a summary can be
built, refusals included, so the sheet can show what was refused and why. They return
`Err(Refused)` only when the bytes cannot be decoded at all or the context is invalid
(`malformed_input`). `sign` returns `Err(Refused)` or `Err(Blocked)` for every blocked outcome.

The server never shapes the bytes of a revoke or a narrowed approval: a row from
`/v1/approvals` only names the token and spender. `revoke_call` and `limit_approval` return
`Err(Refused { malformed_input })` for anything else: an address or amount that does not parse,
a Permit2 revoke that names another contract, a transaction that is not exactly an unlimited
`approve` without value, or a new amount that is itself unlimited.

### Vaults, frames and Permit2 reads

The pure vault, frame and Permit2 functions are in the TypeScript bindings. Pairing sessions,
records and every call that mints an `AdminTicket` are native-only (see *Native signer
surface*). Addresses are EIP-55 strings, amounts decimal strings, and every function runs
through one panic guard. A rule is never decided in the binding: each function maps onto
`vigil_core::vault`, `vigil_core::pairing` or `vigil_core::approvals`.

```rust
#[derive(uniffi::Record)]
pub struct VaultParams { pub chain_id: u64, pub owner: String, pub guardian: String,
                         pub cooldown_secs: u32, // 86400 or 172800
                         pub salt: Vec<u8> }     // 32 bytes from the system's random source

#[derive(uniffi::Record)]
pub struct VaultConfig { pub chain_id: u64, pub safe: String, pub delay: String, pub canceller: String,
                         pub owner: String, pub guardian: String,
                         pub cooldown_secs: u32, pub expiration_secs: u32 } // 604800

#[derive(uniffi::Record)]
pub struct VaultPlan { pub config: VaultConfig, pub gas_reserve: String, pub gas_limit: u64 }

#[derive(uniffi::Record)]
pub struct ChainCall { pub to: String, pub data: Vec<u8>, // empty `data` on a read is `eth_getCode` of `to`
                       pub value: String }

#[derive(uniffi::Record)]
pub struct VaultSnapshot { pub results: Vec<Vec<u8>> } // the answers to `vault_read_calls`, in order

#[derive(uniffi::Record)]
pub struct SafeTx { pub chain_id: u64, pub safe: String, pub to: String, pub value: String,
                    pub data: Vec<u8>, pub operation: SafeOperation, // Call or DelegateCall
                    pub nonce: String }                              // gas fields do not exist: always zero
#[derive(uniffi::Record)]
pub struct SafeSignature { pub signer: String, pub signature: Vec<u8> } // r || s || v, 27 or 28
#[derive(uniffi::Record)]
pub struct DelayItem { pub to: String, pub value: String, pub data: Vec<u8>, pub operation: SafeOperation }
#[derive(uniffi::Record)]
pub struct DelayState { pub tx_nonce: String, pub queue_nonce: String, pub cooldown: u64,
                        pub expiration: u64, pub head_timestamp: u64 }
#[derive(uniffi::Record)]
pub struct GuardianReplacement { pub tx: SafeTx, pub config: VaultConfig } // carries no ticket
#[derive(uniffi::Record)]
pub struct PadVault { pub chain_id: u64, pub safe: String, pub delay: String,
                      pub steps: Vec<ChainCall> } // the factory calls that deploy it, in order

#[derive(uniffi::Enum)]
pub enum VaultActionKind { Create, ReplaceGuardian, Transfer, Queue, Other }
#[derive(uniffi::Record)]
pub struct VaultSummary { pub safe: String, pub kind: VaultActionKind } // `Summary.vault`

#[derive(thiserror::Error, uniffi::Error)]
pub enum VaultError {
    UnsupportedChain, CooldownNotAllowed, SameOwner, BadAddress, BadSalt,
    Mismatch { field: VaultField }, // the first field of the chain state that differs from the plan
    Internal,
}

/// Every address, the canceller code hash and the expected state of a new vault.
#[uniffi::export] pub fn vault_plan(params: VaultParams) -> Result<VaultPlan, VaultError>;
/// The reads that fetch everything `vault_verify` checks, in order.
#[uniffi::export] pub fn vault_read_calls(config: VaultConfig) -> Result<Vec<ChainCall>, VaultError>;
/// Checks the answers against the config and the pinned contracts. Any difference is `Mismatch`;
/// a vault that fails is never shown as protected and takes no deposit.
#[uniffi::export] pub fn vault_verify(config: VaultConfig, snapshot: VaultSnapshot) -> Result<(), VaultError>;
/// Wei below which the guardian account may not pay for a burst of cancels at `max_fee_per_gas`;
/// `None` for a chain without vaults or a fee that is not a plain number.
#[uniffi::export] pub fn guardian_gas_floor(chain_id: u64, max_fee_per_gas: String) -> Result<Option<String>, VaultError>;
/// The inert pad vaults of a chain, empty where vaults are not offered. A persona with fewer than
/// four real vaults lists these in the empty slots, so every persona has exactly four.
#[uniffi::export] pub fn pad_vaults(chain_id: u64) -> Result<Vec<PadVault>, VaultError>;

#[uniffi::export] pub fn safe_tx_hash(tx: SafeTx) -> Result<Vec<u8>, SignError>;
/// `execTransaction` with the signatures sorted as the Safe requires. Each must recover to its
/// signer and the signers must be distinct owners numbering `threshold`.
#[uniffi::export] pub fn safe_exec_call(tx: SafeTx, owners: Vec<String>, threshold: u8,
                                         signatures: Vec<SafeSignature>) -> Result<ChainCall, SignError>;
#[uniffi::export] pub fn delay_item_hash(item: DelayItem) -> Result<Vec<u8>, SignError>;
#[uniffi::export] pub fn delay_queue_call(config: VaultConfig, item: DelayItem) -> Result<ChainCall, SignError>;
#[uniffi::export] pub fn delay_execute_call(config: VaultConfig, item: DelayItem) -> Result<ChainCall, SignError>;
#[uniffi::export] pub fn delay_skip_expired_call(config: VaultConfig) -> Result<ChainCall, VaultError>;
/// `new_tx_nonce` must be above the Delay's `tx_nonce` and no higher than its `queue_nonce`.
#[uniffi::export] pub fn guardian_cancel_call(config: VaultConfig, state: DelayState,
                                               new_tx_nonce: String) -> Result<ChainCall, SignError>;
/// The Safe transaction that releases the head item before its waiting period ends; both phones sign it.
#[uniffi::export] pub fn delay_release_request(config: VaultConfig, state: DelayState,
                                                safe_nonce: String, item: DelayItem) -> Result<SafeTx, SignError>;
/// Retires the guardian's canceller and installs one for `new_guardian`. `owners` and `modules` are
/// fresh reads in the Safe's list order. The result carries no ticket, so it cannot be signed through
/// the policy; the screens use it to show the transaction the native signer builds from the same reads.
#[uniffi::export] pub fn replace_guardian_tx(config: VaultConfig, owners: Vec<String>, modules: Vec<String>,
                                              new_guardian: String, safe_nonce: String)
                                              -> Result<GuardianReplacement, SignError>;
```

**Frames.** A frame is a version byte, a kind byte and fixed-width fields, shown as one to four
text parts `vgp1:{i}/{n}:{base64url}` of at most 700 characters, 2,048 bytes in all.

```rust
#[derive(uniffi::Enum)]
pub enum Frame {
    PairCommit { commit: Vec<u8> },                                           // 32 bytes
    PairGuardian { pubkey: Vec<u8>, nonce: Vec<u8>, label: String, signature: Vec<u8> },
    PairReveal { pubkey: Vec<u8>, nonce: Vec<u8>, label: String, params: PairParams, signature: Vec<u8> },
    VaultPlan { params: VaultParams, signature: Vec<u8> },
    SafeTxRequest { tx: SafeTx, origin: PairRole, expires_at: u64,
                    owner_signature: Vec<u8>, signature: Vec<u8> },
    Signature { safe_tx_hash: Vec<u8>, signer: String, signature: Vec<u8> },
    VaultDescriptor { config: VaultConfig },
    VaultMove { moved: VaultMove, signature: Vec<u8> },                       // a vault handed to a new guardian
}

#[derive(thiserror::Error, uniffi::Error)]
pub enum FrameError { BadPart, TooLarge, Incomplete, Inconsistent, UnknownVersion, UnknownKind,
                      Malformed, TrailingData, Expired, Internal }

#[uniffi::export] pub fn frame_encode(frame: Frame) -> Result<Vec<String>, FrameError>;
/// Parts in any order; `now` is Unix seconds from the phone's own clock. A request that has
/// expired, or claims more than five minutes of life, is `Expired`.
#[uniffi::export] pub fn frame_decode(parts: Vec<String>, now: u64) -> Result<Frame, FrameError>;
```

Decoding is strict: an unknown version, a missing or repeated part, padding, bytes after the last
field, a label that is not plain text and any number out of range are errors. A decoded frame is
only a claim. The pairing and release checks (signatures over the transcript, the recomputed Safe
transaction hash, the pinned vault) run in the native signer through `pair_*` functions that are
not in the TypeScript bindings. The protocol is described in the decision record on the two-phone
pairing.

**Permit2 reads.** A Permit2 `PermitSingle` or `PermitBatch` is signed only if its nonce is the one
Permit2 holds for the owner, token and spender.

```rust
#[derive(uniffi::Record)]
pub struct Permit2Query { pub token: String, pub spender: String, pub to: String, pub data: Vec<u8> }
#[derive(uniffi::Record)]
pub struct Permit2Read { pub token: String, pub spender: String, pub result: Vec<u8> } // three 32-byte words, unread

/// One `allowance(owner, token, spender)` call per grant the permit names, for the account that
/// would sign. Empty for any other request.
#[uniffi::export] pub fn permit2_allowance_reads(json: Vec<u8>, chain_id: u64, owner: String)
                                                  -> Result<Vec<Permit2Query>, SignError>;
/// Moves the owner's nonce forward by a random distance, 16,384 to 65,534 above `current_nonce`.
#[uniffi::export] pub fn permit2_invalidate_call(permit2: String, token: String, spender: String,
                                                  current_nonce: String) -> Result<RevokeCall, SignError>;
```

The app sends each query to two RPC sources, passes the answer only if they agree, and hands it
back in `SignContext.permit2_reads`; the core reads the nonce from the bytes itself. A permit whose
nonce differs from the answer, or whose read is missing, is Red `permit2_nonce_unverified`.
`SignContext.vaults` lists the vaults this install is paired for (`chain_id`, `safe`, `delay`,
`canceller`, and the `guardian` and `owner` recorded at pairing; the zero address when none is
recorded). A guardian signs only for these, and a wallet never signs a call to their cancellers.
A Safe transaction on a Safe that is not in that list is Refused `safe_not_paired`, approving a hash
on any unpinned Safe is Red, and a send to a pinned vault's Safe or Delay address on another chain is
Red `vault_wrong_chain`.

### Signing digests

```
digest = SHA-256("vigil-sign-v1" || kind || chain_id as u64 big-endian || payload)
```

| Request | `kind` | `payload` |
| --- | --- | --- |
| Transaction | `0x01` | unsigned transaction bytes as given |
| PersonalMessage | `0x02` | message bytes as given |
| TypedData | `0x03` | EIP-712 JSON bytes as given |

`POST /v1/simulate` computes the same digest on the server.

### Signing policy

**Verdicts.** The app passes two kinds of signed response in `verdicts`. Each counts only if
its envelope verifies against the installed trust anchor with binding
`Chain { chain_id, min_block }` and its body parses strictly; anything else is treated as if
the server had not answered.

- *Simulation* (`POST /v1/simulate`, `verdict` equal to `simulation`): its `digest` must equal
  this request's digest and its `from` the signer's address. At most one may count; if more
  than one passes, none counts. Its `risk_reasons` are counted with it. Only transactions are
  simulated.
- *Risk* (`GET /v1/risk/{chain}/{address}`, `verdict` equal to `risk`): its `chain_id` must be
  the request's chain, its `role` `spender`, `target` or `recipient`, and it may carry at most
  16 reasons. It describes an address, not a request, so it is not bound to the digest or the
  signer. Two counted verdicts for the same address and role void each other.

**Risk verdict counting.** The core decides which addresses need a verdict from the bytes it
decoded, never from what the app chose to look up:

| Address | Role | Without a counted verdict |
| --- | --- | --- |
| Every address the request gives a permission to: `approve`, `increaseAllowance`, `setApprovalForAll(…, true)`, ERC-777 `authorizeOperator`, Permit2 `approve` and `permit`, nested calls included, and the spender of every typed-data grant. `approve(x, 0)` counts too, because on an NFT contract it approves `x` for token 0, except as a revoke of a listed ERC-20 | `spender` | `spender_unknown` |
| The verifying contract of typed data | `target` | `risk_incomplete` |
| The account a transaction calls | `target` | `risk_incomplete` |
| The NFT collection an order receives when it pays only in coin or listed tokens (a bid) | `target` | `risk_incomplete`, which blocks: a signature cannot be simulated first, and any finding in a counted verdict blocks as well |
| Every address the request pays: the recipient of a native send, an ERC-20 `transfer` or `transferFrom`, an ERC-721 or ERC-1155 transfer, a Permit2 transfer, a swap output or a collected fee, in nested and batched calls alike (multicall and Safe batches are flattened) | `recipient` | `risk_incomplete` |

A recipient without a counted verdict raises `risk_incomplete`: the app chooses which verdicts
reach the core, so a missing one must not read as a pass. Three recipients need none: the
signer itself, the router's caller marker where a swap sends its output (it is an ordinary
address anywhere else), and the address of a plain native send, which the app already asks
about as the transaction target; a send whose target has no counted verdict is incomplete.

The app asks about at most `max_risk_subjects()` addresses per request (12; the limit keeps
one request from flooding the API), and the core owns that number. It counts the distinct
parties it lists (spenders, recipients, the target and the collection of a bid) and blocks a
request that names more with `too_many_parties`, so no address can be left unasked in a
request that can be signed.

A counted verdict adds its reasons; a verdict about another address or role adds nothing. A
spender without a counted verdict is `spender_unknown`, so withholding a verdict never makes a
grant look safer than a verdict would. Every counted reason, from either kind of verdict,
joins the sheet at its registry level and can only raise the outcome; a wire name this build
does not know blocks as `malformed_input`.

**Lenient calldata decoding.** Old contracts accept encodings a strict decoder rejects: a
boolean that is not exactly 0 or 1, an address word with dirty high bytes, a value wider than
its type. A drainer can use such a form to look unlike an approval to a strict reader while the
contract still grants it. The core therefore decodes these forms the way the contract would: a
non-zero boolean is true, an address is its low 20 bytes, a wide value keeps its low bits, and
the call is then judged by every other rule as if it were canonical. The request is also marked
`non_canonical_calldata`, which is Red, so it is blocked whatever else it shows, including
inside a multicall or batch. A call with only fixed-size arguments whose trailing bytes are
cut off is read the same way, as zero-padded, because contracts built before Solidity 0.5 do
not check the calldata size; offsets and lengths of dynamic arguments are never padded.

**Token list.** Whether a token is listed, and its symbol and decimals, come from the reviewed
list compiled into `vigil-core`, the same file the risk engine reads. `AssetInfo` from the app
only formats amounts of tokens that list does not have, with `metadata_verified` false; it
never makes a token listed.

**Outcome.** Every reason has a level, listed in the registry below, and the outcome follows
the most severe one:

- Any *Refused* or *Red* reason, or a combination the rules below make Red, gives `Blocked`.
- Otherwise the outcome is `Allowed` only for a transaction that is either a native send
  (empty calldata, `to` set) or an exact ERC-20 `transfer` of a listed token, with one counted
  verdict whose status is `success`, no approvals and exactly one delta: the sent asset, minus
  the sent amount; or a revoke the wallet built that meets the conditions under *Revokes*. No
  other reason may be present.
- Everything else is `Caution` and carries at least one reason. Typed data and personal
  messages are never `Allowed`.

On top of the decoder, verdict and app findings, the core adds these *policy* reasons:
`contract_call` (any calldata other than an exact ERC-20 transfer or a revoke that meets the
conditions below, or contract creation), `personal_message`, `verdict_unavailable` (a
transaction without a counted simulation), `simulation_failed` (`error`),
`simulation_reverted` (`reverted`) and `delta_mismatch` (a send whose verified deltas are not
exactly the sent asset and amount, or a revoke whose simulation shows anything besides its one
removal).

**Expiry clocks.** The system clock and the newest block time the app saw (`ChainHead.timestamp`)
can each be wrong, so every check takes the reading that is worse for the request. A simulation
or risk verdict expires at the later of the two, so a clock set back cannot revive an expired
response. `far_expiry` is measured from the earlier of the two, so a clock set forward cannot
make a long grant look short. Without a head only the system clock is used. The confirmation
covers both, so a verdict that expires between the sheet and the signature needs a new
confirmation.

Typed data is decoded and signed under these rules. Supported are EIP-2612 permits (the DAI
form included), Permit2 `PermitSingle`, `PermitBatch` and signature transfers without
a witness, Seaport orders and Safe messages. A primary type the decoder has no schema for is
refused with `unsupported_typed_data`, every field listed as signed; a Permit2 transfer with a
witness is such a type, because what the user gets back is written only in the witness. Strings in typed data that
contain invisible or reordering characters are shown escaped and raise `control_characters`.

A signed grant cannot be simulated first, so its spender has to be established before it is
signed. A typed-data grant, whatever its amount, is Red when its spender has no counted
`spender` verdict (`spender_unknown`) or a counted verdict with `spender_unknown`,
`spender_young` or `unverified_contract`. Every typed-data grant counts: EIP-2612 and DAI
permits, Permit2 `PermitSingle` and `PermitBatch`, and Permit2 signature transfers (`single_use`
grants, the spender being the party allowed to pull the funds). Seaport orders and Safe messages
hand out no grant, so this rule does not apply to them. A transaction's `approve` to the same
kind of spender stays a Caution unless the amount is a broad grant (see `unlimited_approval`), far-dated or collection-wide,
because its simulation shows what it does.

**Revokes.** A transaction is a revoke only if it carries no value and its calldata is exactly,
with no extra bytes, one of the four calls `revoke_call` builds; Permit2's must be addressed to
the compiled Permit2 contract. A revoke is `Allowed` only if all of these hold:

- `requester` is `Wallet`. A revoke a dapp asks for is a `contract_call`.
- The token is listed. For forms other than `approve(spender, 0)`, a counted `target` verdict
  about the token contract with no reasons also qualifies, since NFT collections are not on a
  token list. `approve(spender, 0)` always needs the list, because on an NFT contract the same
  bytes approve the spender for token 0.
- The gas limit is at most 100,000, or 80,000 for Permit2. A plain revoke needs well under
  that; a call that asks for more is running something else.
- The counted simulation succeeded with no deltas and exactly one approval change that is not
  a grant, of a standard the call can produce, on the same token, spender and token ID.
- No other reason is present.

A revoke that fails the token or gas condition is a `contract_call` and needs the hold. A
revoke whose simulation shows anything besides that one removal gets `delta_mismatch` at Red:
a call that looks like a removal and does more is the shape of a disguised drain.

**Intent.** When `SignContext.intent` is set, the core compares it with the request and the
counted simulation and reports the result in `Summary.intent_status`. A request of a kind the
table does not name for the intent is a mismatch.

| Intent | Matches |
| --- | --- |
| `Send` | a transaction whose counted simulation shows exactly one outflow, of `asset` and `amount`, and no approvals, and whose decoded recipient is `recipient` |
| `Swap` | a transaction whose counted simulation shows outflows only of `sell`, each at most `sell_amount`; at least one inflow, all of `buy` and together at least `buy_min`; no approvals; and whose decoded swap recipients, nested ones included, are all the signer |
| `Approve` | typed data with exactly one grant and no order, of `asset` and at most `amount`; or a transaction whose counted simulation shows exactly one approval change, a grant on `asset` at most `amount`, and no outflow. A change without an amount, such as an operator grant, matches only an intent without one |
| `SignIn` | a personal message, or typed data with no grant and no order |
| `NotSure` | nothing: the sheet carries `intent_unsure` and the status is `unsure` |

A difference raises `intent_mismatch` with a line that says what differs, and the status is
`mismatch`. A comparison that needs a simulation (`Send`, `Swap`, `Approve` on a transaction)
without a counted one that succeeded is `not_compared`; the sheet already carries the
simulation's own reason. The intent and its status are part of the summary, so the confirmation
covers them. An `intent_mismatch` in a simulation's `risk_reasons` still counts as a second
source.

**Thresholds.**

| Code | Rule |
| --- | --- |
| `far_expiry` | A permit expiry or deadline (EIP-2612 `deadline`, Permit2 `expiration` or `sigDeadline`) more than 30 days (2,592,000 s) after `now`, the earlier of the system clock and the newest block timestamp. Exactly 30 days is not flagged. The earlier reading is the safer one here: a clock set forward would otherwise make a long grant look short |
| `unlimited_approval` | A broad grant: an amount of at least 2^128 (shown as unlimited) in a field of any width, or at least a trillion whole units of a listed token or 2^96 of any other token, whichever is lower |
| `no_slippage_protection` | A decoded swap whose minimum output is zero. A non-zero minimum is not judged |
| `fee_absurd` | `max_fee_per_gas` (gas price for legacy transactions) above 10 × base fee + 2 gwei, checked against each available source of the latest base fee: the counted verdict and `SignContext.head` |
| `gas_limit_absurd` | Gas limit above the block gas limit of any available source, as for `fee_absurd` |
| `order_no_payment` | A Seaport order that gives something away while no consideration item paid to the signer can reach a non-zero amount, at its start or its end, in native currency or a listed ERC-20. Only those two count as payment: an NFT, an ERC-1155 or an unlisted ERC-20 can be minted by the attacker for nothing, so an order paid only in them is red. Payouts to others do not count. A non-zero payment is shown and not judged. An order that offers coin or listed tokens for a specific NFT whose quantity cannot reach zero is a purchase, not a giveaway, and is not flagged; it carries `offchain_order` (Caution) like every order. An offered item of a token that is not on the list is red too: Seaport moves it with `transferFrom`, which an NFT contract also accepts, so it can take an NFT |
| *Moving amounts* | Seaport amounts change in a straight line between a start and an end. The sheet shows the worst case for the signer as a range, "between A and B": the most the order gives and the least it receives. The sheet writes what the signer gives high to low and what it receives low to high. `order_no_payment` is raised when no received coin or listed-token amount stays above zero at both its start and its end |
| `eip7702_not_allowed` | Delegation to an address outside the allow-list compiled into `vigil-core`: a reviewed list per chain, changed only through a pull request with a security review, never supplied by the server or JavaScript, and currently empty. An authorisation to the zero address clears a delegation and is not a delegation |

**Controls.** `Allowed`: tap "Sign", then user presence. `Caution`: hold to confirm for 1.2 s,
then user presence; with `simulation_reverted` the hold stays hidden until the user chooses to
sign anyway and ticks a confirmation. `Blocked`: no confirm control.

**Confirmation.**

```
confirm_digest = SHA-256("vigil-confirm-v1" || digest || SHA-256(encoding of summary and outcome))
```

The encoding is deterministic, defined in `vigil-core` and never leaves the device. It covers
every field of `Summary` and `PolicyOutcome`, so a confirmation is for exactly the sheet the
user saw. The presence key signs `"VIGIL-CONFIRM-V1\n" || confirm_digest`. `sign` rebuilds
`Prepared` from its inputs and fails with `ConfirmationInvalid` unless the rebuilt
`confirm_digest` equals the confirmed one, so an expired verdict, a changed fee or a changed
context needs a new confirmation. `Confirmation::Pin` is accepted for every slot; `Presence`
only for a slot that holds a presence key.

### Reason codes

One registry for every layer: the core, the risk engine, the app's input checks and the attack
fixtures use these wire names. Codes are never renamed or reused. *Policy* codes describe the
signing policy, not the request, so fixture comparisons leave them out.

| Level | Codes | Raised by |
| --- | --- | --- |
| Refused | `eth_sign_unsupported`, `binary_message`, `hash_shaped_message`, `empty_message`, `unsupported_typed_data`, `domain_chain_mismatch`, `domain_incomplete`, `domain_unexpected_field`, `chain_id_mismatch`, `unknown_chain`, `pre_eip155`, `eip7702_not_allowed`, `unsupported_transaction_type`, `safe_delegatecall`, `malformed_input`, `input_too_large` | core |
| Refused | `vault_request_external`, `safe_not_paired` | core, vault requests |
| Refused | `request_expired`, `reserved_name` | app input checks; never reach signing |
| Red | `hidden_transfer`, `order_no_payment`, `verifying_contract_lookalike`, `safe_admin_call`, `delay_config_change`, `fee_absurd`, `gas_limit_absurd`, `nested_too_deep`, `non_canonical_calldata`, `too_many_parties` | core |
| Red | `vault_wrong_chain` | core, vault requests |
| Red | `permit2_nonce_unverified` | core: a Permit2 permit whose nonce is not the one Permit2 holds, or whose read is missing or disagrees |
| Red | `overlay_detected`, `implementation_changed` | app, passed in `SignContext.client_cautions`; they can only raise the outcome |
| Red | `spender_is_eoa` | risk verdicts; also the app, from the code it reads through its own RPCs, passed in `SignContext.client_cautions` so a server cannot hide it |
| Red | `intent_mismatch` | the core's intent check; also simulation verdicts |
| Red | `phishing_domain`, `phishing_address`, `hack_flag_red` | risk verdicts |
| Caution | `unlimited_approval`, `far_expiry`, `approval_for_all`, `no_slippage_protection`, `recipient_not_sender`, `offchain_order`, `contract_signature`, `intent_unsure`, `unknown_calldata`, `contract_creation`, `unknown_verifying_contract`, `eip7702_delegation`, `eip7702_any_chain` | core |
| Caution | `unverified_contract`, `unknown_token_outflow`, `spender_unknown`, `spender_young`, `upgradeable_contract`, `env_opcode_on_value_path`, `hack_flag_caution`, `risk_incomplete` | risk verdicts; the core also raises `unknown_token_outflow` for a transfer of an unlisted token, and `risk_incomplete` for typed data without a counted verdict about its verifying contract |
| Caution | `address_lookalike`, `clipboard_mismatch`, `control_characters`, `idn_domain`, `recipient_name_changed`, `recipient_is_contract`, `recipient_delegated`, `sources_disagree`, `replaces_pending`, `dapp_domain_unconfirmed`, `intent_changed` | app, passed in `SignContext.client_cautions`; the core also raises `control_characters` for message and typed-data text |
| Caution | `contract_call`, `personal_message`, `delta_mismatch`, `verdict_unavailable`, `simulation_failed`, `simulation_reverted` | core, policy |
| Caution | `delay_bypass` | core, vault requests |
| Caution | `guardian_topup_over_cap` | core, a transfer to the guardian address of a guarded vault above ten cancels' worth of fees |

The rules that combine codes: the level becomes Red when `unlimited_approval`, `far_expiry` or
`approval_for_all` appears with `spender_unknown`, `spender_young` or `unverified_contract`, and
when any typed-data grant, whatever its amount, names a spender with one of those three codes
or with no counted verdict, which is `spender_unknown`. A
revoke's `delta_mismatch` is Red as described under *Revokes*. Only codes cross the wire, so
the core applies these rules itself to the reasons it counts.

Retired names, which no layer raises and which are never used again: `typed_data_disabled`,
`invalid_uri`, `scheme_not_allowed`, `safe_refund_params`, `qr_function_call`, `url_in_text`,
`token_symbol_mismatch`, `vault_state_unverified`. A rejected link or code, and a hidden or
unlisted token, are explained by the screen that stops them.

### Native signer surface (Kotlin and Swift only)

Not present in the TypeScript bindings. PINs are 6 ASCII digits or an alphanumeric passcode of
8 to 64 printable ASCII characters, passed as bytes from the native PIN pad so the caller can
wipe its buffer; Rust moves them into `Zeroizing` storage immediately. The native module
persists the attempt counter before calling any function that takes a PIN. Mnemonic words
cross the boundary only as BIP-39 English word indices packed as big-endian `u16` (24 bytes
for 12 words, 48 for 24), never as strings, so the native caller can wipe them. Passphrases
are UTF-8 bytes, at most 1,024; the core applies NFC.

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
pub enum KeyError {
    InvalidEntropy, InvalidPin, WrongPin, PinsEqual, IndexOutOfRange, InvalidWordCount,
    InvalidChecksum, InvalidKey, DuplicateKey, ImportSlotsFull, InvalidPresenceKey,
    WeakPassphrase, PassphraseInUse, BackupTooLarge, InsufficientMemory, Hardware, Locked,
    NotAvailable, Internal,
}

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
    /// 12 or 24 packed word indices, each below 2048, with a valid checksum.
    #[uniffi::constructor]
    pub fn from_word_indices(indices: Vec<u8>) -> Result<Arc<Self>, KeyError>;
    /// For the reveal and the three-word check during onboarding, before the seed is dropped.
    pub fn word_indices(&self) -> Vec<u8>;
}

/// The BIP-39 English list, so native views and the core share one copy.
#[uniffi::export]
pub fn bip39_words() -> Vec<String>;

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

/// Presence keys are the 65-byte SEC1 public keys of the per-slot presence keys: both
/// present, or both absent on a device without a screen lock; anything else is
/// InvalidPresenceKey.
#[uniffi::export]
pub fn provision(
    seed: Arc<Seed>,
    pin: Vec<u8>,
    params: KdfParams,
    presence_key_a: Option<Vec<u8>>,
    presence_key_b: Option<Vec<u8>>,
    hardware: Arc<dyn HardwareBinding>,
) -> Result<Provisioned, KeyError>;

#[derive(uniffi::Record)]
pub struct PassphraseStrength {
    pub score: u8,         // zxcvbn, 0..=4
    pub acceptable: bool,  // at least 12 characters after NFC and a score of at least 3
}

/// Invalid UTF-8 or more than 1,024 bytes scores 0 and is not acceptable.
#[uniffi::export]
pub fn passphrase_strength(passphrase: Vec<u8>) -> PassphraseStrength;

/// Smallest backup parameters at or above the floor (131 072 KiB, 4 iterations,
/// parallelism 1) that take at least 2 s on this device.
#[uniffi::export]
pub fn calibrate_backup_kdf() -> Result<KdfParams, KeyError>;

#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum BackupError {
    Unreadable,  // wrong passphrase, tampering, unknown version or parameters out of range, alike
    InsufficientMemory,
    Internal,
}

/// One decrypted backup section. Zeroized on drop.
#[derive(uniffi::Object)]
pub struct OpenedBackup { /* Zeroizing section contents */ }

/// Runs both section KDFs to completion whatever the passphrase.
#[uniffi::export]
pub fn open_backup(file: Vec<u8>, passphrase: Vec<u8>) -> Result<Arc<OpenedBackup>, BackupError>;

/// Like `provision`, with the entropy, imported keys and lists from the backup. Slot A keeps
/// the backup section key and index, so later writes update the same file.
#[uniffi::export]
pub fn restore(
    backup: Arc<OpenedBackup>,
    pin: Vec<u8>,
    params: KdfParams,
    presence_key_a: Option<Vec<u8>>,
    presence_key_b: Option<Vec<u8>>,
    hardware: Arc<dyn HardwareBinding>,
) -> Result<Provisioned, KeyError>;

/// Push handler, app locked: verifies a flag-feed response against the installed trust anchor
/// and reports whether any flag hits the install's union filter, which holds the Safes of the
/// personas' vaults too. Every flag of an unknown kind counts as a hit.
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
    /// DER P-256 signature by the slot's presence key over "VIGIL-CONFIRM-V1\n" || confirm_digest.
    Presence { signature: Vec<u8> },
    /// Native PIN pad: re-derives the slot key and counts as an attempt.
    Pin { pin: Vec<u8> },
}

#[derive(uniffi::Record)]
pub struct SealedPersona { pub slot: Vec<u8>, pub store: Vec<u8> }

#[derive(uniffi::Record)]
pub struct ImportedKey { pub slot: u8, pub address: String }

#[derive(uniffi::Record)]
pub struct KeyImported { pub key: ImportedKey, pub slot_blob: Vec<u8> }

#[derive(uniffi::Record)]
pub struct BackupWritten { pub file: Vec<u8>, pub slot_blob: Vec<u8> }

/// Decrypted slot contents. Zeroized on lock() and on drop. After lock(), every method
/// returns Locked. Methods that return a slot blob have re-sealed this slot; the native
/// module stores it and rewraps both slots.
#[derive(uniffi::Object)]
pub struct Session { /* Mutex<Option<SlotContents>> */ }

#[uniffi::export]
impl Session {
    pub fn slot(&self) -> SlotId;
    /// EIP-55 address at m/44'/60'/0'/0/index; index < 2^31.
    pub fn address(&self, index: u32) -> Result<String, KeyError>;
    pub fn prepare(
        &self,
        request: SignRequest,
        verdicts: Vec<Verdict>,
        context: SignContext,
    ) -> Result<Prepared, SignError>;
    /// Rebuilds Prepared, requires its confirm_digest to equal `confirmed`, verifies the
    /// confirmation, returns the signed transaction or signature.
    pub fn sign(
        &self,
        request: SignRequest,
        verdicts: Vec<Verdict>,
        context: SignContext,
        confirmed: Vec<u8>,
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
        presence_key_b: Option<Vec<u8>>,
        hardware: Arc<dyn HardwareBinding>,
    ) -> Result<SealedPersona, KeyError>;
    /// Replaces this slot's 256 inserts in the install's union filter: the common contracts of
    /// every supported chain, then `own` (oldest first), then random entries. `previous_inserts`
    /// is what the last call returned, or empty before the first. The filter keeps its size and
    /// fill whatever `own` holds and whether a second persona exists. Vault Safes are inserted like any
    /// other entry, placed last so they are the entries kept when the rest do not fit.
    pub fn update_filter(&self, install_salt: Vec<u8>, filter: Vec<u8>, previous_inserts: Vec<u8>,
                         own: Vec<FilterEntry>) -> Result<FilterUpdate, KeyError>;
    /// The address at m/44'/60'/0'/0/account_index of the persona derived by HKDF from this
    /// slot's entropy. The same code runs in both slots; in the decoy slot the answer is an
    /// address nothing uses.
    pub fn decoy_address(&self, account_index: u32) -> Result<String, KeyError>;
    /// Slot KEK, for wrapping under the biometric key when the user enrols this slot.
    pub fn biometric_key(&self) -> Result<Vec<u8>, KeyError>;
    /// The presence public key sealed in this slot, if any.
    pub fn presence_key(&self) -> Result<Option<Vec<u8>>, KeyError>;
    /// Counted PIN check, then seals a new presence public key into this slot; None leaves
    /// the PIN as the only confirmation. Returns the slot blob.
    pub fn replace_presence_key(
        &self,
        pin: Vec<u8>,
        presence_key: Option<Vec<u8>>,
        hardware: Arc<dyn HardwareBinding>,
    ) -> Result<Vec<u8>, KeyError>;
    /// Counted PIN check, then this slot's own entropy as packed word indices.
    pub fn reveal_seed(&self, pin: Vec<u8>, hardware: Arc<dyn HardwareBinding>) -> Result<Vec<u8>, KeyError>;
    pub fn imported_keys(&self) -> Result<Vec<ImportedKey>, KeyError>;
    /// A 32-byte secp256k1 scalar; at most 8 per slot.
    pub fn import_key(&self, private_key: Vec<u8>) -> Result<KeyImported, KeyError>;
    /// Imports only the key at m/44'/60'/0'/0/0 of another recovery phrase.
    pub fn import_key_from_seed(&self, seed: Arc<Seed>) -> Result<KeyImported, KeyError>;
    /// Counted PIN check first, because the key may exist nowhere else. Returns the slot blob.
    pub fn remove_imported_key(
        &self,
        slot: u8,
        pin: Vec<u8>,
        hardware: Arc<dyn HardwareBinding>,
    ) -> Result<Vec<u8>, KeyError>;
    /// Seals this slot's backup section from the slot and its sealed persona store. `file`
    /// None creates a new file that replaces any existing one; Some writes this slot's
    /// section of it, which the slot was given when it was created (NotAvailable if it was
    /// given none), and keeps the file's KDF parameters. The decoy's section is the
    /// complement of the real slot's, fixed by `seal_decoy`, so the two personas never write
    /// the same section and either can claim its section in a file the other created.
    /// Always tries the passphrase as this slot's PIN (a counted attempt) and against the
    /// other section, and refuses with PassphraseInUse if either opens.
    pub fn backup_seal(
        &self,
        passphrase: Vec<u8>,
        params: KdfParams,
        file: Option<Vec<u8>>,
        store: Vec<u8>,
        hardware: Arc<dyn HardwareBinding>,
    ) -> Result<BackupWritten, KeyError>;
    /// Rewrites this slot's section with its stored section key after imports or list
    /// changes. NotAvailable if this slot has no backup.
    pub fn backup_update(&self, file: Vec<u8>, store: Vec<u8>) -> Result<Vec<u8>, KeyError>;
    pub fn lock(&self);
}
```

The persona data key never leaves Rust: native code stores the sealed store bytes and hands
the opened CBOR document, which holds no secrets, to JS. The backup document holds the
entropy, imported keys, watch-only list, address book and one entry per account (kind,
derivation index or imported slot, label, hidden).

### WalletConnect storage

Each persona's WalletConnect state (pairings, sessions, keychain, relay client ID and message
history) lives under the `walletconnect` key of that persona's store document: a map from the
SDK's storage keys to their JSON string values, at most 256 KiB. The JS storage adapter reads
it from the opened document after unlock and hands changes to native code, which seals them;
writes are coalesced to at most one every 2 s and flushed on lock and when the app goes to the
background. The client is created after unlock and destroyed on lock, so no WalletConnect
state exists in JS while locked and the two personas never share a relay client ID. Over the
budget, the adapter drops message history first, then expired sessions; a write that still
does not fit fails that WalletConnect operation rather than evicting other persona data.

## Change policy

This file changes only through a PR that updates the affected implementations, tests and,
when a decision changes, its ADR. Additive changes follow the versioning rule above. Changing a
byte layout, canonical string or verification rule requires a new payload or request version
(`VIGIL-REQUEST-V2`, payload version `0x02`), never an edit in place.
