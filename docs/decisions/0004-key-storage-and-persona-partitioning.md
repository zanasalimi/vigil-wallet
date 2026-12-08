# 0004. Key storage, persona partitioning and duress

- Status: Accepted, amended by [0018](0018-shared-flag-cache-and-install-mode.md)
- Date: 2026-12-08

## Context

A 6-digit PIN has 10^6 values; any design that lets an attacker test PINs off the device
loses. A duress PIN opens a decoy wallet; under coercion the attacker holds the phone, may
snapshot storage before and after use, time the unlock, ask to see the seed, and may control
the server. The decoy is only useful if none of that reveals which persona is open or whether
a duress PIN exists.

## Decision

**Personas and slots.** Two slots always exist. Slot A holds the real persona. Slot B holds the
decoy persona, sealed under the duress PIN, or under a random discarded key while no duress PIN
is set. The assignment is fixed and public; that is safe only because nothing on disk or in
timing distinguishes A from B, and the server holds nothing per persona
([0015](0015-blind-backend.md)).

**Derivation.** BIP-39 (English, no passphrase), BIP-32 over secp256k1, BIP-44. Real entropy
`E`; decoy entropy `D = HKDF-SHA256(ikm = E, salt = "", info = "vigil-decoy-entropy-v1",
length = len(E))`. Both wallets use `m/44'/60'/0'/0/i`. `D` is one-way from `E`, so a duress
unlock never touches real keys; restoring `E` restores the decoy; the decoy's own mnemonic
restores it in any wallet. Each slot stores its own entropy, so "show seed" behaves the same in
both: it needs the slot's PIN plus user presence, and the decoy shows `D`.

**PIN to key: every guess needs this device's hardware.**

```
a   = Argon2id(PIN, salt_slot)                                32 bytes
hw  = Android: HMAC-SHA256(Keystore key kek.<slot>, a)         StrongBox, else TEE
      iOS:     ECDH(Secure Enclave key kek.<slot>, H2C(a)).x   H2C = RFC 9380 P256_XMD:SHA-256_SSWU_RO_,
                                                                     DST "VIGIL-KEK-V1"
KEK = HKDF-SHA256(ikm = a || hw, salt = salt_slot, info = "vigil-slot-kek-v1" || slot letter)
```

Hash-to-curve matters on iOS: the point has no known discrete log, so the ECDH output cannot be
computed from the Enclave's public key. `kek` keys are usable only while the device is
unlocked: `setUnlockedDeviceRequired(true)` on Android, `kSecAttrAccessibleWhenUnlockedThisDeviceOnly`
on iOS. The iOS Enclave path must be proven on a physical iPhone before any release. Argon2id parameters are calibrated at setup so one run
takes at least 500 ms on the device, never below 65 536 KiB, 3 iterations, parallelism 1; both
slots use the same parameters, each its own salt. Opening rejects parameters below the floor or
above 1 GiB, 10 iterations or parallelism 4 as `Corrupted`. Users may choose an alphanumeric
passcode (8 to 64 printable ASCII characters) instead of 6 digits.

**Attempts.** One counter for both slots, kept by the native module in Keystore / Keychain
protected storage, incremented and persisted before Argon2id starts, reset on success.
Attempts 1 to 5 are free, then 30 s, 1 min, 5 min, 15 min, then 1 h per attempt, measured on
a boot-monotonic clock; a reboot restarts the current delay. Never auto-wipe.

**Inner slot blob (582 bytes, big-endian):** magic `VGSL` (4), format version `0x01` (1),
salt (16), Argon2id memory KiB (4), iterations (4), parallelism (1), XChaCha20-Poly1305 nonce
(24), ciphertext of the 512-byte plaintext plus tag (528). AAD = bytes 0..54 || slot letter.

**Slot plaintext (512 bytes):** content version (1), entropy length 16 or 32 (1), imported
key count 0..8 (1), reserved (1), BIP-39 entropy, random-padded (32), persona data key (32),
presence public key, SEC1 uncompressed (65), 8 imported keys × 32 (256), backup section key
(32) and backup section index (1), see [0014](0014-backup-format.md), reserved (90). Unused bytes come from `OsRng`.

