# 0032. Approval history from block-explorer log indexes

- Status: Accepted
- Date: 2026-12-22
- Amends: [0012](0012-rpc-providers-and-privacy.md)

## Context

`POST /v1/approvals` rebuilds an owner's allowances from `eth_getLogs`, scanning forward from
block zero in chunks a free RPC plan accepts, a few thousand blocks at a time and five seconds
per request. That is fine on a chain with a short history and hopeless on the test networks the
app targets: Arbitrum Sepolia has a head of about 340 million blocks, Base Sepolia 75 million,
OP Sepolia 53 million, and free nodes cap a range at 10,000 to 90,000 blocks. A first scan took
hours, and the approvals screen showed an unfinished list for all of them.

Block explorers index logs by topic and answer "every `Approval` with this owner" in one call.

## Decision

- **The history comes from an explorer, the recent blocks from the RPC.** For a chain with an
  indexer the server asks it for every event from the app's `from_block` up to ten minutes
  before the head, then continues with the RPC scan for the rest. The response is unchanged:
  the same JSON, the same signed envelope, the same `to_block` and `has_more` paging. A page
  can now end near the head after one call instead of one chunk.
- **Built-in table.** Etherscan API V2 (one key, `ETHERSCAN_API_KEY`) for Ethereum, Arbitrum,
  Polygon and their test networks, which its free plan serves. Blockscout, with no key, for
  Base, Base Sepolia, OP Mainnet and OP Sepolia, which Etherscan sells only on paid plans.
  Redirecting hosts are listed by the address they redirect to, because redirects are not
  followed. Without the key an Etherscan chain is scanned through the RPC as before.
- **Four calls per history**, one per event (`Approval`, `ApprovalForAll`, Permit2's `Approval`
  and `Permit`), each filtered by the owner topic; the Permit2 ones also by emitter. Pages are
  never read deeper than the first: Etherscan caps `page * offset` at 10,000, so a full page
  moves `fromBlock` to its last block and the overlap is dropped by block, log index and
  transaction. A full page inside one block cannot be read to the end and counts as a failure.
- **Fail closed toward completeness.** Every log is checked against the question asked: the
  event and owner topics, the emitter for Permit2, a block inside the range, well-formed hex,
  bounded data, blocks in ascending order. One log that does not fit, an unparsable or
  oversized answer, a timeout or an unexplained refusal fails the whole read and the RPC scan
  runs instead. A history is never returned part indexed and part missing. Only the explorer's
  "No records found" and "No logs found" are an empty history.
- **Limits.** HTTPS only, no redirects, a 2 MiB response cap, a four second timeout per call,
  and the whole indexed read is bounded by the request's scan budget. Etherscan's three calls
  a second belong to the key, so one limiter is shared by every request; a rate-limit answer
  pushes all callers back and is retried a bounded number of times.
- **The key is a secret.** It is read from the environment like the other provider keys,
  accepted only as a plain token, held in a secret type, and appears in the request URL and
  nowhere else: not in `Debug` output, errors, logs or responses, and never in the app. Errors
  from the HTTP stack are discarded because they repeat the URL.

## Consequences

- A first scan on a test network takes a few calls instead of hours.
- An explorer can leave a log out, so a grant can be missing from the list. This is the trust
  an RPC already has: a wrong or missing row, never a loss of funds, because the app reads each
  allowance on-chain before it shows it and the server cannot move funds. A new grant also
  reaches the user through the watcher, not through this endpoint.
- An explorer that lags the head by more than ten minutes would hide the grants in the gap. The
  margin trades RPC work for that risk; the RPC tail is one chunk on every chain.
- The explorer sees the owner addresses the server asks about, and the server's address; never
  the user's address or IP, which stay behind the server as they do for RPC operators. Logs
  name the chain and the reason for a fallback, never an address or URL.
- Etherscan's free plan has a daily cap. When it is spent every call is refused, which is a
  fallback to the RPC scan, slow but correct.
- Another third party now sees query patterns, in addition to Alchemy.

## Alternatives considered

- **A bigger RPC chunk or a paid archive plan:** still linear in the head, and paid.
- **Indexing every approval ourselves from block zero:** the watcher already follows new
  blocks; backfilling history for every chain is the cost and storage this change avoids.
- **Letting the app call the explorers:** puts a key in the app and shows the user's address and
  IP to a third party.
- **Blockscout for Etherscan chains as well:** works without a key and is a possible fallback
  later; the chosen table keeps one primary source per chain.
