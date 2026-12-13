# 0021. Two-phone pairing, signed frames and the 2-of-2 release

- Status: Accepted
- Date: 2026-12-10

## Context

A vault is guarded by a second phone. The two phones must agree on who the other is, build one
vault from one set of parameters, release funds together when the user wants an instant
withdrawal, and hand a vault to a new guardian when a phone is lost. There is no account, no
server session and no shared secret to start from, and the backend must never be able to move
funds or decide who guards a vault ([0017](0017-vault-architecture.md)).

The phones can only exchange what a screen and a camera carry: QR codes or pasted text. Anyone
who can see a screen, or sits between the two users, can read, replace, drop and replay what
travels. The design has to stay safe in that setting, and it has to run offline.

## Decision

**Frames.** Everything the phones exchange is a frame: a version byte, a kind byte and
fixed-width big-endian fields, at most 2,048 bytes, shown as one to four text parts
`vgp1:{i}/{n}:{base64url}` of at most 700 characters. Decoding accepts the parts in any order
and rejects a different version, a repeated or missing part, padding, trailing bytes, labels that
are not plain text and any number out of range. Decoding trusts nothing: what a frame means is
checked by the pairing and signing code, never by the decoder. Transaction requests carry the
raw fields (at most 1,536 bytes of call data), never a hash, so the receiving phone decodes and
hashes them itself.

**Pairing.** The main phone and the guardian run a commit-reveal exchange with no I/O and no
clock of their own; every step that depends on time takes `now`, and the whole pairing must
finish within five minutes.

1. The main phone shows a commit: SHA-256 over a domain tag, its public key, a 16-byte random
   nonce, its label and the agreed parameters (chain, cooldown, expiration). Parameters are
   checked against the vault rules, so a pairing cannot agree on something a vault would refuse.
2. The guardian scans the commit and answers with its key, nonce and label, signed with its
   account key over a statement that includes the commit it saw. The signature proves it holds
   the key and cannot be replayed into another session.
3. The main phone reveals what it committed to plus the parameters, signed over everything both
   phones have contributed. The guardian recomputes the commit from the reveal and refuses any
   difference.
4. Both phones hash the same transcript into a six-digit code and the users compare it by eye.
   The commit fixed the main phone's side before the guardian's nonce existed, so an attacker who
   swapped a key or the parameters needs a matching code and has one chance in a million per
   attempt. Any error, wrong order, timeout or mismatch discards the session for good; there is
   no retry of a half-finished session.

Each phone then holds a pairing record: its own address, the peer's address, public key and
label, the parameters and the transcript, a hash of everything both sides contributed. The record
lives in the sealed native section of the persona store, written and read only by the native
signer. The pairing key signs only statements built by this module, each under its own domain
tag, so it can never be made to sign a transaction or a typed-data digest. A phone refuses to
pair with itself, and re-pairing with a different peer is refused while any checked vault exists.

**The vault plan.** The main phone draws the creation salt and signs a plan statement over the
transcript, chain, owner, guardian, cooldown and salt. Owner, guardian, chain and cooldown come
from the pairing record, so the caller supplies only the salt. The guardian verifies the
signature with the key it stored at pairing, then checks that the plan names itself as guardian,
the paired phone as owner and the agreed chain and cooldown. A genuine signature alone is not
enough: a plan from an earlier pairing, with one field changed, or with a fresh salt on an old
signature fails. The vault creation itself is described in [0017](0017-vault-architecture.md).

**The 2-of-2 release.** An instant release is a Safe transaction that needs both owners. The
main phone signs the Safe transaction hash through the normal signing sheet, then wraps it:

- The request frame holds the raw transaction fields, the owner's Safe signature and an expiry.
  A second signature, made with the pairing key, covers a domain tag, the transcript, the hash,
  the expiry and the owner signature. It stops a relay from extending a request or reusing one
  from an earlier pairing of the same two phones.
- The guardian recomputes the hash from the raw fields, checks the pairing signature against the
  stored peer key, checks that the owner signature recovers to the paired main phone, checks the
  request is fresh (not expired, and not claiming more than five minutes of life) and checks that
  the Safe is one of the vaults native code pinned with this phone as guardian and the paired
  phone as owner. Only then does it show the transaction, decoded from the same bytes it signs.
- The guardian answers with a signature frame, but only after recovering the signature to its own
  account over the hash it computed. A signature by another key or over another transaction never
  leaves the phone.
