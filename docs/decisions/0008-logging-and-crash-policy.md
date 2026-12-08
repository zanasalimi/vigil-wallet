# 0008. Logging and crash policy

- Status: Accepted
- Date: 2026-12-08

## Context

Logs and crash reports are the usual way wallet data leaks: a request body with an address, a
header with a push token, a panic message quoting an input, a crash SDK shipping the heap to a
third party. Vigil promises no tracking and no IP or address retention, so logging has to be
safe by construction rather than by reviewer attention.

## Decision

**Backend: allow-list, not scrubbing.** Logs are structured JSON from `tracing` /
`tracing-subscriber` to stdout. Only these fields may appear:

| Field | Example |
| --- | --- |
| `request_id` | random per request, returned in error responses |
| `route` | the matched route template (`/v1/flags`), never the raw path |
| `method`, `status`, `latency_ms` | |
| `error_code` | the API error code |
| `chain_id`, `component`, `event` | |

Never logged: IP addresses or forwarding headers, chain addresses, keys, seeds, signatures,
nonces, proof-of-work values, push tokens, query strings, headers, request or response bodies.

Enforcement:

- Request logging is a small middleware that reads `MatchedPath`; `tower_http::trace` default
  formatters are not used because they log URIs and headers.
- `#[instrument]` is always `skip_all` with explicit allow-listed `fields`.
- Error types implement `Display` with fixed messages that never interpolate input.
- The panic hook logs file and line only, not the payload.
- `clippy.toml` disallows `println!`, `eprintln!`, `dbg!` and `std::io::stdout` outside
  binaries' startup code.
- An integration test sends requests carrying marker values in every header, path, query and
  body field, explicitly including `POST /v1/approvals` owner addresses and simulation request
  bodies, and asserts none of them appear in captured API, proxy or Postgres logs.

Default level `info`. Compose limits log files (`json-file`, 10 MB, 3 files); retention beyond
that is the operator's choice and documented in the self-hosting guide.

**Around the API.** The same rules bind the infrastructure, because it sees what the API
redacts:

- Reverse proxy (bundled config and the self-hosting guide): access logs off, or restricted
  to timestamp, method, route prefix, status and latency; no client IP, query string, headers
  or user agent.
- Postgres: `log_statement = none`, `log_min_error_statement = panic` (failed statements are
  not echoed), `log_parameter_max_length_on_error = 0`, `log_connections = off`,
  `log_disconnections = off`, `log_hostname = off`.
- Redis holds nonces, rate-limit counters and caches only: no RDB snapshots (`save ""`), no
  AOF (`appendonly no`), so nothing it holds reaches disk.

**App.**

- No crash reporter, analytics or remote logging SDK of any kind.
- No `console.*` in committed code (ESLint `no-console: error`). A development-only logger is
  compiled out of release builds and redacts values by type (addresses, hex strings longer
  than 16 characters, base64 blobs).
- Native modules do not log arguments or results; release builds strip debug and verbose
  native logs.
- Rust panics are caught at the FFI boundary ([0002](0002-crate-split-and-ffi-unsafe-policy.md))
  and become typed errors with no message payload.
- Crash data comes only from the platform's own opt-in reports (Play Console, App Store
  Connect), which contain stack traces, not app data.

## Consequences

- Debugging production issues relies on `request_id`, route, status and error code. Reproducing
  user-specific problems needs the user to share a request ID, by design.
- Some useful context (which address failed to index) is unavailable in logs; such signals are
  exported as aggregate counters instead.
- No crash visibility beyond what users opt into at OS level.

## Alternatives considered

- **Scrubbing middleware over normal logging:** fails open whenever a new field is not
  anticipated.
- **Sentry or a self-hosted equivalent:** captures breadcrumbs, request data and device
  details; contradicts the no-tracking promise even when self-hosted.
- **Hashed IPs in logs:** small address space, trivially reversible.
