# 0011. Push notification provider and broadcast wake

- Status: Accepted
- Date: 2026-12-08

## Context

Alerts must reach the phone within a minute of an attack block. The backend keeps no per-user
state ([0015](0015-blind-backend.md)), so it cannot know whom a flag concerns; push can only be
a wake-up, and the phone decides whether anything is relevant. The provider sees tokens and
timing, and whoever can send to a token can put text on the lock screen.

## Decision

**Provider:** the Expo push service, forwarding to FCM and APNs. The official project enables
Expo's push access-token enforcement, so only the official backend, holding the access token as
a secret, can send to the official app's tokens.

**Registration** is anonymous: `POST /v1/push-tokens` with provider and token only, repeated at a
random time every 30 days; tokens not refreshed for 60 days, or reported unregistered by Expo,
are deleted. No device, persona or address is attached.

**Broadcast wake.** When a red or caution flag is published, the backend sends the same empty
wake to every token, coalesced to at most one broadcast per 10 s. The payload has no text: a
data-only message on Android and a background push on iOS until the notification extension ships;
nothing identifies the flag. Vault flags are rationed to a few wakes an hour per vault and per chain,
so a vault made for the purpose cannot turn its own events into a stream of pushes.

**Deciding on the phone.** The install keeps one *union* match filter for both personas, so
nothing readable while locked is per slot:

- A counting Bloom filter of 8 192 four-bit counters (4 KiB), 7 hash functions, over entries
  `keccak256(install_salt || chain_id || address)`. `install_salt` is 32 random bytes created
  at setup. Filter and salt are stored outer-wrapped and readable after first unlock
  ([0004](0004-key-storage-and-persona-partitioning.md)).
- Each slot contributes exactly 256 inserts, always: the bundled list of the most common
  spenders and tokens per chain (about 128 entries: Permit2, major routers and marketplaces,
  leading stablecoins), deduplicated and always included in full; then the slot's own spenders
  and flagged-risk tokens, up to 256 minus the size of that list; then random entries. A hit
  on a common address says nothing about which persona, or whether a second one, uses it.
  The filter always holds 512 inserts and has the same fill level whatever the configuration
  or use. A slot with more own entries than fit keeps the most recent and loses matching on
  the rest, with a warning in settings.
- When an open persona's entries change, Rust removes that slot's previous 256 inserts (the
  list is kept in its encrypted persona store) and adds the new 256; the other slot's inserts
  are never seen. Slot B's padding is inserted at setup, whether or not a duress PIN exists.
- Counters are four bits and saturate at 15; a saturated counter is never decremented, so
  removals cannot corrupt the filter.
- Vault addresses are never in the filter. Every `vault_tx_queued` or `vault_config_change`
  flag produces the generic notification on every install.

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

**Self-hosted backends** cannot send to the official app. Their users rely on feed polling at
app start and on background fetch, or build the app against their own Expo project.

## Consequences

- Expo, Google and Apple learn that a token received a wake at a time; every token receives the
  same wakes, so even that says nothing about the user.
- Every install wakes for every flag; flags are rare, and the filter keeps irrelevant wakes
  invisible on Android and, with the entitlement, on iOS.
- The broadcast scaling ceiling and upgrade path are in [0015](0015-blind-backend.md).
- Residual risks: (1) without the filtering entitlement, iOS gives no one-minute guarantee;
  (2) if the iOS extension fails or a sender omits `mutable-content` (only the access-token
  holder, such as a compromised official backend, can), iOS shows the sender's text;
  (3) a Bloom false positive (about 1 %) shows a notification that leads to no alert; under
  coercion, a notification followed by nothing in the decoy is unremarkable for the same reason,
  and every vault flag causes one on every install; (4) delivery depends on third parties, made
  visible by "watcher last seen"; (5) forensic code running after first unlock, combined with
  knowledge of the open persona's entries, can detect a rare spender or token that this persona
  does not use, which points to another persona. Common addresses are hidden by the padding,
  and the constant fill level reveals nothing on its own.

## Alternatives considered

- **Per-device targeted push:** requires the server to map alerts to tokens, which is the
  linkage this design removes.
- **FCM and APNs directly:** one fewer third party, two credential types, no privacy gain with
  empty payloads.
- **Polling only:** no one-minute target in the background.
- **Self-hosted relay (ntfy, UnifiedPush):** no iOS support.
