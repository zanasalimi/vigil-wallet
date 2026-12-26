# 0023. Pairing book in the core and twelve vault slots

- Status: Proposed
- Date: 2026-12-15
- Amends: [0017](0017-vault-architecture.md) (four vault slots), [0021](0021-two-phone-pairing-and-frames.md) (one peer per persona, record in native code)

## Context

[0021](0021-two-phone-pairing-and-frames.md) gives a persona one pairing record with one peer
and up to four vaults, written twice, in Kotlin and in Swift, against shared vectors. With the
guardian as a role ([0022](0022-guardian-as-a-role.md)) a persona owns vaults guarded by
different people and guards vaults of others at the same time. The record becomes a set of
pairings with their own pins, successors and staged replacements: a larger state machine whose
mistakes let a guardian sign for the wrong vault or stop it cancelling.

[0017](0017-vault-architecture.md) hides how many vaults a persona has by reading four slots on
every path, padding empty ones with published inert pad vaults. That has to cover guarded
vaults too without making the count observable.

## Decision

**A pairing book per persona.** The sealed native section holds a pairing book: pairings, each
with role (owner or guardian), the key it uses (a wallet account for an owner, a guardian key for
a guardian), peer key and label, parameters, transcript and its vault pins with their states
(provisional, checked, inactive) and any successor or staged replacement. Each pin belongs to
one pairing. The rules of [0021](0021-two-phone-pairing-and-frames.md) apply per pairing: a
pairing with a checked vault is never replaced except through the replacement flow; there is at
most one active pairing per role and peer key, and further vaults with the same peer go under
that pairing. A `(chain, Safe)` appears in at most one active pin across the whole book, so no
second pairing can rebind a vault and no vault is both owned and guarded.

**Limits.** A persona owns at most 4 vaults and guards at most 8. A guardian that is full
refuses at the code confirmation, before the owner can plan a vault, so no vault is deployed
with a guardian that will not pin it. Inactive pins kept after a replacement do not count and
take no read slot; the book keeps the newest 8 of them. The UI reads the limits from the core.

**The book's codec and transitions move into the core.** They become pure functions over bytes:
decode, encode, and each transition (pair, plan, provisional pin, verified, staged, replaced,
recovered, forget) returning a new book or an error. Native code keeps storage, the windows the
user answers and the rule that only native code writes the section. JavaScript still reads only
public data. The book is versioned, and an unknown version or section is refused, never read as
something else. On first open after the update each persona converts its record. The old record
stays in place until the new book decodes and round-trips to the same pins, and both are written
in one sealed write. If conversion fails, the old record stays in force for cancelling, and the
app says that guarding needs attention. It never falls back to an empty book, which would
silently drop a cancel. A persona that is never opened keeps the old form until it is.

**Twelve slots, always.** Every persona reads and registers 12 vault slots, 4 for owned vaults
and 8 for guarded ones, on every path (unlock, renewal, queue reads, rescan, recovery and both
vault lists), in random order through one code path. The 8 guardian slots' gas reserves are read in the same plan on every cycle,
with pad guardian addresses for pad slots. Empty slots use pad vaults: the existing 4
plus 8 more created the same way with salt indices 4 to 11, deployed by the pad command on each
supported chain before release. The server's pad check reads the core's list and needs no other
change. Each slot's addresses go into that persona's share of the alert filter, inside its fixed
255 content entries. The UI never shows slots or pads; a limit is shown only when the user
reaches it, as a plain sentence.

## Consequences

- Request count, order, size and timing do not depend on how many vaults a persona owns or
  guards, or on its role. An operator that reads request bodies can still recognise the
  published pads, as already recorded in the threat model.
- Unlock reads 12 slots instead of 4, in one batched call per chain, and every install
  registers 12 watch entries; pads are shared, so the server's watch set grows only by the 8 new
  pads per chain.
- The double Kotlin and Swift record and its conformance vectors go away; native tests keep only
  storage and window behaviour.
- A ninth guarded vault or fifth owned vault is refused with a clear message. Raising a limit
  later needs more pads and a new record.

## Alternatives considered

- **No limit on guarded vaults:** read volume and unlock time would grow with the count, which
  shows the count, and the alert filter has a fixed share per persona.
- **Slot count that grows with use:** the count becomes visible to anyone who sees traffic sizes.
- **Reuse the four pads for guarded slots:** one persona would ask about the same pad twice, a
  pattern that changes as real vaults replace pads.
- **Keep the record in Kotlin and Swift:** two copies of a larger state machine, each a place for
  the two platforms to disagree about which vault a key may sign for.
