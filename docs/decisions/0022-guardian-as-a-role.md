# 0022. Guardian as a role, with its own recovery words

- Status: Proposed
- Date: 2026-12-15
- Supersedes: the install mode in [0018](0018-shared-flag-cache-and-install-mode.md) (the flag cache and cursor decisions stand)
- Amends: [0004](0004-key-storage-and-persona-partitioning.md) (slot plaintext), [0017](0017-vault-architecture.md), [0021](0021-two-phone-pairing-and-frames.md)

## Context

Since [0018](0018-shared-flag-cache-and-install-mode.md) an install is either a wallet or a
guardian, fixed at setup. A guardian is usually a friend's or relative's everyday phone, so
asking them to keep a phone that only guards is unrealistic. Every install must be a normal
wallet that can also guard any number of other people's vaults while its owner keeps vaults of
their own with their own guardians.

The guardian key is half of every 2-of-2 release and the only key that can cancel a queued
withdrawal. Once the same app talks to dapps, that key must stay out of reach of every dapp
request path, including a compromised JavaScript bundle. Wallet recovery words are the secret
users are most often tricked into typing somewhere; losing them must not also hand over the
vaults the user guards for other people. Under duress the decoy persona must look the same in
UI, storage, timing and server data, and existing guardian installs must keep their vaults.

## Decision

**Every install is a wallet.** Setup and restore no longer ask what the phone is for. Guarding
and owning are per vault, inside the persona's pairing book
([0023](0023-pairing-book-and-vault-slots.md)).

**A guardian secret per slot, separate from the wallet words.** Each slot holds a guardian
entropy of 16 bytes, shown to the user as 12 guardian recovery words. It is never derived from
the wallet entropy and the wallet entropy is never derived from it.

- Slot A's `GE` is drawn from the operating system's CSPRNG by the core when the slot is
  provisioned, whether or not the user ever guards, so its presence and the time it took say
  nothing about the persona's role.
- Slot B's is one-way from slot A's, mirroring the decoy wallet:
  `GD = HKDF-SHA256(ikm = GE, salt = "", info = "vigil-decoy-guardian-v1", length = 16)`. The
  real guardian words restore the decoy's, and the decoy shows its own words.
- The field is a length byte and 32 random-padded bytes in the slot plaintext's reserved area
  (offsets 440 to 472), so the sealed slot keeps its size and layout. It is sealed under the
  password-and-hardware key and outer-wrapped like the wallet entropy
  ([0004](0004-key-storage-and-persona-partitioning.md)). Secure Enclave and Keystore cannot
  hold the keys themselves: neither supports secp256k1, which the Safe and canceller require.

Keys, never on a BIP-44 path, so guardian words imported into any other wallet show unrelated
accounts and no guardian key:

```
K   = HKDF-SHA256(ikm = guardian entropy, salt = "", info = "vigil-guardian-seed-v1", length = 64)
k_i = BIP-32 master key from K, child i' (hardened),   0 <= i < 64
```

An index is taken only when a guarding pairing is confirmed and is never reused in a persona.
Guardian addresses are stored in the pairing book when a pairing is made, so unlock derives
nothing. Each signature with a guardian key is behind the native sheet and user presence.

**Backup.** Each persona has two backup statuses, wallet words and guardian words, kept in its
sealed store and shown from the first unlock in both personas whether or not it guards. Nothing
about backup is shown before unlock. The guardian words get the same gate as the wallet words:
native window, password and user presence, screenshot blocking, three-word check, and the title and
word grid say "Guardian recovery words, not your wallet". Joining a vault for the first time
requires the guardian words to have passed the check. If they have not, "Join someone's vault"
opens the words window first, and cancelling it joins nothing. There is no "later". The owner
relies on this backup and cannot see whether the guardian made one, the moment of joining is
calm and chosen by both people, and it comes before the five-minute pairing window starts.

The encrypted backup file carries the wallet secret only, unchanged in format and size. Guardian
words are backed up on paper only: no single file or passphrase ever yields both secrets, and the
guardian words give no power to move funds, so paper is enough for them.

**Restore asks which words.** BIP-39 cannot tell the two phrases apart, so the restore screen
asks whether these are wallet words or guardian words. Guardian words replace the persona's
guardian entropy. This is refused while the current one has any active pairing. Each guarded
vault is then recovered by scanning its vault code. The core tries every tree key and the
legacy key, always all of them, and rebuilds the pin from chain reads, vouched for as in
[0021](0021-two-phone-pairing-and-frames.md). If no key matches, the app says these are not the
guardian words for that vault. After a restore, indices whose address has a nonce or a balance
are skipped when pairing again. All 64 are read in one batch, in both personas.

**What each secret gives an attacker.**

| Phished | Gives | Does not give |
| --- | --- | --- |
| Wallet words | All wallet accounts and the decoy wallet. For the user's own vaults, the owner key, which can queue withdrawals that their guardians cancel. On migrated installs, also the legacy guardian key | Any guardian key from the tree |
| Guardian words | Cancelling withdrawals of every vault this persona and its decoy guard (griefing), half of each of those 2-of-2s, the guardian gas reserves | Any wallet funds; theft from a guarded vault without that vault's owner key too |
| Backup file and its passphrase | The wallet secret of that section's persona | Guardian words; the other section |

Vigil asks for either set of words only on the restore screen, and says so wherever words are
shown.

**How dapps are kept away from guardian keys.**

