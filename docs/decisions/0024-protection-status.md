# 0024. One protection status

- Status: Proposed
- Date: 2026-12-15

## Context

The app tells users whether they are protected in several places: a "Protected" pill on Home,
banners, alert screens, Settings rows and a watcher line. Each reads its own inputs, and the
pill hides only when the phone is offline, so it can say "Protected" while the backend, the
watcher or the simulator is down. A wallet that claims protection it does not have is worse than
one that claims none. The status does not decide what gets signed, but users act on it, so a
network attacker must not be able to make it look better than it is.

## Decision

**One object, one function.** A pure function in the app turns the inputs below into one status
with a level, `checking`, `protected`, `limited` or `offline`, plus the reasons. The pill, the
banner, Settings and the vault screens all read it; none computes its own.

**Inputs and where they come from.**

| Input | Source | Signed |
| --- | --- | --- |
| Network reachable | OS connectivity | Local |
| Backend answering, and its answers verifying | Age of the last flag feed that verified against the pinned key | Yes |
| Watcher keeping up, per active chain | Watcher head in the signed feed against the chain head from the app's own RPC | Yes, and local |
| Simulator live, per active chain | New `simulation` entry in the signed feed, from a server liveness probe | Yes |
| Chain reads working, per active chain | The app's own RPC calls | Local |
| Alerts can reach the phone | Notification permission; on Android also push registration | Local |
| Phone not modified | The native integrity probes ([0025](0025-device-integrity-warning.md)) | Local |
| Vault watches in place | Each slot's last registration, pads included | Local record of signed answers |

Active chains are the chains of the shared network settings plus the chains of the persona's
vault slots, so both personas compute from the same kinds of inputs.

**Only verified or local evidence can raise the status.** `protected` needs every input fresh
and good. An unsigned answer, such as `/health`, or a feed that fails verification can only
lower it. With no evidence yet the level is `checking`, never `protected`. `offline` means no
network, or neither the backend nor any chain answers; `limited` means anything else is missing,
and each reason has plain wording and a next step.

Ages are measured on a monotonic clock, so setting the device clock back cannot make an old feed
look fresh. A phone the probes call compromised, or an app they call tampered, is never
`protected`: the threat model claims nothing for such a device.

**The server liveness probe.** Every 60 seconds the API simulates a fixed zero-value call on the
latest block of each chain it serves and keeps the outcome in memory. The feed reports, per
chain, whether the last probe within 120 seconds succeeded. It shows that the simulator and its
node answer, nothing more, and signing never reads it. A compromised server can lie here as it
can about flags; that is a wrong or missing alert, which invariant 2 already accepts.

**iOS without push.** On iOS, wakes are best effort until push is in place. This is a separate
notice, not a lower level, and push registration is not an input there, because the app reads every vault from the chain at unlock and the
cooldown is at least 24 hours.

## Consequences

- The feed is fetched at most every 5 minutes while the app is in the foreground, so a
  stale feed is detected within one interval.
- A backend that runs without provider keys reports simulation unavailable, and the app shows
  limited protection, which is the truth.
- Signing does not read this status. A failed simulation still blocks or hardens that request
  on its own, as before.

## Alternatives considered

- **Each screen keeps its own checks:** the disagreement that caused the problem.
- **Simulation health from the user's last signing attempt:** most users sign rarely, so it is
  stale exactly when it matters.
- **Show `protected` until something fails:** the default would be the claim most likely to be
  false after a restart or a network change.
