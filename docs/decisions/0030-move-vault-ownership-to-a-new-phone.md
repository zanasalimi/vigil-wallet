# 0030. Moving vault ownership to a new phone

- Status: Proposed
- Date: 2026-12-18
- Amends: [0017](0017-vault-architecture.md) (owner key and recovery)

## Context

An owner who changes phone must keep control of their vaults. The vault's owner key derives from
the wallet seed, so any phone that restores the same wallet words can sign as the owner. The
guardian key and the pairing between the two phones are separate and do not move.

## Decision

**Restore, do not transfer.** The new phone restores the wallet words. Vault discovery then finds
the vaults the owner address controls, and the native recovery check confirms each candidate
against the chain before the pairing is re-added. No pairing key, seed or recovery secret travels
between phones, by QR or any other channel.

**No on-chain call and no delay.** The owner address does not change, so the Safe, the delay
module and the guardian stay as they are and the guardian sees nothing.

**The old phone erases through Settings.** The Move screen has no erase button. Until the old
wallet is erased from Settings, that phone can still sign as owner, and the screen's warning says
the code is only for the person's own new phone. Erasing is the user's choice; the app never
erases on its own.

**The code is a pointer.** The QR carries the chain, the vault's public address and a ten minute
expiry, with a check that catches a changed field. The new phone reads it, then finds the vault on
the chain with its own keys and asks for the native confirmation, so a forged code adds nothing.

## Consequences

- Cheap and safe for the common case: nothing new to get wrong in the signing path.
- Someone holding the seed can always act as owner; that was already true and is not widened.
- Replacing the owner address itself (a different key) is not covered. That needs an owner swap
  through a Safe batch with a delay window and gets its own record if it is ever needed.

## Alternatives considered

- **On-chain owner swap.** Rotates the owner key but needs new core support, two signatures and
  a 48 hour cancel window, for a case the seed already covers.
- **Move pairing keys by QR.** Puts key material on a camera path; refused.
