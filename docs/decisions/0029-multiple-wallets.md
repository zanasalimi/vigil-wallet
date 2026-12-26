# 0029. Several wallets per persona in a fixed-size list

- Status: Proposed
- Date: 2026-12-16
- Amends: [0004](0004-key-storage-and-persona-partitioning.md) (what a persona stores), [0014](0014-backup-format.md) (lists in the backup), [0023](0023-pairing-book-and-vault-slots.md) (the sealed native section)

## Context

Each persona has had one wallet: account 0 of its recovery phrase, or account 1 when account 0
is kept as an older guardian key. People keep money in several accounts, watch addresses they
do not control and bring keys made in other wallets. Imported keys already have eight slots in
the key slot, with no way to use them.

More wallets touch three things the design depends on. The signer must never sign for a key
the user did not add, and JavaScript is treated as possibly compromised. Duress mode must not
show through how many wallets a persona has, in storage, timing or requests. And a vault's
owner key must never be lost from view while the vault exists.

## Decision

**A wallet list per persona, in the sealed native section.** It sits beside the pairing book
and has three kinds of entry: derived (`m/44'/60'/0'/0/i`, `i` from 0 to 63), imported (one
of the key slot's imported keys) and watch (an address with no key). A persona holds at most
8 entries; at least one is derived. The codec and every change to it are pure functions in
the core. Native code stores the bytes and is their only writer. JavaScript reads a view and
asks native code for changes.

**Fixed size.** The list always encodes to 1040 bytes: a header and 8 entries of 128 bytes,
unused bytes zero. It is only stored inside authenticated encryption, so the zeros reveal
nothing, and they let the decoder accept exactly one encoding. A list that does not decode
is unreadable: the app then shows and signs for the first derived wallet only, and never
writes over it.

**Identity is a serial number.** Each entry gets an id that is never reused, and a removed
derived index is never reused either. Signing, WalletConnect sessions and the selected
wallet refer to the id, so nothing that pointed at a removed wallet can reach a new one.

**Allow-list for signing.** Every signing call names a wallet id. The core resolves it against
the list native code read from its own storage: a watch entry or an unknown id is refused
before any sheet opens, and no call takes an address as the signer. A vault owner is always a
derived wallet, because a vault is recovered from the recovery phrase.

**Imported keys and watch-only wallets.** An imported key is entered in a native window and
stored with its list entry in one write. It is refused when it equals any key the phrase
already makes. Watch addresses that belong to this persona are refused; addresses of the
other persona are never consulted, so a refusal cannot reveal them.

**Constant work.** Each persona creates its list once, at its first open. Unlock derives one
key per position, and every change is one sealed write of the same size. A refresh reads
balances for all 8 positions, with published pad addresses for empty ones. A one-time scan
of 16 derived accounts runs at every persona's first open, finding used accounts after a
restore and doing the same work in a decoy.

**Backup.** The list goes into the backup file's existing fixed-size section, with names
and watch entries. File size and format version do not change. The recovery phrase restores
only derived wallets that the scan finds.

## Consequences

- Request count, storage size and unlock work do not depend on how many wallets a persona
  has. Pad addresses are public, as pad vaults already are.
- At most 8 wallets and 64 derived accounts over the install's life. Removal cannot be undone
  for an imported key without the key itself.
- Removing a wallet ends its WalletConnect sessions first and is refused while it owns a vault.
- An imported wallet cannot own a vault, and is covered only by the backup file.

## Alternatives considered

- **List in the app's own storage:** a compromised bundle could add an address the signer
  would then trust.
- **A list that grows with use:** its size and refresh volume would show the count.
- **Ids as positions:** a stale session or selection could point at a new wallet in the same position.
- **Reuse removed derived indices:** a new wallet could inherit the old one's address, history
  and connected apps.
