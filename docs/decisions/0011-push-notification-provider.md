# 0011. Push notification provider and broadcast wake

- Status: Accepted
- Date: 2026-12-08
- Amended 2026-12-09: vault Safes are in the union filter and a vault flag wakes only the installs
  that hit it, instead of waking every install. Each slot's list ends in a keyed tag, so 255 entries
  are content. Vault flags are kept in the install cache apart from other flags, and queues are re-
  read from the chain when the cache cannot cover them. Registration accepts only Expo tokens.
- Amended 2026-12-10: a vault flag the hourly allowance refuses is deferred and sent when the window
  frees, at most an hour late, and ownership and upgrade flags have their own allowance of 12 an
  hour per chain, so vault traffic cannot starve them. Failed wake sends back off from 10 seconds to
  5 minutes. Invalid provider credentials never delete a token; they raise an operator warning, and
  dead-token deletions share a cap of 100 per wake. A registered vault is never evicted from the
  watch set; when a chain's set is full the server refuses a new vault, and a sweep removes only
  entries that fail the vault check twice on a fresh head. See "Watch set" below.

## Context

Alerts must reach the phone within a minute of an attack block. The backend keeps no per-user
state ([0015](0015-blind-backend.md)), so it cannot know whom a flag concerns; push can only be
a wake-up, and the phone decides whether anything is relevant. The provider sees tokens and
timing, and whoever can send to a token can put text on the lock screen.

## Decision

**Provider:** the Expo push service, forwarding to FCM and APNs. The official project enables
Expo's push access-token enforcement, so only the official backend, holding the access token as
a secret, can send to the official app's tokens.

**Registration** is anonymous: `POST /v1/push-tokens` with provider, token and the platform, which
only selects the shape of the wake. The provider is always `expo` and the token must have the
`ExponentPushToken[...]` form: Expo refuses a whole request over one token it cannot route, so
a single foreign token would silence every device sent with it. The app renews at a random
time 20 to 30 days later. Tokens not refreshed for 60 days, or reported unregistered or with
invalid credentials by Expo, are deleted; a token Expo refuses on its own is deleted at once, and
one that keeps failing alone after three wakes. Nothing is deleted unless Expo served other
devices in the same wake. A refused batch is halved until the offending token is alone, and a
retry resumes after the last page handed over. No device, persona or address is attached.

**Broadcast wake.** When a red or caution flag is published, the backend sends the same empty wake
to every token, coalesced to at most one broadcast per 10 s. The payload has no text: a data-only
message on Android and a background push on iOS until the notification extension ships; nothing
identifies the flag. Vault flags are rationed to 3 wakes an hour per vault and 30 per chain, so a
vault made for the purpose cannot turn its own events into a stream of pushes. The flags themselves
are never held back and stay in the feed.

**Deciding on the phone.** The install keeps one *union* match filter for both personas, so
nothing readable while locked is per slot:

- A counting Bloom filter of 8 192 four-bit counters (4 KiB), 7 hash functions, over entries
  `keccak256(install_salt || chain_id || address)`. `install_salt` is 32 random bytes created
  at setup. Filter and salt are stored outer-wrapped and readable after first unlock
  ([0004](0004-key-storage-and-persona-partitioning.md)).
- Each slot contributes exactly 256 inserts, always: 255 of content and a keyed tag (below).
  The content is the bundled list of the most common spenders and tokens per chain (about 128
  entries: Permit2, major routers and marketplaces, leading stablecoins), deduplicated and always
  included in full; then the slot's own spenders, flagged-risk tokens and vault Safes, up to 255
  minus the size of that list; then random entries. A hit
  on a common address says nothing about which persona, or whether a second one, uses it.
  The filter always holds 512 inserts and has the same fill level whatever the configuration
  or use. A slot with more own entries than fit keeps the most recent and loses matching on
  the rest, with a warning in settings. Vault Safes are placed last, so they are the entries kept
  when the rest do not fit: a queued withdrawal is the alert a user can least afford to lose.
- When an open persona's entries change, Rust removes that slot's previous 256 inserts (the
  list is kept in its encrypted persona store) and adds the new 256; the other slot's inserts
  are never seen. Removing decrements counters both slots share, so the last entry of each list
  is a tag keyed from the install salt and the slot's own entropy over the other 255, and Rust
  checks it before removing anything. A list the slot did not write, such as the other slot's,
  one from a restore or one a caller made up, is refused rather than silently blinding the
  other persona. Slot B's padding is inserted at setup, whether or not a duress PIN exists.
- Counters are four bits and saturate at 15; a saturated counter is never decremented, so
  removals cannot corrupt the filter.
