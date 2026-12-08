# 0015. Blind backend: global flags, local matching

- Status: Accepted
- Date: 2026-12-08

## Context

A backend that stores per-user watch lists, alerts or push tokens tied to addresses can be
read by whoever controls it, including a coercer. Any shared attribute between the two personas
of one install (a push token, a device record, a schedule) then links the decoy to the real
addresses. Hiding which record is real is fragile; not having the records is not.

## Decision

The backend never stores a user address, watch list, persona, device or per-user alert.
Everything it stores is either a global fact about public chain state or an unlinked push token.

**Watcher: global flags.** The watcher monitors contracts, not users. A *flag* is a global,
public fact about an address on a chain:

| Kind | Severity |
| --- | --- |
| `proxy_upgrade`, `ownership_change` | caution |
| `transfer_burst` (many distinct holders drained via `transferFrom`) | red |
| `hacked_list` (reviewed manual list in the repository) | red |
| `vault_tx_queued`, `vault_config_change` (Delay or Safe events on a registered vault) | red |

Flags are published to a signed feed, `GET /v1/flags?since=<cursor>`, chain-independent,
anonymous. Each response carries the watcher's latest processed block per chain, which the app
shows as "watcher last seen".

**Local matching.** The app keeps each persona's approvals and vault in its persona store
([0004](0004-key-storage-and-persona-partitioning.md)), fetches the feed, and raises an alert
when a flag's chain and address match one of its spenders, tokens or vault. Alert history,
acknowledgement and dismissal are local only.

**Approvals.** `POST /v1/approvals` takes a chain, an owner address and a starting block in the
body (never in the URL, so it cannot reach access logs), computes approvals from logs through
the backend's RPC, returns a signed answer and forgets the address: no table, no cache, no
log. The app keeps the result locally and asks only for blocks after the last answer. If the
backend is down or untrusted, the app indexes the same logs through its own RPCs, the existing
backend-down path.

**Vaults.** `POST /v1/vaults/watch` adds a Safe and its Delay module to a public watch set with
no device, token or IP attached. Entries expire after 30 days unless re-added, which the app
does at a random time within each period. Any queued transaction or configuration change on a
watched vault becomes a flag; the app checks whether the vault is its own and reads the queue
from chain.

**Push: broadcast wake.** Push tokens are registered anonymously (token and provider only) and
every new red or caution flag triggers a content-free wake to every registered token,
coalesced to at most one broadcast per 10 s ([0011](0011-push-notification-provider.md)).

**Database** (replacing the per-user tables of the original design: `devices`,
`watched_addresses`, per-owner `approvals`, `alerts`, `vaults`, `vault_queue`):

| Table | Holds |
| --- | --- |
| `flags` | sequence ID, chain ID, address, kind, severity, block, published time |
| `contract_risk` | global risk facts per contract (unchanged) |
| `vault_watch` | chain ID, Safe, Delay module, expiry date |
| `push_tokens` | provider, token, last-registered date |

## Consequences

- A full database dump contains no user address and nothing that links two personas or two
  requests; duress indistinguishability holds against a database reader by construction.
- The feed is small: flags are rare events. The app downloads all of them, not a filtered view,
  so the server never learns which flags matter to whom.
- Broadcast cost grows with installs. Expo sends about 600 notifications per second per project,
  so the one-minute alert target holds up to roughly 30 000 installs. The upgrade path is topic
  sharding: tokens register under k-anonymous topics (a hash prefix of the spender addresses
  they care about), trading a bounded leak for fan-out.
- Approvals queries are slower than a pre-built per-user index; incremental queries and the
  local cache hide most of it.
- Residual risks: (1) a malicious server can log approval and simulation queries with the
  client IP while handling them. Users facing an adversary who operates the backend should
  self-host it or use the local-RPC approvals path, which avoids the backend entirely; (2) the server
  learns which Safes use Vigil (not who), and the IP of each vault registration; (3) a server
  can withhold flags, which "watcher last seen" makes visible but cannot prevent.

## Alternatives considered

- **Per-persona device identities with identical sync traffic:** the database still holds each
  persona's addresses and any attribute they share links them.
- **Client-side encrypted watch lists:** the watcher needs plaintext addresses to watch.
- **Private information retrieval for the feed:** unnecessary while the full feed is small.
