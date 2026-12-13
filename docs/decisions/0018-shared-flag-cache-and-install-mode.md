# 0018. Shared flag cache and install mode

- Status: Accepted
- Date: 2026-12-08
- Amends: [0004](0004-key-storage-and-persona-partitioning.md)
- Amended 2026-12-09: the mode byte sits at plaintext offset 439, the first byte not already in use. The backup section salt occupies 423 to 438, so the first reserved byte named below is not free. Layout otherwise as decided.

## Context

The push handler fetches the flag feed while the phone may be locked
([0011](0011-push-notification-provider.md)), before any persona is open. If each persona kept
its own feed cursor, the two personas of one install would poll with different `since` values
from the same IP, which links them; if one cursor advanced while locked lived inside a persona,
the persona that was not open would miss flags. Separately, a phone can now be set up as a
vault guardian ([0017](0017-vault-architecture.md)) instead of a wallet, and the app must know
which shell to show after unlock without storing that fact where it can be read at rest.

## Decision

**Flag cache and cursor are per install.** The install store holds the 500 newest flags and the
feed cursor. Both are public data, identical whichever persona is open, outer-wrapped like
every other stored blob and readable after first unlock so the push handler can use them. Every
fetch, from the push handler or from either persona, uses this one cursor. They join the
"shared, identical for both personas" list.

**Watermarks are per persona.** Each persona store holds the sequence number of the last flag it
matched. After unlock the core matches the cached flags beyond that watermark against the
persona's own spenders, tokens and vaults, then advances it. The app never sends a persona's
watermark to the server. If the watermark is older than the oldest cached flag, the persona
rescans its approvals and vault queues from the chain and tells the user that alerts from that
period may be missing.

**Install mode is inside the slot.** Slot content version 2 gives the first reserved byte of
the 512-byte plaintext a meaning: `0` wallet, `1` guardian. Both slots of an install are written
with the same mode at setup and the mode never changes; becoming a guardian requires erasing the
app. Content version 1 reads as wallet, so existing slots need no rewrite. Size, layout and the
inner blob format are unchanged.

## Consequences

- Footprint and timing tests cover the install store: its size and contents do not depend on
  which persona was opened or whether a duress PIN exists.
- The lock screen and everything before unlock is identical in both modes, because the mode is
  only known once a slot opens.
- A persona that stays closed longer than the cache's retention may miss alerts for that gap;
  it is told so and rescans from the chain.

## Alternatives considered

- **Cursor and cache per persona:** links the personas on the network and loses flags for the
  persona that was not open.
- **Mode in a plain preference:** readable at rest and unnecessary, since nothing before unlock
  depends on it.