- A vault's Safe is hashed with the install salt like any spender, so the filter does not show
  which entries are vaults or whether a persona owns one. A `vault_tx_queued`,
  `vault_config_change` or `vault_no_expiry` flag therefore wakes only the installs that hit the
  filter on its Safe, like any other flag. The first design left vaults out and woke every install
  for every vault flag, but anyone can queue withdrawals on a vault of their own for a few cents,
  so strangers' vaults would make every phone buzz and teach users to switch alerts off. A flag
  of a kind the build does not know, which the app cannot match, still raises the notification.

On a wake, the handler fetches new flags anonymously, verifies them, and checks each against
the union filter:

- Android: data-only high-priority message. On a hit, the app shows a local notification with a
  fixed string ("Vigil has a new alert"); on a miss, nothing.
- iOS: a Notification Service Extension does the same and replaces title and body with the
  fixed string. Suppressing the notification on a miss needs Apple's
  `com.apple.developer.usernotifications.filtering` entitlement, requested with the developer
  account. Until granted, wakes go out as background pushes, which iOS delivers on a best-effort
  basis.

Per-persona matching, alert content and acknowledgement happen after unlock, in the open
persona only.

**Surviving a flood.** The install cache keeps the newest 500 flags, and cheap withdrawals queued
on an attacker's own vault could otherwise push a victim's flag out before the phone looked.
Vault flags therefore have their own room of 500, shared evenly per Safe, so one noisy vault
cannot take the places of others. When a persona's last-seen flag is older than what the cache
still holds, the app reads each of its vaults' Delay queues from the chain through two agreeing
sources and raises a red alert for every waiting item, whether or not a flag for it survived. The
cache is a convenience that a flood can overrun; the chain holds the withdrawals.

**Watch set.** Amended 2026-12-10. The backend watches a vault from a registration that carries no install,
device or token identity, for 30 days, renewed at each unlock of a persona that owns it. A registered
vault is never evicted to make room. Each chain holds at most 1,000 entries on a testnet and 10,000
on a mainnet; beyond that a new vault is refused with `unavailable`, the server logs `watch_set_full`
with the chain id only, and the app shows that alerts are not active. A lapsed entry is kept for 30
days and re-registers without free room. A vault the set already holds answers `204` without a chain
read, so timing does not depend on a check. Every ten minutes a sweep re-runs the full vault check on
100 random entries and deletes one only after it fails twice on a fresh head; a node failure never
removes an entry, and the inert pad vaults ([0017](0017-vault-architecture.md)) are never removed.

**Self-hosted backends** cannot send to the official app. Their users rely on feed polling at
app start and on background fetch, or build the app against their own Expo project.

## Consequences

- Expo, Google and Apple learn that a token received a wake at a time; every token receives the
  same wakes, so even that says nothing about the user.
- Every install wakes for every flag, vault flags excepted, which wake the installs that hit the
  filter and at most 3 times an hour per vault; flags are rare, and the filter keeps irrelevant
  wakes invisible on Android and, with the entitlement, on iOS.
- The broadcast scaling ceiling and upgrade path are in [0015](0015-blind-backend.md).
- Residual risks: (1) without the filtering entitlement, iOS gives no one-minute guarantee;
  (2) no wake carries text on any platform, so even the access-token holder cannot put words on
  the lock screen; until the iOS extension ships, an iOS wake is a background push that shows
  nothing itself; (3) a Bloom false positive (about 1 %) shows a notification that leads to no
  alert; under coercion, a notification followed by nothing in the decoy is unremarkable for the
  same reason; (4) delivery depends on third parties, made visible by "watcher last seen";
  (5) forensic code running after first unlock, combined with knowledge of the open persona's
  entries, can detect a rare spender or token that this persona does not use, which points to
  another persona. Common addresses are hidden by the padding, and the constant fill level
  reveals nothing on its own; (6) the hourly wake allowance per vault and per chain can be used
  up by someone who deploys many vaults, so the wake for a real vault flag may come up to an hour late
  (a refused flag is deferred, not dropped). The flag stays in the feed and the app reads vault
  queues from the chain whenever it opens;
  (7) a vault's watch entry on the backend is renewed only while a persona that owns the vault is
  unlocked, because renewing in the background would need vault addresses readable without the
  PIN and would make duress mode distinguishable. A long-unopened install can therefore stop
  being watched, which the app shows; (8) someone who deploys as many valid vaults as a chain's
  watch set holds, and keeps renewing them, can lock new registrations out, because a registered
  vault is never evicted and registration is not priced by proof of work alone. The app shows that
  alerts are not active and reads the queue from the chain at unlock.

## Alternatives considered

- **Per-device targeted push:** requires the server to map alerts to tokens, which is the
  linkage this design removes.
- **FCM and APNs directly:** one fewer third party, two credential types, no privacy gain with
  empty payloads.
- **Polling only:** no one-minute target in the background.
- **Self-hosted relay (ntfy, UnifiedPush):** no iOS support.
