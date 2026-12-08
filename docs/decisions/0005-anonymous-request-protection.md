# 0005. Anonymous request protection

- Status: Accepted
- Date: 2026-12-08

## Context

The backend stores nothing about users ([0015](0015-blind-backend.md)), so no request needs to
say who sent it, and any stable identifier would let the server, or whoever reads its
database, link a user's requests and personas. Requests still need protection: responses must
be bound to the exact request ([0006](0006-signed-responses-and-server-key-trust.md)), a
request made for one backend must be useless at another, replays must fail, and the API must
survive floods.

## Decision

**No client identity.** There are no device keys, accounts, tokens or cookies. Every `/v1`
request is anonymous and protected as below. Device identity was removed rather than kept for
a few endpoints: once alerts became a global feed and push a broadcast, nothing needed it, and
any identity is a linkage handle.

**Canonical request** (UTF-8, `\n`-joined, no trailing newline):

```
VIGIL-REQUEST-V1
<origin>        lowercase scheme://host[:port], default port omitted
<method>        upper case
<path>          raw path as sent
<query>         raw query without '?', or empty
<timestamp>     unix seconds, decimal
<nonce>         16 random bytes, base64url without padding
<body_sha256>   lowercase hex SHA-256 of the exact body bytes
```

`request_hash = SHA-256(canonical bytes)`. The server rebuilds the string from what it received.
`<origin>` must equal its `VIGIL_PUBLIC_ORIGIN`. Path and query are printable ASCII, used raw.

**Headers:** `Vigil-Timestamp`, `Vigil-Nonce`, and `Vigil-Pow`: 8 bytes, base64url, such that
`SHA-256("VIGIL-POW-V1\n" || request_hash || pow)` has at least `D` leading zero bits.

**Limits, in order of importance.**

1. *IP buckets* are the real limit. Per route, counters in Redis keyed by HMAC-SHA256 of the
   client IP under a key regenerated daily and never persisted, TTL ≤ 1 h. Plus a global cap
   per route.
2. *Proof of work* is a cost multiplier, not a defence on its own: at `D = 16` it is a
   nuisance (about 65 000 hashes). Difficulty is per route, default 20, maximum 24, solved in
   Rust (`solve_pow`), and announced in `Vigil-Pow-Difficulty` on every response so the
   operator can raise it under load.
3. *Body limits and timeouts* per route.

**Server checks, in order:** headers and body size → `|now − timestamp| ≤ 120 s` and
`timestamp ≥ nonce_epoch` → origin → IP bucket → proof of work → `SET nonce:{nonce} 1 NX EX
300` → handler. Replays and origin mismatches are `request_invalid`; stale timestamps `clock_skew`, after which
the client corrects its offset from the `Date` header and retries once.

**Nonce store.** Redis with `maxmemory-policy noeviction` and no persistence; a failed `SET`,
including out of memory, is `unavailable`. On reconnecting to a Redis whose `run_id` changed,
the API sets `nonce_epoch` to now and rejects older timestamps.

## Consequences

- Nothing in a request ties it to an earlier one except the network path.
- Behind carrier-grade NAT, many users share an IP bucket; limits are sized for that and can
  be raised per route.
- Proof of work costs the phone a fraction of a second per request at the default difficulty.
- Residual risks: (1) the server sees the client IP of each request while handling it, and a
  malicious operator could log it together with request bodies; timing and IP correlation
  between requests remains possible for such an operator; (2) between a Redis restart and the
  API's reconnect (at most the 5 s connection timeout) nonces are not remembered; replaying a
  request in that window only repeats a read.

## Alternatives considered

- **Per-persona device keys signing requests:** links each persona's requests; a database
  reader could tie personas together through any shared attribute.
- **Per-request ephemeral keys:** a signature by a throwaway key authenticates nothing.
- **Privacy Pass style tokens:** stronger anonymous rate limiting, but needs an issuer and
  more protocol than this project's scale justifies; the upgrade path if IP buckets fail.
- **CAPTCHAs:** not usable from background requests.