- The main phone accepts the answer only for the hash it computed from its own copy of the
  transaction, signed by the guardian recorded in the pairing. The frame's own claims about the
  hash or the signer count for nothing. The two signatures are then combined and sent.

A request a guardian has approved stays valid on chain until the Safe nonce moves; stopping on
the main phone cannot recall an approval already given.

**Moving a vault to a replacement guardian.** Replacing the guardian is one Safe batch that
disables the old canceller, swaps the guardian owner, deploys the new canceller and enables it.
The core builds it from fresh owner and module reads and returns a ticket for exactly that
transaction; the signing policy accepts an admin call only with a matching ticket. The old
guardian co-signs through the release exchange above, rebuilds the batch from its own fresh
reads and refuses unless the result is byte-equal. The canceller salt mixes 32 random bytes per
attempt, so a retry never reuses an address. The vault record changes only after the chain
confirms the batch, and the old guardian keeps its pin, marked inactive and naming the new
guardian, instead of deleting it. Then the main phone signs a move frame over the transcript of
the pairing with the new guardian, naming the three contracts. The new guardian accepts it only
if the owner is the phone it paired with, it is named as guardian, the chain matches and the
chain reads agree. Native pin transitions (promote, apply a replacement, recover) require raw
chain reads that the core verifies against the stored pin and pairing; a claim from JavaScript
alone does nothing.

**Successor pairing.** The main phone pairs with the incoming guardian before the batch runs and
keeps that pairing as a successor beside the pairing in force. The old guardian still has to
co-sign the replacement, so the pairing in force does not change until three things hold: the old
guardian's signature for the staged replacement was accepted, the chain shows the new guardian and
its canceller on the vault, and the core has checked those reads against the staged pin. Only then
does the successor take over and the staged pin replace the old one, so a replacement that never
confirms leaves the old guardian in place. Until the user confirms on the main phone that the new
guardian has received the vault code, the main phone shows the vault as waiting for it to join, not
as protected by that phone, and can show the vault code again.

**Lost-guardian restore.** When the guardian phone is gone, its install key can be restored from
the guardian's words or backup file. The pin is rebuilt from core-verified chain reads, and
becomes active only when an existing pairing with that guardian vouches for it or the user
confirms the guardian address in a native window that blocks screenshots. The restored pairing
has no keys: a zero peer key and transcript. It can still cancel withdrawals, which needs only
the guardian account, but an early release needs a fresh pairing.

**Why the server is not in the path.** No frame goes through the backend. The backend sees
no pairing, no plan and no release, and a vault's address reaches it only as a watch entry for
alerts. A compromised server therefore cannot pair a wrong peer, change a plan, or sign or
withhold a release. Its worst effect is a wrong or missing alert, which the app covers by
reading every slot's queue from the chain at unlock.

## Consequences

- Replay window: a request is valid for five minutes and a pairing for five minutes. An
  approval already given stays valid until the Safe nonce moves.
- One peer per persona. Re-pairing with another peer is refused while a checked vault exists, and
  the guardian changes only through the replacement flow. A persona has at most four
  vaults, equal to the four vault slots every persona reads.
- A guardian that restores from words or a file has no pairing keys, so early release needs
  re-pairing; cancelling does not.
- The pairing record and its transitions are written twice, in Kotlin and Swift, sharing
  conformance vectors. Moving the record codec and transitions into the core as pure functions
  over bytes is planned, so native code keeps only storage and the user interface.
- A compromised JavaScript bundle can replay genuine reads of the real chain state, but cannot
  make a different vault pass a pin transition.
- A first-broadcast front-run of a replacement can make the batch revert. That costs gas only,
  and the retry uses a new canceller address.
- The six-digit code rests on the users really comparing it. A user who skips the comparison
  accepts whatever key was shown.

## Alternatives considered

- **Server relay for pairing and release:** adds a party that could drop, delay or reorder
  frames and a place to store transcripts, for no gain in the checks the phones must do anyway.
  It would also give the backend a say in who guards a vault.
- **Noise or SPAKE2 with a shared code typed on both phones:** well studied, but needs a live
  channel between the phones and a longer code, and offers nothing for the later signed frames.
  Commit-reveal with a visual comparison gives the same bound with no channel.
- **Raw QR of Safe transaction hashes:** the guardian would sign a hash it cannot decode, which
  is the blind signing the wallet exists to prevent. Raw fields let it show what it signs.
- **One long-lived shared secret from the first pairing:** a leaked secret would allow forging
  requests with no signature to point at; per-key signatures bound to the transcript can be
  checked against a stored public key alone.
