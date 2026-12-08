# 0014. Encrypted backup format

- Status: Accepted
- Date: 2026-12-08

## Context

Cloud backups sit in the user's iCloud Drive or Google Drive, outside the device's hardware
protection, so they face unlimited offline guessing. A coercer may also demand the backup
passphrase, open the file, or ask the user to "back up" from the decoy and watch the file.
The format must resist guessing, reject tampered or downgraded parameters, and follow the same
two-slot pattern as on-device storage ([0004](0004-key-storage-and-persona-partitioning.md)).

## Decision

**File:** `vigil-backup.vgbk` in the app's private cloud area (iCloud Drive app container,
Google Drive `appDataFolder`). Fixed size 65 663 bytes, integers big-endian:

| Part | Size | Content |
| --- | --- | --- |
| Header | 15 | magic `VGBK` (4), format version `0x01` (1), KDF id `0x01` = Argon2id v1.3 (1), memory KiB (4), iterations (4), parallelism (1) |
| Section 0 | 32 824 | salt (16), XChaCha20-Poly1305 nonce (24), ciphertext of 32 768-byte plaintext plus tag (32 784) |
| Section 1 | 32 824 | same layout |

Section AAD = header || that section's salt || nonce. Section key =
`HKDF-SHA256(ikm = Argon2id(passphrase, salt), info = "vigil-backup-v1")`; the passphrase is
NFC-normalised UTF-8. A section not yet in use is random bytes, indistinguishable from a sealed one.

**Two sections, like the slots.** One section holds the real persona: entropy `E`, imported
keys, watch-only list, address book, sealed under the backup passphrase. The other holds the
decoy: entropy `D` and the decoy's lists, sealed under a separate duress backup passphrase, or
random until one is set. Which index holds which is chosen at random when the file is first
created and recorded inside each slot's encrypted plaintext, so the file itself never says.

**Plaintext (32 768 bytes per section):** content version (1), reserved (3), document length
(4), CBOR document, random padding. A document that would not fit fails backup creation with a
clear message rather than truncating.

**Opening** always runs both KDFs, concurrently and to completion, whatever the passphrase.
Parameters are checked first: below 131 072 KiB, 4 iterations or parallelism 1, or above
1 GiB, 10 iterations or parallelism 4, or an unknown version or KDF id, is `Corrupted`.
Calibration at creation targets at least 2 s on the device. Wrong passphrase and tampering give
the same error.

- Backup passphrase: restores slot A from `E` and rebuilds slot B from `D` (decoy lists only if
  the duress backup passphrase is also entered).
- Duress backup passphrase: restores only the decoy, which becomes the restored device's slot A.

**Writing.** Each slot keeps its own section key in its slot plaintext and rewrites only its own
section with a fresh nonce; the file's other bytes are carried over unchanged. "Back up" works
the same from either persona: in the decoy it sets or uses the duress backup passphrase and
visibly updates the file. A slot cannot re-encrypt the other section, because doing so needs a
key that opens it; slot B must never hold a key to the real seed.

**Revision purge.** Cloud providers keep earlier versions, which would let anyone with account
access diff the file over time. After each successful write the app deletes every earlier
revision it can: on Google Drive it lists the file's revisions in `appDataFolder` and calls
`revisions.delete` for each one except the head; on iOS it replaces the file in place (one
coordinated write to the same URL) rather than creating new versions, and removes any
`NSFileVersion` other than the current one.

**Passphrases.** At least 12 characters, `zxcvbn` score at least 3, checked in Rust; never
derived from or equal to a PIN; the two backup passphrases must differ, checked by trying a new
one against the other section.

## Consequences

- Offline guessing costs at least 128 MiB and about 2 s per guess per section, against
  strength-checked passphrases. The file is the same size whatever it holds and whether or not
  a duress backup exists.
- Creating, opening or restoring needs 128 MiB of free memory and a few seconds; devices that
  cannot provide it fail clearly rather than lowering parameters.
- About 32 KiB of lists per persona.
- Residual risks: (1) providers may retain deleted revisions or backups server-side, beyond the
  app's control, so an observer with provider-level access could still see which section
  changed when and correlate it with a coerced session; (2) refusing a duress backup passphrase because it opens the other section
  tells a coercer that another section exists with that passphrase; (3) the section index is
  hidden only from someone without either passphrase.

## Alternatives considered

- **One section with both personas:** the duress passphrase would have to open the real seed.
- **Backing up the encrypted device slots:** bound to device hardware.
- **scrypt or PBKDF2:** weaker against GPU and ASIC guessing.
- **Variable-size file:** reveals contents and the presence of a decoy.
- **age or another general format:** no control over KDF floors or an authenticated fixed header.
