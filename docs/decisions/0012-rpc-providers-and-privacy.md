# 0012. RPC providers and privacy

- Status: Accepted, amended by [0020](0020-ci-coverage-and-backend-without-provider-keys.md) and [0032](0032-approval-history-from-explorer-indexes.md)
- Date: 2026-12-08
- Amended 2026-12-26: a disagreement on the nonce now refuses, fees take the lower of the two
  readings and freshness takes the higher head. See "Disagreement" below.

## Context

The app needs balances, nonces, gas data and broadcast; the backend needs state for
simulation and logs for the approval indexer. Every RPC operator sees the caller's IP and the
addresses queried. The project must run without paid keys, and a single lying RPC must not be
able to drive a signing decision.

## Decision

- **The app talks to RPCs directly** for balances, nonces, fees and broadcast. Sends work
  with the backend down, and the backend sees addresses only in the anonymous approval and
  simulation queries the user triggers, which it does not store
  ([0015](0015-blind-backend.md)).
- **Built-in endpoints:** at least two independent public operators per supported chain,
  HTTPS or WSS only, chosen for published no-logging or minimal-logging policies. No API key
  ships in the app: a key in a binary is public.
- **User endpoints:** a user may add RPC URLs, including their own Alchemy URL. On add and on
  every connect the app checks `eth_chainId` against the built-in chain ID and refuses a
  mismatch. A user endpoint is never the only source for data that affects signing (nonce,
  simulation inputs, chain head for response freshness); it is cross-checked against a
  built-in endpoint.
- **Disagreement:** amended 2026-12-26. The app reads signing inputs from two sources.
  - Nonce: different pending counts refuse the transaction and the user is told why. Neither
    count is taken, so one source cannot choose the nonce.
  - Fees: the lower base fee and the lower priority fee are used, so one source cannot raise
    what is paid. The reading counts as a disagreement when either value differs by more than
    27% (two full blocks of base-fee growth) or the head times differ by more than 24 seconds.
    Block numbers are not compared, because block times differ widely between chains. Signing
    then carries a caution and the user sees why; the guardian and vault creation sheets show
    no caution, so those two refuse.
  - Freshness: the age of a server answer is bounded by the higher of the two heads.
- **Backend:** Alchemy is the primary provider for every supported chain and testnet, through
  one environment variable, `ALCHEMY_API_KEY`; the API derives each chain's URL from a
  built-in table of Alchemy network names. Public endpoints are the fallback when Alchemy
  fails or rate-limits. With no key set, the backend runs in fixture mode on recorded data,
  so `docker compose up` works without any account. The key is a secret: read from the
  environment, never logged, never sent to the app.
- **Persona separation:** requests never combine addresses of both personas in one call or
  batch, and the duress persona never queries real-persona addresses. Request timing and the
  shared IP can still let an RPC operator correlate the two; this is documented as residual
  risk.
- **No third-party data proxies** for balances or history; token metadata comes from token
  lists and on-chain calls, prices from the backend cache.

## Consequences

- Public endpoints rate-limit; the app spreads load across operators and backs off.
- RPC operators can link an IP to the addresses it queries. Users who care can point the app
  at their own node; the threat model says so plainly.
- Cross-checking doubles some RPC calls on the signing path.
- Alchemy sees the backend's query patterns: which contracts and addresses are simulated,
  indexed and watched, and when. It does not see user IPs, because app requests never pass
  through it unless the user adds their own Alchemy URL.
- Self-hosters supply their own free-tier Alchemy key, or run in fixture mode without one.

## Alternatives considered

- **Proxying all chain reads through the backend:** hides IPs from RPC operators but hands the
  same linkage to the backend and breaks sends when it is down.
- **Bundled Infura or Alchemy keys:** extractable from the app, and tie every user to one
  provider.
- **Light client (Helios) in the app:** stronger verification, but not yet practical on
  mobile for every supported chain; revisit later.