- Core: the signer that the generic path (`prepare` and `sign`, used by WalletConnect and by
  the wallet's own sends) can name is a wallet account or an imported key, nothing else. A `from`
  that is neither is refused before policy. Guardian keys are resolved only inside the guardian
  signing module, through four entry points:
  - pairing statements under their domain tags;
  - a `cancel` call the core builds itself from the pin, with the new nonce checked against
    core-verified Delay reads;
  - a Safe transaction whose hash equals a release or replacement request the core verified
    against the peer key of the pairing that holds that vault's pin;
  - a sweep of a guardian account's balance, less the fee, to a wallet account the core picks.
- Typed data, personal messages, raw transactions and EIP-7702 authorisations are refused for
  every guardian key.
- Importing a private key equal to a wallet account, a guardian key or a reserved account is
  refused.
- The generic path refuses a `cancel` call to any pinned canceller, and a Safe transaction for
  a pinned vault unless its pin has the owner role and that owner is the signing account.
  Rules that treat a vault as the user's own apply only to owned pins.
- core-ffi exports no request type that names a guardian key. Guardian operations have their
  own exports, and the key comes from the sealed pairing book, never from the caller.
- Native signer: WalletConnect and in-app requests reach the signer only through `sign`.
  Guardian operations are separate module functions that look the vault up in the sealed native
  section. A compromised bundle can call them only for vaults this persona guards, only for the
  operations above, and only with the user confirming on the native sheet.
- A property test drives arbitrary requests through the generic path and checks that no
  signature recovers to any guardian or reserved address of the session.

**One person on both sides of one vault is refused.** The main phone refuses a guardian whose
key is any of these: its own wallet accounts 0 to 63, its imports, the legacy key, the 64 tree
keys, or the same sets for the one-way derivatives of its wallet and guardian entropy. The
derivatives catch a second phone restored from the same words and opened with its second password.
The guardian applies the same sets to the owner's key. Every check runs over all sets, so it
costs the same in both personas.

**Migration of guardian installs.** On a guardian install the wallet entropy is the guardian
key's secret, and its account 0 is the guardian on chain. These installs keep that: the mode
byte keeps its value `1`, which now reserves wallet account 0 as a legacy guardian key. The
generic path refuses it (`account_reserved`), wallet accounts start at index 1, and existing
pairings sign with it through the guardian entry points. The guardian entropy field is filled
in the persona's first sealed write after the update, inside the fixed slot. Slot A's is drawn
fresh. Slot B, which cannot read slot A, draws its own until the next time the other slot is
sealed with a second password ([0028](0028-password-unlock.md)) makes it `GD`. Both slots do the same
work at their first unlock. The app then asks, once per persona, for both sets of words to be
backed up, with wording that names no vault. New pairings use the tree. The guarded vault screen
offers to move a legacy pin to a tree key through the replacement flow. A restore that recovers
a vault guarded by account 0 sets the reserve byte, and dapp sessions that list account 0 are
updated to drop it.

**Gas for cancelling.** `cancel` must come from the guardian account, so each guarding pairing
holds a small reserve, funded at vault creation as before. Every guardian slot's reserve is read
in the slot plan on every cycle, pad slots included, so the read count does not depend on role.
Below three cancels, the guarded vault screen offers a top-up from a wallet account. The core
labels a transfer "your guardian account for this vault" only when the recipient is the guardian
address of a pin this persona guards, and only up to ten cancels at the current maximum fee.
Above that, a caution says anything above the reserve can only come back through a sweep. If a
cancel is needed and the reserve is short, the app sends the top-up, waits for inclusion, then
opens the cancel sheet. The cooldown is at least 24 hours.

**Push.** A notification is one fixed string for every kind, and carries no data payload,
because the OS keeps both outside the sealed store. After unlock the persona matches flags
against its own pins, and a tap opens the newest open vault event: the owned vault's screen, the
guarded vault's screen, or the alert list. A wake that matches nothing in the open persona lands
on the alert list with no message, as filter padding already makes every install do.

**Joining is by scan or paste only.** There is no `vigil://` invite link, so the app's deep-link
surface stays a WalletConnect pairing code.

**Duress parity.** Both personas run the same code. The Vault tab always shows "My vaults" and
"Guarding", with empty states when empty. Both read the same 12 slots and 8 reserves. Badges
and routes come from the open persona's own match. Each persona guards and owns on its own.

## Consequences

- People who guard keep two sets of words. If the guardian words are lost along with the phone, the owners lose that guardian's cancel and early release until they
  replace the guardian. The owner can still withdraw after the cooldown, so no funds are lost.
- Each guarding pairing has its own on-chain address, so guarded vaults are not linked to each
  other. A top-up or sweep links that wallet account to the guardian address on chain, and the
  sheet says so.
- On migrated installs the legacy key stays on the wallet words and on a BIP-44 path until it is
  moved, and the decoy's guardian entropy is not derived from the real one until a second password is
  set again.
- The slot content version goes up; its size does not change. The backup file is unchanged.

## Alternatives considered

- **Guardian keys derived from the wallet words:** one backup, but phishing the wallet words
  would also hand over every vault the user guards.
- **Guardian secret drawn on first use:** whether it exists, and the work at that moment, would
  say whether the persona guards.
- **Independent random decoy guardian secret:** the decoy's guarding could not be restored from
  the real words and would differ in shape from the decoy wallet.
- **Guardian secret in the backup file too:** one file restores everything, but that file and
  its passphrase would then yield both secrets at once.
- **Defer the guardian backup with a banner:** the owner relies on a backup they cannot see.
- **Migrate by making the old seed the guardian secret and drawing a new wallet:** the decoy
  slot cannot derive its new wallet from the real one, and the user would have new wallet words
  to back up for nothing.
- **Keep install modes:** the guardian phone stays useless for anything else.
- **Gas relay or paymaster for cancels:** rejected in [0017](0017-vault-architecture.md).
