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

- **The history comes from an explorer, the recent blocks from the RPC.** The explorer is for
  deep backfill only: when the RPC can read from the app's `from_block` to the head in a few
  chunks (eight), it does, because an explorer answer is trust the RPC does not ask for.
  Otherwise the server first asks the explorer for the newest block it has indexed, then for
  every event up to the lower of that block and a margin below the head, then continues with
  the RPC scan for the rest. An explorer that has not indexed a block answers "nothing" for
  it, and the app keeps the end of an answer as its cursor, so a range past the verified
  height is never taken from the explorer. A failed or implausible height check means the RPC
  scan. The response is unchanged: the same JSON, the same signed envelope, the same
  `to_block` and `has_more` paging.
- **Built-in table.** Etherscan API V2 (one key, `ETHERSCAN_API_KEY`) for Ethereum, Arbitrum,
  Polygon and their test networks, which its free plan serves. Blockscout, with no key, for
  Base, Base Sepolia, OP Mainnet and OP Sepolia, which Etherscan sells only on paid plans.
  Redirecting hosts are listed by the address they redirect to, because redirects are not
  followed. Without the key an Etherscan chain is scanned through the RPC as before.
- **One call per page of history.** All four events (`Approval`, `ApprovalForAll`, Permit2's
  `Approval` and `Permit`) carry the owner as their first indexed argument, so the explorer is
  asked once by owner alone and the server keeps the four events, Permit2's only from Permit2's
  address. An owner's transfers come back too and are dropped, which costs pages for a very
  active owner; past twenty pages the read goes to the RPC, which only reads the wanted events.
  Asking per event took four calls a page, which at three calls a second made concurrent reads
  wait for each other past their deadline. The explorer's indexed height is reused for fifteen
  seconds across requests; a hostile explorer can only lower it, and the margin below the head
  still caps it. Pages are never read deeper than the first: Etherscan caps `page * offset` at 10,000, so a full page
  moves `fromBlock` to its last block and the overlap is dropped by block, log index and
  transaction. A full page inside one block cannot be read to the end and counts as a failure.
- **Fail closed toward completeness.** Every log is checked against the question asked: the
  owner topic, a block inside the range, well-formed hex,
  bounded data, blocks in ascending order. One log that does not fit, an unparsable or
  oversized answer, a timeout or an unexplained refusal fails the whole read and the RPC scan
  runs instead. A row of another event is dropped, not an error. A history is never returned part indexed and part missing. Only the explorer's
  "No records found" and "No logs found" are an empty history.
- **Limits.** HTTPS only, no redirects, a 2 MiB response cap, a four second timeout per call,
  and the whole indexed read is bounded by the request's scan budget. Etherscan's three calls
  a second belong to the key, so one limiter is shared by every request. The limiter never
  reserves a slot past the caller's deadline, so a flood cannot push it hours ahead, and at most
  four requests use the explorers at once; the rest take the RPC path. A rate limit is retried
  a bounded number of times where it is per second (Etherscan); a keyless Blockscout allowed
  about ten calls per window of many minutes when measured, so it is not retried. A chain whose
  explorer rate limits or refuses the key, which includes a spent daily allowance, is skipped
  for five minutes; an error about one query, such as a timeout for a very active owner, only
  sends that read to the RPC. A read that ran out of time waiting for a slot or a place pauses
  that owner alone on that chain for a minute, so the next page of the same backfill does not
  wait behind the same crowd again; nobody else is affected. The explorer gets five seconds for a whole read and the RPC scan after it always
  gets its own time, at least two seconds, so a slow explorer cannot leave the fallback none.
  A single call may take five seconds: a cold page of a busy owner took that long from
  Blockscout when measured, a warm one about two. A read stops with a failure when it holds more
  logs than the endpoint serves, rather than after every page is in memory.
- **The key is a secret.** It is read from the environment like the other provider keys,
  accepted only as a plain token, held in a secret type, and appears in the request URL and
  nowhere else: not in `Debug` output, errors, logs or responses, and never in the app. Errors
  from the HTTP stack are discarded because they repeat the URL.

## Consequences

- A first scan on a test network takes a few calls instead of hours.
- An explorer can leave a log out, so a grant can be missing from the list. This is the trust
  an RPC already has: a wrong or missing row, never a loss of funds, because the app reads each
  allowance on-chain before it shows it and the server cannot move funds. The app also rescans
  from block 0 weekly, but that is a deep range and goes through the same explorer, so a
  malicious explorer can hide an old grant indefinitely. The rescan only recovers gaps left by a
  lagging, honest explorer, and on-chain allowance reads cover only grants already known.
- A lagging explorer is handled by the height check. The margin below the head covers the
  distance between the newest indexed block and the logs being readable, and reorganisations.
  It is about ten minutes at each chain's real block rate: 50 blocks on Ethereum and Sepolia,
  300 on Base, OP, Polygon and their test networks, 2,400 on Arbitrum, whose blocks come about
  four times a second. The RPC tail is a few chunks on every chain. Blockscout's block number
  is the highest block it has indexed, not proof that the range below it is complete: an
  explorer still catching up can have gaps beneath that height.
- The explorer sees every owner address the server scans and when, attributable to Vigil's
  Etherscan account; it does not see the user's IP. Logs name the chain and the reason for a
  fallback, never an address or URL.
- Etherscan's free plan has a daily cap, and a keyless Blockscout a small window. When one is
  spent every call is refused, the chain is skipped for a while and scans take the RPC path,
  slow but correct. Keyless Blockscout allows about ten calls per 22 minutes and a deep read
  needs at least two, so Base and OP often run on the RPC path; a Blockscout key is the
  remedy.
- Another third party now sees query patterns, in addition to Alchemy.

## Alternatives considered

- **A bigger RPC chunk or a paid archive plan:** still linear in the head, and paid.
- **Indexing every approval ourselves from block zero:** the watcher already follows new
  blocks; backfilling history for every chain is the cost and storage this change avoids.
- **Letting the app call the explorers:** puts a key in the app and shows the user's address and
  IP to a third party.
- **Blockscout for Etherscan chains as well:** works without a key and is a possible fallback
  later; the chosen table keeps one primary source per chain.