**Outer hardware wrap.** Every stored blob is wrapped again before it touches storage: Android
AES-256-GCM under Keystore key `wrap` (usable after first unlock, because the push handler
reads the alert match filter while the app is locked) with a fresh nonce; iOS Secure Enclave ECIES
(`eciesEncryptionCofactorVariableIVX963SHA256AESGCM`), fresh ephemeral key per write. Every
write to either slot or either persona store rewraps both members of the pair, so snapshots
always show both changing.

**Equal-timing unlock.** Both Argon2id runs execute concurrently, then both hardware steps,
then both AEAD opens, then the same derivation from whichever slot opened. The app learns the
slot letter only to select storage; no code path branches on persona.

**Biometrics.** Optional, enrolled per slot. One shared key `bio` (Android: Keystore AES-GCM,
`BIOMETRIC_STRONG`, invalidated on enrolment change, 5 s validity so one prompt covers both
unwraps; iOS: Enclave key with `.biometryCurrentSet`, one `LAContext` for both reads) wraps two
fixed-size blobs holding each slot's KEK, or random bytes if that slot is not enrolled. A
biometric unlock opens the enrolled slot. Users who set a duress PIN are told that a coerced
biometric opens the enrolled persona and are offered to enrol the decoy instead. Enrolment
change invalidates `bio`; the PIN still works.

**Persona stores.** Watched addresses, address book, WalletConnect sessions, push and alert
history and persona settings live in `persona-a.store` / `persona-b.store`: a fixed 1 MiB
plaintext (4-byte length, CBOR document, random padding) sealed with XChaCha20-Poly1305 under
the persona data key (AAD `VGPS` || version || slot letter), then outer-wrapped. Rust seals and
opens; the data key never leaves Rust. When full, oldest history is dropped first.

**Shared, identical for both personas:** backend settings and trust anchor, network settings,
auto-lock, attempt counter, biometric offer flag, storage schema version.

**Hardware keys per slot:** `kek`, `presence` ([0003](0003-signing-boundary.md)). Per
install, not per slot: one union alert match filter and its salt
([0011](0011-push-notification-provider.md)), outer-wrapped, with a constant 256 inserts from
each slot. All created at setup, whatever the configuration, except that a device without a
screen lock gets no presence keys for either slot. No plaintext record of the last opened slot.

**Server side.** The backend stores nothing per user or persona and requests carry no identity
([0005](0005-anonymous-request-protection.md), [0015](0015-blind-backend.md)). A decoy session
produces the same kinds of anonymous requests as a real one, for the decoy's own addresses.

**Versioning.** Content changes use the plaintext content version and happen inside the
ciphertext. Changing the inner blob format or Argon2id parameters needs both PINs and therefore
a new ADR.

## Consequences

- Tests: on-device footprint (key aliases, files, sizes, and both blobs changing on each write)
  identical with and without duress, after unlocking either slot; server footprint: a database
  dump after real and duress sessions contains no user address and no row that differs with
  duress configuration; median real and duress unlock times
  within 2 % over 200 runs.
- Unlock takes at least 500 ms by design; brute force runs only on-device under the delays.
- At most 8 imported keys and 1 MiB of persona data per persona.
- Residual risks, carried into the threat model:
  - An attacker who can run code on the unlocked device and bypass the app's delays can guess
    on-device at about 0.5 s per guess: around 6 days per slot for a 6-digit PIN. Alphanumeric
    passcodes remove this in practice.
  - A coerced biometric unlock opens the enrolled slot.
  - Inside the decoy, PIN-related settings can act as tests: refusing a new PIN because it
    opens the other slot, or `seal_decoy` being unavailable in slot B, reveal that another slot
    exists with that PIN or that this is slot B. The duress UI must present these flows so that
    the refusals read as ordinary errors.
  - A malicious server operator can log anonymous queries with their IP while handling them,
    and correlate a decoy session's queries with earlier real-persona queries from the same IP
    ([0005](0005-anonymous-request-protection.md)).
  - Forensic code running after first unlock, combined with knowledge of the open persona's
    entries, can detect a rare spender or token in the alert match filter that this persona
    does not use, which points to another persona. Common addresses are hidden by padding
    ([0011](0011-push-notification-provider.md)).

## Alternatives considered

- **PIN-only KEK:** blobs copied off the device fall in hours.
- **Decoy on another path of the real seed (`m/44'/60'/1'`):** "show seed" in duress would have
  to refuse or reveal the real seed.
- **MMKV per persona:** file size grows with use and its encryption has no integrity.
- **Shared salt:** one Argon2id would test a guess against both slots.
