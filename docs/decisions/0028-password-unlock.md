# 0028. Password unlock, native entry and the second password

- Status: Proposed
- Date: 2026-12-15
- Amends: [0004](0004-key-storage-and-persona-partitioning.md) (secret format, attempts, duress setup)

## Context

The wallet opens with a 6-digit PIN or an optional ASCII passcode. Each guess needs this
device's hardware, but code running on an unlocked phone that gets past the app's delays can try
all 10^6 PINs in about six days per slot. The threat model records that as a residual that only
a longer secret removes. Users who type a long secret many times a day choose weak ones, so a
password only works when biometrics carry everyday unlock. The redesign also puts the entry on
the lock screen itself, and the secret must not pass through JavaScript there, which the threat
model treats as possibly compromised.

## Decision

**The secret is a password.** Any Unicode text, normalised to NFC and encoded as UTF-8. Setting
one needs 10 to 64 characters and at most 256 bytes, and refuses a password on a bundled list of
10,000 common ones or one character repeated. Opening accepts 1 to 256 bytes, so an existing
6-digit PIN still opens its slot.

**Native entry, nothing in JavaScript.** The lock screen embeds a native view that owns the text
field, the show and hide control and the submit action. The field uses secure text entry, with
autocorrect, suggestions, keyboard learning, autofill, copy and paste and screen capture all off.
Paste stays off because a password on the clipboard can be read by other apps and keyboards.
iOS always uses the system keyboard in a secure field. Android does not: the active keyboard sees
every character. When the default keyboard is not one shipped with the system, the field shows
a native warning that this keyboard can see what is typed, with a link to switch keyboards.
The view keeps the characters in a mutable buffer, hands the normalised bytes to the core on
submit and zeroes the buffer. JavaScript receives only events: submitted, unlocked, wrong,
locked out with the remaining time, cancelled. It never gets characters or length. The same
view serves setup, change, the second password, the per-signature fallback and erase.

**Key derivation stays as decided.** The password bytes replace the PIN bytes in the 0004
chain: Argon2id calibrated to at least 500 ms (at least 64 MiB, 3 iterations), then this
device's Keystore or Secure Enclave step, then HKDF. Both slots run concurrently in equal time.
Parameters, salts and the slot format do not change, so no stored blob is rewritten.

**Attempts.** One counter for both slots, persisted before Argon2id starts. Attempts 1 to 10 are
free, because typos are more common with text. Then 30 s, 1 min, 5 min, 15 min, then 1 h per
attempt, on a boot-monotonic clock. Never auto-wipe.

**Biometrics for every day.** A biometric unlock opens the enrolled slot as before. The password
is required after a restart, after 72 hours without a password unlock, after five failed
biometric attempts and after an enrolment change. It is also required to change the password,
set or remove the second password, show either set of words, turn biometrics off or erase. The
time of the last password unlock is kept beside the attempt counter, the same for both
personas. Each signature still needs user presence; where there are no presence keys, the
fallback is the password in the native view.

**The second password works on the other slot, from either persona.** `seal_decoy` becomes
`seal_other(new_password)`. The open slot seals the other slot with its own one-way derivatives
(wallet entropy `decoy()`, guardian entropy `decoy_guardian()`), a fresh presence key and an
empty persona store, under the new password. From the real persona that is today's behaviour.
From the decoy it does the same work and writes, with no branch on the slot. Removing the second
password seals the other slot the same way under a random key that is then discarded. Both need
the open persona's password, user presence and a hold. Refusals, including a password equal to
the other slot's, read "Choose a different password" and never name another wallet. Copy shared
by both personas says that setting or removing the second password erases the other wallet's
data on this phone, which comes back only from its own words or backup.

**Migration of PIN installs.** At each persona's first unlock after the update, the PIN just
entered authorises a required step in the native view, with no skip and the same screens and
copy in both personas:

1. "Choose a password". The core reseals this slot.
2. "If you use a second password, set it again now". **Set** runs `seal_other` with a new
   password, which reseals the other slot with a password, the derived wallet and guardian
   secrets and an empty store. **I don't use one** does nothing. The copy says that setting it
   clears the other wallet's local data on this phone (contacts, connections, pairings).

Otherwise a user who opens the real wallet daily would leave the second slot on a 6-digit PIN.
Under coercion, a short PIN followed by a forced "Choose a password" would show that this
persona had not been opened since the update, which points to the decoy. With step 2 the second
slot is migrated together with the real one, and its later unlock shows no migration step. In
the decoy the user picks **I don't use one**. Step 2 also replaces a decoy guardian secret drawn
during the guardian migration with the derived one ([0022](0022-guardian-as-a-role.md)). A slot
that is still on a PIN keeps working. The lock screen is the same text entry for every install,
so nothing before unlock shows whether a slot still has a PIN.

## Consequences

- On Android a third-party keyboard can log the password. The app warns but cannot prevent it.
  This is recorded with the other device-level residuals.
- The platforms hand the text field's contents over as immutable strings (`UITextField.text`, the
  Kotlin `String` passed for normalisation) that cannot be zeroed. They are dropped at once and
  recorded with the memory residuals. The core's copies are zeroed.

- The on-device guessing residual of a 6-digit PIN goes away for every slot that has been opened
  since the update.
- Migrating with **Set** clears the decoy's local data, which then has to be rebuilt.
- Setting a second password in the decoy, under coercion, erases the real wallet on this phone,
  revealing nothing and costing a restore. The people that persona guards lose its cancels until
  the restore.
- Losing the password means restoring from words or the backup file, as losing the PIN did.
- core-ffi and the native signer change names and the entry surface; see the password contract.

## Alternatives considered

- **Keep the 6-digit PIN:** keeps the six-day on-device residual.
- **Password without biometrics:** frequent typing pushes users to short passwords.
- **A React Native text field:** every character of both passwords would pass through JavaScript.
- **Allow password managers and autofill:** a third party would hold the password, and a stored
  second password is itself a tell.
- **scrypt or PBKDF2:** no gain over the Argon2id chain already in place, which ties every guess
  to this device's hardware.
- **Second password only from the real persona:** its absence in the decoy is the tell recorded
  in the threat model.
